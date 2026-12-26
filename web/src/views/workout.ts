// Workout screen: targets, one-tap set logging, extra sets, done-as-planned, swap/reorder/add, knee check,
// catch-up date, finish/reopen. Every tap is saved on the device before the screen shows it as saved.

import { clear, fill, fmtNum, h, icon, sheet, stepper, toast } from '../ui.ts';
import { exerciseFor, exerciseName, planFor, plateOf, sessionSlots, slotsFromSets, targetFor, weekBoard, weekProgress, workoutByKey, workoutName } from '../coach.ts';
import { getSession, pendingIds, save, setsForExercise, setsForSession, update, type AppSession, type AppSet, type TargetInfo } from '../store.ts';
import { longDate, relativeDay, today, weekKey } from '../dates.ts';
import { MUSCLES, slugify } from '../../../src/import/catalog.ts';
import type { Exercise, Slot } from '../../../src/model.ts';
import { getLocal, setLocal } from '../db.ts';
import { completedWork, draftKey, equipmentLocked, nextUnfinished, slotSets, type DraftSet } from '../workout-state.ts';
import { restTimer, startRest } from '../rest-timer.ts';
import { syncSoon } from '../sync-client.ts';
import { howToFor } from '../../../src/program/howto.ts';
import { openHowTo } from './howto.ts';

const logDates = new Map<string, string>();
const extraRows = new Map<string, number>();
const drafts = new Map<string, DraftSet>();
const hydrated = new Set<string>();
const expanded = new Set<string>();
const visited = new Set<string>();
export function prepareWorkoutVisit(id: string): void { visited.delete(id); }
let draftWrite: Promise<void> = Promise.resolve();
function persistDraft(id: string): void {
  const snapshot = Object.fromEntries([...drafts].filter(([k]) => k.startsWith(id + '|')));
  draftWrite = draftWrite.then(() => setLocal('workout-drafts:' + id, snapshot)).catch(() => toast('Draft could not be saved. Please log the set before leaving.'));
}

const DECISION_LABEL: Record<string, string> = {
  'build-reps': 'Add reps',
  'add-weight': 'Add weight',
  calibrate: 'New working weight',
  'repeat-after-break': 'Repeat after a break',
  repeat: 'Repeat',
  hold: 'Hold',
  'step-back': 'Step back',
  'conflict-extend': 'Extend reps',
  'conflict-jump': 'Take the jump',
  'top-of-range': 'Top of range',
  baseline: 'Find your baseline',
  deload: 'Deload',
};

/** Open (or create) this week's session for a workout and return its ID. Targets are fixed now. */
export async function startSession(templateKey: string): Promise<string> {
  const tmpl = workoutByKey(templateKey);
  if (!tmpl) throw new Error(`Unknown workout ${templateKey}`);
  const date = today();
  const wk = weekKey(date);
  const { sessionsInWeek } = await import('../store.ts');
  const plan = await planFor(wk);
  const existing = (await sessionsInWeek(wk)).find((s) => s.template === templateKey && s.programId === plan.program.id);
  if (existing) return existing.id;
  const targets: Record<string, TargetInfo> = {};
  for (const slot of tmpl.slots) targets[slot.key] = await targetFor(slot, date);
  const sess = await save<AppSession>('sessions', {
    id: crypto.randomUUID(),
    date,
    weekKey: wk,
    template: templateKey,
    programId: plan.program.id,
    source: 'app',
    status: 'open',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    targets,
    order: null,
    swaps: {},
    added: [],
    knee: null,
    extra: {},
  });
  syncSoon();
  return sess.id;
}

export async function renderWorkout(root: HTMLElement, id: string): Promise<void> {
  const sess = await getSession(id);
  if (!sess || sess.deleted) {
    fill(root, h('p', { class: 'empty' }, 'This workout was not found. It may have been deleted on another device.'), h('a', { class: 'btn', href: '#train' }, 'Back to this week'));
    return;
  }
  const sets = await setsForSession(id);
  if (!hydrated.has(id)) {
    for (const [key, value] of Object.entries(await getLocal<Record<string, DraftSet>>('workout-drafts:' + id, {}))) drafts.set(key, value);
    hydrated.add(id);
  }
  const pending = await pendingIds();
  const isProgram = sess.programId != null && !!workoutByKey(sess.template);
  const slots = isProgram ? sessionSlots(sess) : slotsFromSets(sets);
  const logDate = logDates.get(id) ?? today();
  const tmpl = workoutByKey(sess.template);
  const legDay = plateOf(sess.template) === 'legs';
  const locked = equipmentLocked(sets);

  // Fill in targets for slots that have none yet (a swap or an added exercise from another device).
  if (isProgram) {
    const missing = slots.filter((s) => !sess.targets?.[s.key] || sess.targets[s.key]!.exerciseId !== s.exerciseId);
    if (missing.length) {
      const targets = { ...sess.targets };
      for (const s of missing) targets[s.key] = await targetFor(s, sess.date, sess.id);
      await update<AppSession>('sessions', sess.id, { targets });
      return renderWorkout(root, id);
    }
  }

  const rerender = () => {
    const y = window.scrollY;
    void renderWorkout(root, id).then(() => window.scrollTo({ top: y, behavior: 'instant' }));
  };
  const dateInput = h('input', {
    type: 'date',
    value: logDate,
    max: today(),
    'aria-label': 'Date these sets were performed',
    onchange: (e: Event) => {
      const v = (e.target as HTMLInputElement).value;
      if (v) {
        logDates.set(id, v);
        rerender();
      }
    },
  });

  // Week progress, so the whole week stays in view mid-workout.
  const board = isProgram ? await weekBoard(sess.weekKey) : null;
  const wp = board ? weekProgress(board.items, board.week) : null;
  const here = board?.items.find((i) => i.session?.id === sess.id);
  const header = h(
    'header',
    { class: 'page-head workout-head', 'data-plate': plateOf(sess.template) },
    h('a', { class: 'back', href: '#train' }, icon('back'), 'Training week'),
    h('h1', null, workoutName(sess.template)),
    h('p', { class: 'muted workout-focus' }, isProgram ? tmpl?.focus ?? '' : 'From your previous plan'),
    wp && here
      ? h('div', { class: 'workout-progress' },
          h('span', null, h('strong', null, `${Math.min(here.done, here.planned)}/${here.planned}`), ' this workout'),
          h('span', { class: 'wk' }, h('strong', null, `${wp.pct}%`), ' of the week'),
          h('span', { class: 'week-meter mini', 'aria-hidden': 'true' }, h('span', { style: `width:${wp.pct}%` })))
      : null,
    h('label', { class: 'log-date' }, h('span', null, 'Logging for'), h('strong', null, relativeDay(logDate)), dateInput),
    logDate !== today() ? h('p', { class: 'note' }, `Catch-up mode: new sets are dated ${longDate(logDate)}.`) : null,
    sess.status === 'finished' ? h('p', { class: 'chip good finished-note' }, 'Finished. You can still add or fix sets.') : null,
  );

  const body: Node[] = [];
  if (legDay) body.push(kneeCheck(sess, rerender));
  for (const [i, slot] of slots.entries()) {
    body.push(await slotCard(sess, slot, i, slots, sets, pending, logDate, isProgram, rerender));
  }

  const jump = (key: string) => {
    expanded.add(id + '|' + key);
    void renderWorkout(root, id).then(() => root.querySelector<HTMLElement>(`[data-slot-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
  const navigation = h('nav', { class: 'workout-toolbar', 'aria-label': 'Workout navigation' },
    h('a', { class: 'btn', href: '#train' }, icon('back'), 'Training week'),
    h('button', { class: 'btn', onclick: () => {
      const picker = sheet('Session overview', h('div', { class: 'stack' }, slots.map((slot) => h('button', { class: 'pick', onclick: () => { picker.close(); jump(slot.key); } },
        h('strong', null, exerciseName(slot.exerciseId)), h('span', { class: 'muted' }, `${completedWork(slotSets(sets, slot))}/${slot.sets || 'logged'} sets`)))));
    } }, 'Exercises'));
  const overview = h('aside', { class: 'workout-overview' }, h('h2', null, 'Session overview'), slots.map((slot) => h('button', { class: 'overview-row', onclick: () => jump(slot.key) },
    h('span', null, exerciseName(slot.exerciseId)), h('span', { class: 'muted' }, `${completedWork(slotSets(sets, slot))}/${slot.sets || 'logged'}`))),
    h('p', { class: 'note' }, locked ? 'Equipment is locked because logging has started. All sets stay with the equipment you selected.' : 'Choose equipment before logging. Choices lock after the first saved set.'));
  fill(root,
    navigation, header, restTimer(),
    h('div', { class: 'workout-layout' }, h('div', { class: 'workout-lifts' }, ...body), overview),
    h('div', { class: 'workout-end' },
    isProgram ? h('button', { class: 'btn wide', type: 'button', onclick: () => pickExercise('Add an exercise', null, async (exId) => addExercise(sess, exId).then(rerender)) }, icon('plus'), 'Add an exercise') : null,
    sess.status === 'open'
      ? h('button', { class: 'btn primary wide finish', type: 'button', onclick: async () => {
          await update<AppSession>('sessions', sess.id, { status: 'finished', finishedAt: new Date().toISOString() });
          syncSoon();
          toast('Workout finished. You can reopen it any time.');
          location.hash = '#train';
        } }, icon('check'), 'Finish workout')
      : h('button', { class: 'btn wide', type: 'button', onclick: async () => {
          await update<AppSession>('sessions', sess.id, { status: 'open', finishedAt: null });
          syncSoon();
          rerender();
        } }, 'Reopen workout')),
  );
  if (!visited.has(id)) {
    visited.add(id);
    window.scrollTo({ top: 0, behavior: 'instant' });
    const key = nextUnfinished(slots, sets);
    if (key && sets.length) requestAnimationFrame(() => root.querySelector<HTMLElement>(`[data-slot-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'start' }));
  }
}

function kneeCheck(sess: AppSession, rerender: () => void): HTMLElement {
  const chips = [0, 1, 2, 3].map((n) =>
    h('button', {
      type: 'button',
      class: `seg${sess.knee === n ? ' on' : ''}`,
      'aria-pressed': String(sess.knee === n),
      onclick: async () => {
        await update<AppSession>('sessions', sess.id, { knee: sess.knee === n ? null : n });
        syncSoon();
        rerender();
      },
    }, String(n)),
  );
  const advice = (sess.knee ?? 0) >= 2
    ? h('div', { class: 'advice' },
        h('strong', null, 'Knees sore today'),
        h('ul', null,
          h('li', null, 'Swap the leverage squat or leg extension for a hinge such as Romanian Deadlift (use the swap button on the exercise).'),
          h('li', null, 'Stay at the 10–15 rep end with a lighter weight.'),
          h('li', null, 'Skip the barbell back squat today. A goblet squat to a pain-free depth is usually easier on sore knees.'),
          h('li', null, 'Or do this workout later in the week.')),
        h('p', { class: 'note' }, 'If knee pain keeps coming back or gets worse, see a doctor or physical therapist.'))
    : null;
  return h('section', { class: 'card knee' }, h('div', { class: 'knee-row' }, h('span', null, h('strong', null, 'Knee check'), h('span', { class: 'muted' }, 'Optional. 0 is fine, 3 is sore.')), h('div', { class: 'segs' }, chips)), advice);
}

async function slotCard(
  sess: AppSession,
  slot: Slot,
  index: number,
  slots: Slot[],
  allSets: AppSet[],
  pending: Set<string>,
  logDate: string,
  isProgram: boolean,
  rerender: () => void,
): Promise<HTMLElement> {
  const ex = await exerciseFor(slot.exerciseId);
  const howTo = howToFor(ex);
  const target = sess.targets?.[slot.key];
  const earlier = (await setsForExercise(slot.exerciseId)).filter((s) => s.sessionId !== sess.id && s.completed && s.kind === 'work' && s.performedDate <= logDate).sort((a, b) => b.performedDate.localeCompare(a.performedDate) || b.order - a.order);
  const latestSession = earlier[0]?.sessionId;
  const previous = earlier.filter((s) => s.sessionId === latestSession).sort((a, b) => a.order - b.order);
  const mine = allSets.filter((s) => (isProgram ? s.slotKey === slot.key : (s.slotKey ?? s.exerciseId) === slot.key) && s.exerciseId === slot.exerciseId);
  const previousVariants = allSets.filter((s) => s.slotKey === slot.key && s.exerciseId !== slot.exerciseId && s.completed);
  const locked = equipmentLocked(allSets);
  const work = mine.filter((s) => s.kind === 'work');
  const extras = mine.filter((s) => s.kind === 'extra');
  const step = ex.equipment.step || 5;
  const bw = ex.loadType === 'bodyweight';
  const lastWeight = [...mine].sort((a, b) => b.order - a.order)[0]?.weight ?? target?.weight ?? 0;
  let order = allSets.reduce((m, s) => Math.max(m, s.order), 0);
  const nextOrder = () => ++order;
  const key = `${sess.id}|${slot.key}`;

  const makeSet = async (kind: 'work' | 'extra', weight: number, reps: number) => {
    if (!Number.isFinite(weight) || weight < 0 || !Number.isFinite(reps) || reps < 1 || !Number.isInteger(reps)) throw new Error('Enter a valid weight and at least one whole repetition.');
    const fresh = await getSession(sess.id);
    const current = fresh ? sessionSlots(fresh).find((s) => s.key === slot.key) : null;
    if (isProgram && current?.exerciseId !== slot.exerciseId) { rerender(); throw new Error('Equipment changed on another device. Review the exercise before logging.'); }
    await save<AppSet>('sets', {
      id: crypto.randomUUID(),
      sessionId: sess.id,
      exerciseId: slot.exerciseId,
      slotKey: slot.key,
      kind,
      weight,
      reps,
      completed: true,
      performedDate: logDate,
      enteredAt: new Date().toISOString(),
      order: nextOrder(),
      rir: null,
      note: null,
      source: 'app',
    });
    syncSoon();
    startRest();
  };

  const rows: HTMLElement[] = [];
  const planned = isProgram ? slot.sets : 0;
  for (let i = 0; i < Math.max(planned, work.length); i++) {
    const rec = work[i];
    // After a logged set, later sets start from the weight actually used.
    const tw = work.length ? work.at(-1)!.weight : target?.weight ?? lastWeight;
    const tr = target?.reps[i] ?? target?.reps.at(-1) ?? slot.repMax;
    const dk = draftKey(sess.id, slot.key, slot.exerciseId, 'work', i);
    const draft = drafts.get(dk);
    rows.push(setRow({ ex, step, bw, label: String(i + 1), rec, weight: rec?.weight ?? draft?.weight ?? tw, reps: rec?.reps ?? draft?.reps ?? tr, pending,
      onDraft: (w, r) => { drafts.set(dk, { weight: w, reps: r }); persistDraft(sess.id); },
      onLog: async (w, r) => { await makeSet('work', w, r); drafts.delete(dk); persistDraft(sess.id); rerender(); }, rerender }));
  }
  extras.forEach((rec, j) => rows.push(setRow({ ex, step, bw, label: `+${j + 1}`, rec, weight: rec.weight, reps: rec.reps, pending, onLog: () => Promise.resolve(), rerender })));
  const savedExtraCount = await getLocal<number>('extra-rows:' + key, 0);
  const draftExtras = extraRows.get(key) ?? savedExtraCount;
  for (let j = 0; j < draftExtras; j++) {
    const dk = draftKey(sess.id, slot.key, slot.exerciseId, 'extra', extras.length + j);
    const draft = drafts.get(dk);
    rows.push(setRow({ ex, step, bw, label: `+${extras.length + j + 1}`, rec: undefined, weight: draft?.weight ?? lastWeight, reps: draft?.reps ?? target?.reps.at(-1) ?? slot.repMax, pending,
    onDraft: (weight, reps) => { drafts.set(dk, { weight, reps }); persistDraft(sess.id); }, onLog: async (w, r) => {
      await makeSet('extra', w, r);
      const left = Math.max(0, draftExtras - 1); extraRows.set(key, left);
      await setLocal('extra-rows:' + key, left); drafts.delete(dk); persistDraft(sess.id);
      rerender();
    }, rerender }));
  }

  const remaining = Math.max(0, planned - work.length);
  const targetLine = target && (target.weight != null || bw) && target.reps.length
    ? bw ? `${repsText(target?.reps ?? [])} reps` : `${fmtLoad(ex, target?.weight ?? 0)} × ${repsText(target?.reps ?? [])}`
    : null;
  const doneAsPlanned = remaining > 0 && target && (target.weight != null || bw)
    ? h('button', { type: 'button', class: 'btn small', onclick: () => {
        const confirm = sheet('Log remaining sets?', h('div', { class: 'stack' },
          h('p', null, 'Only log sets you have performed. These sets use the weights and repetitions currently shown.'),
          h('button', { class: 'btn primary', onclick: async (e: Event) => {
            const button = e.currentTarget as HTMLButtonElement;
            button.disabled = true;
            try {
              for (let i = work.length; i < planned; i++) {
                const dk = draftKey(sess.id, slot.key, slot.exerciseId, 'work', i);
                const draft = drafts.get(dk);
                await makeSet('work', draft?.weight ?? (work.at(-1)?.weight ?? target.weight ?? 0), draft?.reps ?? target.reps[i] ?? target.reps.at(-1) ?? slot.repMax);
                drafts.delete(dk);
              }
              persistDraft(sess.id); confirm.close(); toast(`Logged ${remaining} remaining sets.`); rerender();
            } catch (err) { toast((err as Error).message); button.disabled = false; }
          } }, 'Confirm logged sets')));
      } }, icon('check'), 'Log remaining sets')
    : null;

  const why = target?.reason ? h('details', { class: 'why' }, h('summary', null, 'Why this target?'), h('p', null, target.reason), target.estimate != null ? h('p', { class: 'note' }, `Estimated strength ${target.benchmark} → ${target.estimate} (${(target.gain ?? 0) >= 0 ? '+' : ''}${target.gain}%). Estimate = weight × (1 + reps ÷ 30).`) : null) : null;

  const actions = isProgram ? h('button', { type: 'button', class: 'btn small ghost', 'aria-label': `Options for ${ex.name}`, onclick: () => {
    const menu = sheet(ex.name, h('div', { class: 'stack' },
      h('p', { class: 'note' }, locked ? 'Equipment choices are locked after the first logged set. Reordering does not change recorded equipment.' : 'Choose your equipment before logging any sets in this workout.'),
      h('button', { class: 'btn', disabled: locked, onclick: () => { menu.close(); pickExercise(`Swap ${ex.name}`, ex, async (newId) => swap(sess, slot, newId).then(rerender)); } }, 'Swap equipment'),
      h('button', { class: 'btn', disabled: index === 0, onclick: () => { menu.close(); void move(sess, slots, index, -1).then(rerender); } }, 'Move up'),
      h('button', { class: 'btn', disabled: index === slots.length - 1, onclick: () => { menu.close(); void move(sess, slots, index, 1).then(rerender); } }, 'Move down')));
  } }, 'Options') : null;

  const complete = planned > 0 && work.filter((s) => s.completed).length >= planned;
  const loadout = target?.weight != null && !bw ? barMath(ex, target.weight) : null;
  const collapseKey = sess.id + '|' + slot.key;
  const section = h(
    'section',
    { class: `card slot${complete ? ' is-complete' : ''}`, 'aria-label': ex.name, 'data-slot-key': slot.key, 'data-plate': plateOf(sess.template) },
    h('div', { class: 'slot-head' },
      h('div', { class: 'slot-title' },
        h('h2', null, ex.name),
        howTo ? h('button', { type: 'button', class: 'howto-link', 'aria-label': `How to do ${ex.name}`, onclick: () => openHowTo(ex.name, howTo) }, icon('play'), 'How to') : null,
        h('p', { class: 'slot-plan' },
          isProgram ? `${slot.sets} sets of ${slot.repMin}–${slot.repMax}` : 'Logged before',
          complete
            ? h('span', { class: 'slot-done' }, icon('check'), 'All sets logged')
            : target ? h('span', { class: `chip ${toneFor(target.decision)}` }, DECISION_LABEL[target.decision] ?? target.decision) : null)),
      actions),
    targetLine
      ? h('div', { class: 'target-row' },
          h('span', { class: 'target-label' }, 'Target'),
          h('span', { class: 'target' }, targetLine),
          loadout)
      : null,
    why,
    previous.length ? h('p', { class: 'previous-performance note' }, h('strong', null, 'Last time on this equipment'), `, ${previous[0]!.performedDate}: ${previous.map((s) => `${s.weight} lb × ${s.reps}`).join(', ')}`) : h('p', { class: 'note' }, 'No earlier comparable sets on this equipment. Establish a comfortable baseline.'),
    h('div', { class: 'set-head', 'aria-hidden': 'true' }, h('span', null, 'Set'), h('span', null, bw ? '' : ex.loadType === 'assisted' ? 'Assist (lb)' : ex.loadType === 'weighted' ? 'Added (lb)' : 'Weight (lb)'), h('span', null, 'Reps'), h('span', null, '')),
    h('div', { class: 'sets' }, rows),
    previousVariants.length ? h('details', { class: 'historical-variants' }, h('summary', null, 'Earlier records on different equipment'), h('p', { class: 'note' }, 'These records were already stored under this plan slot. Their original exercise has been preserved.'), previousVariants.map((s) => h('p', null, `${exerciseName(s.exerciseId)}: ${s.weight} lb × ${s.reps}`))) : null,
    h('div', { class: 'slot-foot' },
      doneAsPlanned,
      h('button', { type: 'button', class: 'btn small ghost', onclick: () => {
        const count = draftExtras + 1; extraRows.set(key, count);
        void setLocal('extra-rows:' + key, count); rerender();
      } }, icon('plus'), 'Extra set')),
  );
  const noteKey = `exercise-note:${slot.key}:${slot.exerciseId}`;
  const effortKey = `exercise-effort:${slot.key}:${slot.exerciseId}`;
  const notes = h('textarea', { class: 'exercise-note', placeholder: 'Setup, technique or discomfort (optional)', 'aria-label': `Notes for ${ex.name}`, value: String(sess.extra?.[noteKey] ?? ''), onchange: async (e: Event) => {
    const fresh = await getSession(sess.id);
    await update<AppSession>('sessions', sess.id, { extra: { ...fresh?.extra, [noteKey]: (e.target as HTMLTextAreaElement).value } }); syncSoon();
  } });
  notes.value = String(sess.extra?.[noteKey] ?? '');
  section.append(h('details', { class: 'exercise-context' }, h('summary', null, 'Effort and notes (optional)'),
    h('div', { class: 'segs wide', role: 'group', 'aria-label': `Effort for ${ex.name}` }, ['Easy', 'About right', 'Very hard'].map((value) => h('button', { class: `seg wide${sess.extra?.[effortKey] === value ? ' on' : ''}`, 'aria-pressed': String(sess.extra?.[effortKey] === value), onclick: async () => {
      const fresh = await getSession(sess.id);
      await update<AppSession>('sessions', sess.id, { extra: { ...fresh?.extra, [effortKey]: value, [noteKey]: notes.value } }); syncSoon(); rerender();
    } }, value))), notes));
  if (!complete) return section;
  const wrapper = h('details', { class: 'completed-lift', open: expanded.has(collapseKey), ontoggle: (e: Event) => {
    (e.currentTarget as HTMLDetailsElement).open ? expanded.add(collapseKey) : expanded.delete(collapseKey);
  } }, h('summary', null, h('span', { class: 'complete-check' }, icon('check')), h('span', null, h('strong', null, ex.name), h('span', { class: 'muted' }, work.map((s) => `${s.weight} × ${s.reps}`).join(', '))), h('span', { class: 'muted' }, 'Complete')), section);
  wrapper.dataset['slotKey'] = slot.key;
  return wrapper;
}

function setRow(o: {
  ex: Exercise;
  step: number;
  bw: boolean;
  label: string;
  rec: AppSet | undefined;
  weight: number;
  reps: number;
  pending: Set<string>;
  onDraft?: (w: number, r: number) => void;
  onLog: (w: number, r: number) => Promise<void>;
  rerender: () => void;
}): HTMLElement {
  let w = o.weight;
  let r = o.reps;
  const rec = o.rec;
  const done = !!rec?.completed;
  const persist = async (changes: Partial<AppSet>) => {
    if (!rec) return;
    await update<AppSet>('sets', rec.id, changes);
    syncSoon();
    status.replaceChildren(statusIcon(true));
  };
  const status = h('span', { class: 'set-status' }, rec ? statusIcon(o.pending.has(rec.id)) : null);
  const weight = o.bw
    ? h('span', { class: 'bw' }, 'Bodyweight')
    : stepper({ value: w, step: o.step, label: `Set ${o.label} weight`, decimals: true, onChange: (v) => {
        w = v;
        o.onDraft?.(w, r);
        void persist({ weight: v });
      } });
  const reps = stepper({ value: r, step: 1, min: 1, label: `Set ${o.label} reps`, onChange: (v) => {
    r = v;
    o.onDraft?.(w, r);
    void persist({ reps: v });
  } });
  const check = h('button', {
    type: 'button',
    class: `check${done ? ' on' : ''}`,
    'aria-label': done ? `Set ${o.label} logged; tap to undo` : `Log set ${o.label}`,
    'aria-pressed': String(done),
    onclick: async () => {
      if (!rec) {
        check.disabled = true;
        try { await o.onLog(w, r); } catch (err) { check.disabled = false; toast((err as Error).message); }
        return;
      }
      await update<AppSet>('sets', rec.id, { completed: !rec.completed });
      syncSoon();
      o.rerender();
    },
  }, icon('check'));
  return h('div', { class: `set-row${done ? ' done' : ''}${rec ? '' : ' draft'}` }, h('span', { class: 'set-label' }, o.label, status), weight, reps, check);
}

function statusIcon(isPending: boolean): HTMLElement {
  return isPending
    ? h('span', { class: 'sync-dot pending', title: 'Saved on this device; waiting to sync', 'aria-label': 'Saved on this device, waiting to sync' })
    : h('span', { class: 'sync-dot', title: 'Saved and synced', 'aria-label': 'Saved and synced' });
}

/** Bar math for barbell lifts on a 45 lb bar: the plates to load on each side. */
const PLATES = [45, 35, 25, 10, 5, 2.5];
export function platesPerSide(total: number, bar = 45): number[] | null {
  let side = (total - bar) / 2;
  if (side < 0) return null;
  const out: number[] = [];
  for (const p of PLATES) while (side >= p - 1e-9) { out.push(p); side -= p; }
  return Math.abs(side) < 1e-9 ? out : null;
}
function barMath(ex: Exercise, total: number): HTMLElement | null {
  if (ex.loadType !== 'external' || !/^barbell\b|^romanian deadlift$/i.test(ex.name)) return null;
  const plates = platesPerSide(total);
  if (!plates) return null;
  return h('p', { class: 'loadout', 'aria-label': plates.length ? `Load ${plates.join(' + ')} lb on each side of a 45 lb bar` : 'Empty 45 lb bar' },
    h('span', null, plates.length ? 'Each side' : 'Empty bar'),
    plates.map((p) => h('b', { class: 'plt', 'data-w': String(p), 'aria-hidden': 'true' }, fmtNum(p))));
}

const fmtLoad = (ex: Exercise, w: number): string =>
  ex.loadType === 'assisted' ? `${fmtNum(w)} lb assist` : ex.loadType === 'weighted' ? (w > 0 ? `+${fmtNum(w)} lb` : 'Bodyweight') : `${fmtNum(w)} lb`;
const repsText = (reps: number[]): string => (reps.length && reps.every((x) => x === reps[0]) ? `${reps[0]}` : reps.join(', '));
const toneFor = (d: string): string => (d === 'add-weight' || d === 'calibrate' || d === 'conflict-jump' ? 'good' : d === 'repeat' || d === 'hold' || d === 'repeat-after-break' || d === 'conflict-extend' ? 'warn' : d === 'step-back' ? 'bad' : 'accent');

async function move(sess: AppSession, slots: Slot[], i: number, dir: -1 | 1): Promise<void> {
  const order = slots.map((s) => s.key);
  const j = i + dir;
  if (j < 0 || j >= order.length) return;
  [order[i], order[j]] = [order[j]!, order[i]!];
  await update<AppSession>('sessions', sess.id, { order });
  syncSoon();
}

async function swap(sess: AppSession, slot: Slot, exerciseId: string): Promise<void> {
  if (equipmentLocked(await setsForSession(sess.id))) { toast('Equipment is locked after logging starts. Choose replacements before the first set.'); return; }
  const fresh = await getSession(sess.id);
  if (!fresh) return;
  sess = fresh;
  const swaps = { ...sess.swaps };
  const tmplSlot = workoutByKey(sess.template)?.slots.find((s) => s.key === slot.key);
  if (tmplSlot && tmplSlot.exerciseId === exerciseId) delete swaps[slot.key];
  else swaps[slot.key] = exerciseId;
  const targets = { ...sess.targets, [slot.key]: await targetFor({ ...slot, exerciseId }, sess.date, sess.id) };
  await update<AppSession>('sessions', sess.id, { swaps, targets });
  syncSoon();
  toast(`Swapped to ${exerciseName(exerciseId)}.`);
}

async function addExercise(sess: AppSession, exerciseId: string): Promise<void> {
  // Big multi-joint lifts get a heavier rep range than small isolation moves.
  const compound = /squat|press|row|deadlift|pulldown|pull up|lunge|dip/i.test(exerciseName(exerciseId));
  const slot: Slot = {
    key: `${sess.template}/x${(sess.added?.length ?? 0) + 1}-${Date.now().toString(36)}`,
    exerciseId,
    role: compound ? 'secondary' : 'isolation',
    sets: 3,
    repMin: compound ? 8 : 10,
    repMax: compound ? 12 : 15,
  };
  const targets = { ...sess.targets, [slot.key]: await targetFor(slot, sess.date, sess.id) };
  await update<AppSession>('sessions', sess.id, { added: [...(sess.added ?? []), slot], targets });
  syncSoon();
}

/** Exercise picker: same main muscle first, then everything at your gym. */
function pickExercise(title: string, current: Exercise | null, onPick: (id: string) => Promise<void>): void {
  const primary = current ? Object.entries(current.muscles).find(([, v]) => v === 1)?.[0] : undefined;
  const all = Object.keys(MUSCLES).map((name) => ({ id: slugify(name), name, primary: Object.entries(MUSCLES[name]!).find(([, v]) => v === 1)?.[0] ?? '' }));
  const list = h('ul', { class: 'pick-list' });
  const search = h('input', { type: 'search', placeholder: 'Search exercises', 'aria-label': 'Search exercises', class: 'search' });
  const draw = () => {
    clear(list);
    const q = search.value.trim().toLowerCase();
    const items = all
      .filter((e) => e.id !== current?.id && (!q || e.name.toLowerCase().includes(q) || e.primary.toLowerCase().includes(q)))
      .sort((a, b) => Number(b.primary === primary) - Number(a.primary === primary) || a.name.localeCompare(b.name));
    for (const e of items) {
      list.append(h('li', null, h('button', { type: 'button', class: 'pick', onclick: async () => {
        s.close();
        await onPick(e.id);
      } }, h('strong', null, e.name), h('span', { class: 'muted' }, e.primary === primary && primary ? `${e.primary}, same main muscle` : e.primary))));
    }
  };
  search.addEventListener('input', draw);
  draw();
  const s = sheet(title, h('div', null, search, list));
}
