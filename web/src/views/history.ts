// History tab: month calendar; pick a day to see its workouts and sets; tap an exercise to correct its sets.

import { fill, fmtNum, h, icon, sheet, stepper, toast } from '../ui.ts';
import { exerciseFor, exerciseName, plateOf, workoutName, type Plate } from '../coach.ts';
import { cardioBetween, getSession, remove, setsBetween, update, type AppCardio, type AppSet } from '../store.ts';
import { addDays, longDate, monthTitle, parseIso, today, toIso } from '../dates.ts';
import { weekKey } from '../dates.ts';
import { weekBoard, weekProgress } from '../coach.ts';
import { trainingOverview } from './overview.ts';
import { syncSoon } from '../sync-client.ts';
import { cardioSheet, formatCardio } from './cardio.ts';
import { healthWorkouts, healthDaySection } from './watch.ts';
import type { WatchWorkout } from '../../../src/watch.ts';

let month = today().slice(0, 7);
let selected = today();
let searchQuery = '';
let searchVersion = 0;

export async function renderHistory(root: HTMLElement): Promise<void> {
  const board = await weekBoard(), progress = weekProgress(board.items.filter((i) => !i.template.optional), board.week);
  const overview = await trainingOverview(weekKey(today()), addDays(weekKey(today()), 6), progress.planned, progress.done);
  const first = `${month}-01`;
  const d = parseIso(first);
  const last = toIso(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12));
  const sets = (await setsBetween(first, last)).filter((s) => s.completed && s.kind !== 'warmup');
  const cardio = await cardioBetween(first, last);
  const health = await healthWorkouts(first, last);
  const byDay = new Map<string, { sets: number; cardio: number; health: number; plates: Set<Plate | 'cardio'> }>();
  const dayOf = (d: string) => byDay.get(d) ?? (byDay.set(d, { sets: 0, cardio: 0, health: 0, plates: new Set() }), byDay.get(d)!);
  const templates = new Map<string, string>();
  await Promise.all([...new Set(sets.map((s) => s.sessionId))].map(async (id) => templates.set(id, (await getSession(id))?.template ?? '')));
  for (const s of sets) {
    const d = dayOf(s.performedDate);
    d.sets++;
    d.plates.add(plateOf(templates.get(s.sessionId) ?? ''));
  }
  for (const c of cardio) dayOf(c.date).cardio++;
  for (const workout of health) { const day = dayOf(workout.localDate); day.health++; day.plates.add(workout.category === 'cardio' ? 'cardio' : 'steel'); }

  const lead = (d.getDay() + 6) % 7;
  const cells: HTMLElement[] = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x, i) => h('span', { class: 'dow', 'aria-hidden': 'true', key: i }, x));
  for (let i = 0; i < lead; i++) cells.push(h('span', { class: 'day blank', 'aria-hidden': 'true' }));
  for (let day = first; day <= last; day = addDays(day, 1)) {
    const info = byDay.get(day);
    const isSel = day === selected;
    cells.push(
      h('button', {
        type: 'button',
        class: `day${isSel ? ' sel' : ''}${day === today() ? ' today' : ''}`,
        'aria-pressed': String(isSel),
        'aria-label': `${longDate(day)}${info ? `: ${info.sets} sets${info.cardio ? `, ${info.cardio} cardio` : ''}${info.health ? `, ${info.health} Apple Health sessions` : ''}` : ''}`,
        onclick: () => {
          selected = day;
          void renderHistory(root);
        },
      },
      String(Number(day.slice(8))),
      h('span', { class: 'dots' }, [...(info?.plates ?? [])].slice(0, 2).map((p) => h('i', { class: 'dot', 'data-plate': p })), info?.cardio ? h('i', { class: 'dot', 'data-plate': 'cardio' }) : null)),
    );
  }
  const shift = (n: number) => {
    const m = new Date(d.getFullYear(), d.getMonth() + n, 1, 12);
    month = toIso(m).slice(0, 7);
    selected = month === today().slice(0, 7) ? today() : `${month}-01`;
    void renderHistory(root);
  };

  const search = h('input', { type: 'search', class: 'search', placeholder: 'Search an exercise across your history', 'aria-label': 'Search exercise history', value: searchQuery });
  const results = h('section', { class: 'exercise-results', 'aria-live': 'polite' });
  const calendar = h('div', { class: 'cols history' },
    h('section', { class: 'col', 'aria-label': 'Calendar' },
      h('div', { class: 'cal-head' },
        h('button', { class: 'icon-btn', 'aria-label': 'Previous month', onclick: () => shift(-1) }, icon('back')),
        h('h2', null, monthTitle(first)),
        h('button', { class: 'icon-btn flip', 'aria-label': 'Next month', disabled: month >= today().slice(0, 7), onclick: () => shift(1) }, icon('back'))),
      h('div', { class: 'calendar', role: 'group', 'aria-label': monthTitle(first) }, cells)),
    await dayDetail(selected, sets.filter((s) => s.performedDate === selected), cardio.filter((c) => c.date === selected), health.filter((w) => w.localDate === selected), () => void renderHistory(root)));
  let timer: ReturnType<typeof setTimeout>;
  const drawSearch = async () => {
    const version = ++searchVersion;
    const q = searchQuery.trim().toLowerCase(); calendar.hidden = !!q; results.hidden = !q;
    if (!q) { fill(results); return; }
    fill(results, h('p', { class: 'muted' }, 'Searching saved exercise records…'));
    const rows = (await setsBetween('1900-01-01', today())).filter((s) => s.completed && exerciseName(s.exerciseId, s.original?.['exercise'] as string | undefined).toLowerCase().includes(q));
    if (version !== searchVersion) return;
    const groups = new Map<string, AppSet[]>();
    for (const set of rows) { const key = `${set.performedDate}|${set.exerciseId}|${set.sessionId}`; groups.set(key, [...(groups.get(key) ?? []), set]); }
    const matches = [...groups.values()].sort((a, b) => b[0]!.performedDate.localeCompare(a[0]!.performedDate));
    fill(results, h('h2', null, 'Exercise history'), h('p', { class: 'note' }, `${matches.length} matching sessions. Equipment histories stay separate. Showing the latest 100.`),
      matches.length ? matches.slice(0, 100).map((list) => h('button', { class: 'hist-row', onclick: () => editSets(exerciseName(list[0]!.exerciseId), list, () => void drawSearch()) },
        h('span', null, exerciseName(list[0]!.exerciseId), h('span', { class: 'muted ex-meta' }, `${longDate(list[0]!.performedDate)}${list[0]!.exerciseId.startsWith('fitbod-') ? ', Fitbod equipment' : ''}`)),
        h('span', { class: 'mono' }, list.map((s) => `${fmtNum(s.weight)} × ${s.reps}`).join(', ')))) : h('p', { class: 'empty' }, 'No matching exercise records.'));
  };
  search.addEventListener('input', () => { searchQuery = search.value; clearTimeout(timer); searchVersion++; timer = setTimeout(() => void drawSearch(), 180); });
  fill(
    root,
    h('header', { class: 'page-head' }, h('h1', null, 'History')),
    h('div', { class: 'history-overview' },
      h('div', { class: 'stack' }, overview.latest, h('div', { class: 't-cardio' }, h('p', { class: 'note' }, overview.cardioCount ? `${overview.cardioCount} ${overview.cardioCount === 1 ? 'activity' : 'activities'}, ${Math.round(overview.cardioMinutes)} min this week` : 'No cardio logged this week'), h('button', { type: 'button', class: 'btn', onclick: () => void cardioSheet({ onSaved: () => void renderHistory(root) }) }, icon('plus'), 'Log cardio'))),
      h('details', { class: 'activity-details' }, h('summary', null, 'This week’s activity'), overview.metrics, overview.chart)),
    search, results, calendar,
  );
  await drawSearch();
}

async function dayDetail(day: string, sets: AppSet[], cardio: AppCardio[], health: WatchWorkout[], refresh: () => void): Promise<HTMLElement> {
  const box = h('section', { class: 'day-detail' }, h('h2', { class: 'section-title' }, longDate(day)), h('a', { class: 'btn ghost small', href: `#recap/${day}` }, 'Open daily recap'));
  if (!sets.length && !cardio.length && !health.length) {
    box.append(h('p', { class: 'muted' }, day > today() ? 'This day hasn’t happened yet.' : 'Nothing logged on this day. Pick a day with a coloured dot to see its workout.'));
  }
  const bySession = new Map<string, AppSet[]>();
  for (const s of sets) bySession.set(s.sessionId, [...(bySession.get(s.sessionId) ?? []), s]);
  for (const [sid, list] of bySession) {
    const sess = await getSession(sid);
    const card = h('div', { class: 'card day-card', 'data-plate': plateOf(sess?.template ?? '') }, h('h3', null, sess ? workoutName(sess.template) : 'Workout', sess?.source && sess.source !== 'app' ? h('span', { class: 'muted' }, sess.source === 'fitbod' ? 'from Fitbod' : 'from your earlier app') : null));
    const byEx = new Map<string, AppSet[]>();
    for (const s of list.sort((a, b) => a.order - b.order)) byEx.set(s.exerciseId, [...(byEx.get(s.exerciseId) ?? []), s]);
    for (const [exId, xs] of byEx) {
      const ex = await exerciseFor(exId);
      const text = xs.map((s) => (ex.loadType === 'bodyweight' ? `${s.reps}` : `${fmtNum(s.weight)}×${s.reps}`)).join(', ');
      card.append(h('button', { type: 'button', class: 'hist-row', onclick: () => editSets(ex.name, xs, refresh) }, h('span', null, ex.name), h('span', { class: 'mono' }, ex.loadType === 'assisted' ? `assist ${text}` : text)));
    }
    if (sess) card.append(h('a', { class: 'link', href: `#w/${sess.id}` }, 'Open this workout'));
    box.append(card);
  }
  if (cardio.length) {
    box.append(h('div', { class: 'card' }, h('h3', null, 'Cardio'), cardio.map((c) => h('button', { type: 'button', class: 'hist-row', 'aria-label': `Edit ${c.activity}, ${formatCardio(c)}`, onclick: () => void cardioSheet({ existing: c, onSaved: refresh }) }, h('span', null, c.activity), h('span', { class: 'mono' }, formatCardio(c))))));
  }
  const healthSection = healthDaySection(health);
  if (healthSection) box.append(healthSection);
  if (day <= today()) box.append(h('button', { type: 'button', class: 'btn ghost small', onclick: () => void cardioSheet({ date: day, onSaved: refresh }) }, icon('plus'), 'Log cardio on this day'));
  return box;
}

function editSets(name: string, sets: AppSet[], refresh: () => void): void {
  const body = h('div', { class: 'edit-list' });
  for (const s of sets) {
    const date = h('input', { type: 'date', value: s.performedDate, max: today(), 'aria-label': 'Date performed', onchange: async (e: Event) => {
      const v = (e.target as HTMLInputElement).value;
      if (v) {
        await update<AppSet>('sets', s.id, { performedDate: v });
        syncSoon();
        toast(`Moved to ${longDate(v)}.`);
      }
    } });
    body.append(
      h('div', { class: 'edit-row' },
        stepper({ value: s.weight, step: 5, label: 'Weight', decimals: true, onChange: (v) => void update<AppSet>('sets', s.id, { weight: v }).then(() => syncSoon()) }),
        stepper({ value: s.reps, step: 1, label: 'Reps', onChange: (v) => void update<AppSet>('sets', s.id, { reps: v }).then(() => syncSoon()) }),
        date,
        h('button', { type: 'button', class: 'icon-btn danger', 'aria-label': 'Delete set', onclick: async (e: Event) => {
          await remove('sets', s.id);
          syncSoon();
          (e.currentTarget as HTMLElement).closest('.edit-row')?.remove();
          toast('Set deleted.');
        } }, icon('trash'))),
    );
  }
  body.append(h('p', { class: 'note' }, 'Changes save as you make them and only affect these sets.'));
  sheet(name, body, { onClose: refresh });
}

