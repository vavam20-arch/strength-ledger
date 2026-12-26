// Connects the progression rules to the data on this device: targets, the miss ladder and the week board.

import { EMPTY_STATE, evaluate, recommend, type ProgressState, type Target } from '../../src/engine.ts';
import type { Exercise, Exposure, Slot } from '../../src/model.ts';
import { buildExercise, CATALOG_NAMES, HISTORY_ALIASES, slugify } from '../../src/import/catalog.ts';
import { USER_DECISIONS } from '../../src/decisions.ts';
import { EXERCISE_NAMES, LEGACY_WORKOUTS, PATTERN, type Plate, type WorkoutTemplate } from '../../src/program/block1.ts';
import { allProgramExerciseIds, DELOAD_ID, DEFAULT_SCHEDULE, findTemplate, isDeloadKey, planForWeek, regionsOf, scheduleProgram, type Block, type Region, type WeekPlan } from '../../src/program/programs.ts';
import { stepEasier } from '../../src/engine.ts';
import { get } from './db.ts';
import type { SyncedRecord } from '../../src/sync/merge.ts';
import { bus, getSession, latestBodyweight, save, sessionsInWeek, setsBetween, setsForExercise, setsForSession, type AppSession, type AppSet, type TargetInfo } from './store.ts';
import { addDays, today, weekKey } from './dates.ts';

// ---------- programs and the block schedule ----------
interface ScheduleRecord {
  id: 'schedule';
  blocks: Block[];
}
/** The block schedule, synced between devices (the agreed plan until changed). */
export async function getSchedule(): Promise<Block[]> {
  const rec = await get<ScheduleRecord & { deleted?: boolean }>('settings', 'schedule');
  return rec && !rec.deleted && rec.blocks?.length ? rec.blocks : DEFAULT_SCHEDULE;
}
export async function switchProgram(programId: string, start: string): Promise<void> {
  const blocks = scheduleProgram(await getSchedule(), programId, start);
  await save<SyncedRecord>('settings', { id: 'schedule', blocks } as unknown as SyncedRecord);
}
export async function planFor(week: string = weekKey(today())): Promise<WeekPlan> {
  return planForWeek(await getSchedule(), week);
}

export const workoutByKey = (key: string): WorkoutTemplate | undefined => findTemplate(key);
export const workoutName = (key: string): string => workoutByKey(key)?.name ?? LEGACY_WORKOUTS[key] ?? key;

/** Weight-plate color family for a workout: press red, back blue, legs yellow; anything else steel. */
export type { Plate };
export const plateOf = (template: string): Plate => {
  const t = findTemplate(template);
  if (t) return t.plate;
  const p = PATTERN[template];
  return p === 'push' || p === 'pull' || p === 'legs' ? p : 'steel';
};

export function exerciseName(id: string, fallback?: string): string {
  if (EXERCISE_NAMES[id]) return EXERCISE_NAMES[id]!;
  if (CATALOG_NAMES[id]) return CATALOG_NAMES[id]!;
  if (fallback) return fallback;
  const base = id.replace(/^fitbod-/, '');
  return base.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

// ---------- exercises ----------
/** An exercise's sets, plus earlier histories that count as the same exercise (see HISTORY_ALIASES). */
async function setsWithAliases(id: string): Promise<AppSet[]> {
  const lists = await Promise.all([id, ...(HISTORY_ALIASES[id] ?? [])].map((x) => setsForExercise(x)));
  return lists.flat();
}

const exerciseCache = new Map<string, Exercise>();

export async function exerciseFor(id: string, nameHint?: string): Promise<Exercise> {
  const hit = exerciseCache.get(id);
  if (hit) return hit;
  const sets = await setsWithAliases(id);
  const name = exerciseName(id, nameHint ?? (sets.find((s) => s.original?.['exercise'])?.original?.['exercise'] as string | undefined));
  const current = sets.filter((s) => s.source !== 'fitbod' && s.kind !== 'warmup').map((s) => s.weight);
  const all = sets.filter((s) => s.kind !== 'warmup').map((s) => s.weight);
  const ex = { ...buildExercise(name, current.length ? current : all, all.some((w) => w > 0), USER_DECISIONS.confirmedSteps), id };
  exerciseCache.set(id, ex);
  return ex;
}

export const forgetExercise = (id: string): void => {
  exerciseCache.delete(id);
};
// Equipment and load type are inferred from logged weights, so recompute after any change
// (an import, a sync from the other device, or a new set).
bus.addEventListener('change', () => exerciseCache.clear());

// ---------- history → exposures ----------
async function exposuresFor(exerciseId: string, excludeSession?: string): Promise<{ exposures: Exposure[]; sessions: Map<string, AppSession> }> {
  const sets = (await setsWithAliases(exerciseId)).filter((s) => s.sessionId !== excludeSession);
  const groups = new Map<string, AppSet[]>();
  for (const s of sets) groups.set(s.sessionId, [...(groups.get(s.sessionId) ?? []), s]);
  const sessions = new Map<string, AppSession>();
  await Promise.all([...groups.keys()].map(async (id) => {
    const sess = await getSession(id);
    if (sess) sessions.set(id, sess);
  }));
  // Deload weeks are deliberately light: they never count as history for the next target.
  for (const [id, sess] of sessions) if (sess.programId === DELOAD_ID) groups.delete(id);
  const exposures: Exposure[] = [...groups.entries()].map(([sessionId, list]) => ({
    sessionId,
    exerciseId,
    date: list.reduce((m, s) => (s.performedDate < m ? s.performedDate : m), list[0]!.performedDate),
    sets: list.sort((a, b) => a.order - b.order),
    planned: sessions.get(sessionId)?.source === 'app',
  }));
  exposures.sort((a, b) => a.date.localeCompare(b.date) || a.sessionId.localeCompare(b.sessionId));
  return { exposures, sessions };
}

/** Replays this app's own planned sessions to find the last target and how many times in a row it was missed. */
async function progressState(exerciseId: string, slot: Slot, exposures: Exposure[], sessions: Map<string, AppSession>): Promise<ProgressState> {
  let state: ProgressState = EMPTY_STATE;
  const ex = await exerciseFor(exerciseId);
  for (const e of exposures) {
    const sess = sessions.get(e.sessionId);
    const t = sess?.source === 'app' ? Object.values(sess.targets ?? {}).find((x) => x.exerciseId === exerciseId && x.weight != null) : undefined;
    if (!t) {
      state = EMPTY_STATE; // an unplanned session (imported history) resets the ladder
      continue;
    }
    const target: Target = { weight: t.weight!, reps: t.reps };
    const outcome = evaluate(target, ex, e, { ...slot, sets: t.reps.length }, await latestBodyweight(e.date));
    state = outcome.met ? { lastTarget: target, misses: 0 } : { lastTarget: target, misses: t.decision === 'step-back' ? 1 : state.misses + 1 };
  }
  return state;
}

/** The target for one slot on a given date, from everything logged before this session. */
export async function targetFor(slot: Slot, date: string, sessionId?: string): Promise<TargetInfo> {
  const ex = await exerciseFor(slot.exerciseId);
  const { exposures, sessions } = await exposuresFor(slot.exerciseId, sessionId);
  const history = exposures.filter((e) => e.date <= date);
  const state = await progressState(slot.exerciseId, slot, history, sessions);
  const bodyweight = await latestBodyweight(date);
  const rec = recommend({ slot, exercise: ex, history, state, asOf: date, bodyweight });
  if (isDeloadKey(slot.key) && rec.target) return deloadTarget(slot, ex, rec, bodyweight);
  return {
    exerciseId: slot.exerciseId,
    decision: rec.decision,
    weight: rec.target?.weight ?? null,
    reps: rec.target?.reps ?? Array.from({ length: slot.sets }, () => slot.repMin),
    estimate: rec.targetEstimate,
    benchmark: rec.benchmark,
    gain: rec.gainPct,
    reason: rec.reason,
    flags: rec.flags,
  };
}

/** Deload: the usual target about 10% lighter (a little more assistance on assisted moves), fewer sets. */
function deloadTarget(slot: Slot, ex: Exercise, rec: ReturnType<typeof recommend>, bodyweight: number | null): TargetInfo {
  const t = rec.target!;
  let weight = t.weight;
  let reps = t.reps.slice(0, slot.sets);
  if (ex.loadType === 'bodyweight') reps = reps.map((r) => Math.max(1, r - 2));
  else if (ex.loadType === 'assisted') weight = stepEasier(ex, weight) ?? weight;
  else {
    const goal = t.weight * 0.9;
    while (weight > goal) {
      const next = stepEasier(ex, weight);
      if (next == null || next >= weight || next < 0) break;
      weight = next;
    }
  }
  void bodyweight;
  return {
    exerciseId: slot.exerciseId,
    decision: 'deload',
    weight,
    reps,
    estimate: null,
    benchmark: rec.benchmark,
    gain: null,
    reason: `Deload week: ${slot.sets} set${slot.sets === 1 ? '' : 's'} instead of the usual, about 10% lighter than this week's target (${t.weight} lb). Stop well short of failure. Next week's targets ignore this week, so nothing is lost.`,
    flags: rec.flags,
  };
}

// ---------- sessions ----------
/** The slots of a session, in its current order, with swaps applied. */
export function sessionSlots(sess: AppSession): Slot[] {
  const tmpl = workoutByKey(sess.template);
  const base: Slot[] = [...(tmpl?.slots ?? []), ...(sess.added ?? [])].map((s) => ({ ...s, exerciseId: sess.swaps?.[s.key] ?? s.exerciseId }));
  if (!sess.order?.length) return base;
  const byKey = new Map(base.map((s) => [s.key, s]));
  const ordered = sess.order.map((k) => byKey.get(k)).filter((s): s is Slot => !!s);
  return [...ordered, ...base.filter((s) => !sess.order!.includes(s.key))];
}

/** Slots for an imported session that has no template (e.g. the open Upper B): one per exercise logged. */
export function slotsFromSets(sets: AppSet[]): Slot[] {
  const seen = new Map<string, Slot>();
  for (const s of sets) {
    const key = s.slotKey ?? s.exerciseId;
    if (!seen.has(key)) seen.set(key, { key, exerciseId: s.exerciseId, role: 'secondary', sets: 0, repMin: 8, repMax: 12 });
  }
  return [...seen.values()];
}

// ---------- week board ----------
export interface WeekItem {
  template: WorkoutTemplate;
  session: AppSession | null;
  planned: number;
  done: number;
  status: 'not-started' | 'in-progress' | 'done';
  skipped?: boolean;
}

export async function weekBoard(week: string = weekKey(today())): Promise<{ week: string; items: WeekItem[]; suggestion: string | null; plan: WeekPlan }> {
  const plan = await planFor(week);
  const program = plan.program;
  const sessions = (await sessionsInWeek(week)).filter((s) => s.programId === program.id);
  const adjustment = await get<SyncedRecord>('settings', `week-adjustment:${week}`);
  const skipped = new Set(Array.isArray(adjustment?.['skipped']) ? adjustment['skipped'] as string[] : []);
  const items: WeekItem[] = [];
  for (const tmpl of program.workouts) {
    const session = sessions.filter((s) => s.template === tmpl.key).sort((a, b) => a.date.localeCompare(b.date))[0] ?? null;
    const planned = tmpl.slots.reduce((n, s) => n + s.sets, 0);
    let done = 0;
    if (session) {
      const sets = await setsForSession(session.id);
      // Only the planned exercises count toward the week (swaps included); added exercises are a bonus.
      const plannedKeys = new Set(tmpl.slots.map((x) => x.key));
      for (const slot of sessionSlots(session).filter((x) => plannedKeys.has(x.key))) {
        const n = sets.filter((x) => x.slotKey === slot.key && x.kind === 'work' && x.completed).length;
        done += Math.min(n, slot.sets);
      }
    }
    const status = !session || done === 0 ? (session?.status === 'finished' ? 'done' : 'not-started') : done >= planned || session.status === 'finished' ? 'done' : 'in-progress';
    items.push({ template: tmpl, session, planned, done, status, skipped: skipped.has(tmpl.key) });
  }
  // Suggest the next workout in order that is not done and does not repeat yesterday's main regions.
  const yesterday = addDays(today(), -1);
  // What was actually trained yesterday: workouts with sets logged on that day (opening one to look doesn't count).
  const ySets = (await setsBetween(yesterday, yesterday)).filter((s) => s.completed && s.kind !== 'warmup');
  const recent = (await Promise.all([...new Set(ySets.map((s) => s.sessionId))].map((id) => getSession(id)))).filter((s): s is AppSession => !!s);
  const avoid = new Set<Region>(recent.flatMap((s) => [...regionsForSession(s.template)]));
  const open = program.suggestedOrder.map((k) => items.find((i) => i.template.key === k)!).filter((i) => i && i.status !== 'done' && !i.skipped);
  const required = open.filter((i) => !i.template.optional);
  const inProgress = open.find((i) => i.status === 'in-progress' && i.session?.date === today());
  const fresh = (i: WeekItem) => ![...regionsForSession(i.template.key)].some((r) => avoid.has(r));
  // Required workouts first; optional pump days are suggested once the required ones are done.
  const pick = inProgress ?? required.find(fresh) ?? required[0] ?? open.find(fresh) ?? open[0];
  return { week, items, suggestion: pick?.template.key ?? null, plan };
}

/** Main regions a workout trains; workouts from the previous plan: upper = push + pull, lower = legs. */
function regionsForSession(template: string): Set<Region> {
  const t = findTemplate(template);
  if (t) return regionsOf(t, (id) => exerciseName(id));
  const p = PATTERN[template];
  return new Set<Region>(p === 'upper' ? ['push', 'pull'] : p === 'lower' ? ['legs'] : p ? [p] : []);
}

/** Planned sets for the week vs sets logged toward them, and the pace needed to finish by Sunday. */
export interface WeekProgress {
  done: number;
  planned: number;
  pct: number;
  left: number;
  daysLeft: number; // including today
  perDay: number;
}
export function weekProgress(items: WeekItem[], week: string): WeekProgress {
  // Optional days are a bonus: they don't count toward the week's completion.
  const req = items.filter((i) => !i.template.optional && !i.skipped);
  const planned = req.reduce((n, i) => n + i.planned, 0);
  const done = req.reduce((n, i) => n + Math.min(i.done, i.planned), 0);
  const left = Math.max(0, planned - done);
  const daysLeft = Math.max(1, Math.min(7, Math.round((new Date(`${addDays(week, 6)}T12:00:00`).getTime() - new Date(`${today()}T12:00:00`).getTime()) / 86_400_000) + 1));
  return { done, planned, pct: planned ? Math.round((done / planned) * 100) : 0, left, daysLeft, perDay: Math.ceil(left / daysLeft) };
}

export const programExerciseIds = allProgramExerciseIds;
export { slugify };
