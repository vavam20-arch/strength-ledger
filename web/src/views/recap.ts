import { fill, fmtNum, h, icon, sheet, toast } from '../ui.ts';
import { allSessions, cardioBetween, getSession, save, setsBetween, update, type AppCardio, type AppSession, type AppSet } from '../store.ts';
import { get, getAll } from '../db.ts';
import { addDays, longDate, shortDate, today } from '../dates.ts';
import { exerciseFor, plateOf, workoutName } from '../coach.ts';
import { healthWorkouts } from './watch.ts';
import { recoverySection, checkInSheet, type CheckIn } from './recovery.ts';
import { cardioSheet, formatCardio } from './cardio.ts';
import { syncSoon } from '../sync-client.ts';
import { activeTrainingLinks, activityFamily, cardioActivities, cardioActivityMinutes, liftingMinutes, type TrainingLink } from '../../../src/recap.ts';
import type { SyncedRecord } from '../../../src/sync/merge.ts';
import type { WatchWorkout } from '../../../src/watch.ts';

export async function renderRecap(root: HTMLElement, requested: string): Promise<void> {
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(requested) && Number.isFinite(Date.parse(requested));
  const date = valid && requested <= today() ? requested : today();
  const refresh = () => void renderRecap(root, date);
  const [allSets, manual, watches, records] = await Promise.all([setsBetween(date, date), cardioBetween(date, date), healthWorkouts(date, date), getAll<SyncedRecord>('settings')]);
  const sets = allSets.filter((s) => s.completed && s.kind !== 'warmup');
  const sessions = (await Promise.all([...new Set(sets.map((s) => s.sessionId))].map(getSession))).filter((s): s is AppSession => !!s && !s.deleted);
  const links = activeTrainingLinks(records), activities = cardioActivities(manual, watches, links);
  const check = await get<CheckIn>('settings', `training-checkin:${date}`);
  const body = h('div', { class: 'recap-primary' });
  const stat = (label: string, value: string, note: string) => h('div', { class: 'overview-metric' }, h('span', { class: 'note' }, label), h('strong', null, value), h('span', { class: 'note' }, note));
  const pending = activities.filter((a) => a.pending).length;
  body.append(h('div', { class: 'overview-metrics' }, stat('Cardio', `${Math.round(cardioActivityMinutes(activities))} min`, pending ? `${pending} possible matches excluded` : 'Counted once after linking'), stat('Sets logged', String(sets.length), 'Working and extra sets'), stat('Lifting time', `${Math.round(liftingMinutes(watches))} min`, watches.some((w) => w.category === 'strength') ? 'Watch recordings, including rest' : 'No Watch recording')));
  if (!sets.length && !manual.length && !watches.length) body.append(h('p', { class: 'empty' }, 'No training recorded on this day. Sleep and check-ins can still appear.'));
  const cardio = h('section', { class: 'recap-section' }, h('h2', null, 'Cardio'));
  for (const activity of activities) {
    const { manual: m, watch: w } = activity;
    const block = h('div', { class: 'recap-activity' },
      h('div', { class: 'row between' }, h('h3', null, m?.activity ?? w!.activity), h('strong', { class: 'recap-duration' }, `${Math.round(activity.minutes)} min`)),
      h('p', { class: 'note' }, activity.linked ? 'Linked log and Watch recording, counted once.' : m ? 'Strength Ledger entry.' : activity.pending ? 'Watch recording awaiting a possible manual match, excluded from the combined total.' : 'Apple Health recording.'),
      w ? watchReadout(w) : null,
      m ? h('button', { type: 'button', class: 'link', onclick: () => void cardioSheet({ existing: m as AppCardio, onSaved: refresh }) }, 'Edit manual entry') : null,
      w ? h('button', { type: 'button', class: 'link', onclick: () => void linkSheet(w, date, manual, sessions, links, refresh) }, activity.linked ? 'Review link and duration' : 'Review matching entry') : null);
    cardio.append(block);
  }
  if (activities.length) { cardio.append(h('p', { class: 'note' }, 'Heart rate adds cardiovascular context. Compare similar activities and settings.')); body.append(cardio); }
  const lifting = h('section', { class: 'recap-section' }, h('h2', null, 'Lifting'));
  const linkedWatch = new Set<string>();
  for (const session of sessions) {
    const own = sets.filter((s) => s.sessionId === session.id);
    const link = links.find((l) => l.targetKind === 'session' && l.targetId === session.id && l.targetDate === date);
    const watch = link ? watches.find((w) => w.id === link.watchId && w.category === 'strength') : undefined;
    if (watch) linkedWatch.add(watch.id);
    const block = h('div', { class: 'recap-activity', 'data-plate': plateOf(session.template) },
      h('h3', null, workoutName(session.template)), h('p', { class: 'note' }, `${own.length} sets logged on this day${watch ? `, linked to ${Math.round(watch.durationSec / 60)} min Watch recording` : ''}.`));
    const groups = new Map<string, AppSet[]>();
    for (const set of own) groups.set(set.exerciseId, [...(groups.get(set.exerciseId) ?? []), set]);
    for (const [exerciseId, xs] of groups) {
      const ex = await exerciseFor(exerciseId);
      block.append(h('div', { class: 'recap-lift-row' }, h('strong', null, ex.name), h('span', { class: 'mono' }, xs.map((s) => ex.loadType === 'bodyweight' ? `${s.reps} reps` : `${fmtNum(s.weight)} ${ex.loadType === 'assisted' ? 'lb assist' : 'lb'} × ${s.reps}`).join(', '))));
    }
    if (watch) block.append(watchReadout(watch), h('button', { class: 'link', type: 'button', onclick: () => void linkSheet(watch, date, manual, sessions, links, refresh) }, 'Review Watch link'));
    block.append(h('a', { class: 'link', href: `#w/${session.id}` }, 'Open this workout'));
    lifting.append(block);
  }
  for (const w of watches.filter((w) => w.category !== 'cardio' && !linkedWatch.has(w.id))) {
    lifting.append(h('div', { class: 'recap-activity' }, h('div', { class: 'row between' }, h('h3', null, w.activity), h('strong', { class: 'recap-duration' }, `${Math.round(w.durationSec / 60)} min`)), watchReadout(w), w.category === 'strength' && sessions.length ? h('button', { type: 'button', class: 'link', onclick: () => void linkSheet(w, date, manual, sessions, links, refresh) }, 'Link to a logged workout') : h('p', { class: 'note' }, 'Watch recording, separate from logged sets.')));
  }
  if (sets.length || watches.some((w) => w.category !== 'cardio')) { lifting.append(h('p', { class: 'note' }, 'Load, repetitions and how the sets felt describe lifting effort. Heart rate and recording time add context; they never complete planned sets.')); body.append(lifting); }
  if (date <= today()) body.append(h('button', { type: 'button', class: 'btn ghost', onclick: () => void cardioSheet({ date, onSaved: refresh }) }, icon('plus'), 'Log cardio on this day'));
  fill(root,
    h('nav', { class: 'recap-navigation', 'aria-label': 'Recap navigation' }, h('a', { class: 'link', href: '#train' }, icon('back'), 'Training week'), h('div', { class: 'row' }, h('a', { class: 'btn ghost small', href: `#recap/${addDays(date, -1)}`, 'aria-label': 'Previous day' }, icon('back')), date < today() ? h('a', { class: 'btn ghost small', href: `#recap/${addDays(date, 1)}`, 'aria-label': 'Next day' }, 'Next day') : null)),
    h('header', { class: 'page-head' }, h('p', { class: 'note' }, 'Daily training recap'), h('h1', null, longDate(date))),
    h('div', { class: 'recap-layout' }, body, h('aside', { class: 'recap-aside' },
      await recoverySection(date, refresh, true),
      h('section', { class: 'recovery-block' }, h('h2', null, 'How it felt'), h('p', { class: 'note' }, check?.effort ? `Your session effort: ${check.effort}/10. Self-reported.` : 'How challenging did the whole visit feel? Optional, separate from heart rate.'), h('button', { type: 'button', class: 'btn', onclick: () => void checkInSheet(date, refresh, true) }, check?.effort ? 'Edit session effort' : 'Add session effort')))));
}
function watchReadout(w: WatchWorkout): HTMLElement {
  const time = new Intl.DateTimeFormat(undefined, { timeZone: w.timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(w.startTime));
  return h('div', { class: 'watch-readout' }, h('p', { class: 'note' }, `${time}, ${w.sourceName}, ${w.timeZone}`), h('div', { class: 'heart-metrics' },
    h('div', null, h('strong', null, w.avgHeartRate == null ? 'Unavailable' : `${Math.round(w.avgHeartRate)} bpm`), h('span', { class: 'note' }, 'Average heart rate')),
    h('div', null, h('strong', null, w.maxHeartRate == null ? 'Unavailable' : `${Math.round(w.maxHeartRate)} bpm`), h('span', { class: 'note' }, 'Recorded peak'))));
}
async function linkSheet(watch: WatchWorkout, date: string, cardio: AppCardio[], sessions: AppSession[], links: TrainingLink[], refresh: () => void): Promise<void> {
  const kind: TrainingLink['targetKind'] = watch.category === 'cardio' ? 'cardio' : 'session';
  const candidates = kind === 'cardio' ? cardio.filter((m) => activityFamily(m.activity) === activityFamily(watch.activity)).map((m) => ({ id: m.id, name: `${m.activity}, ${formatCardio(m)}` })) : sessions.map((s) => ({ id: s.id, name: workoutName(s.template) }));
  const existing = links.find((l) => l.watchId === watch.id), id = `training-link:${watch.id}`;
  const select = h('select', { class: 'text-input', 'aria-label': 'Matching logged entry' }, h('option', { value: '' }, 'Keep recording separate'), candidates.map((c) => h('option', { value: c.id, disabled: links.some((l) => l.watchId !== watch.id && l.targetKind === kind && l.targetId === c.id && l.targetDate === date) }, c.name)));
  select.value = existing?.targetId ?? '';
  const duration = h('select', { class: 'text-input', 'aria-label': 'Duration used in totals' }, h('option', { value: 'watch' }, `Use Watch duration, ${Math.round(watch.durationSec / 60)} min`), h('option', { value: 'manual' }, 'Keep manually logged duration'));
  duration.value = existing?.durationSource ?? 'watch';
  const form = h('form', { class: 'stack', onsubmit: async (e: Event) => {
    e.preventDefault();
    const current = await get<TrainingLink>('settings', id);
    const latest = activeTrainingLinks(await getAll<SyncedRecord>('settings'));
    if (select.value && latest.some((l) => l.watchId !== watch.id && l.targetKind === kind && l.targetId === select.value && l.targetDate === date)) { toast('That entry is already linked. Review its current connection first.'); return; }
    const values = { kind: 'training-link' as const, watchId: watch.id, targetId: select.value, targetDate: date, targetKind: kind, durationSource: duration.value as 'watch' | 'manual', active: !!select.value, separate: !select.value };
    if (current) await update<TrainingLink>('settings', id, values); else await save<TrainingLink>('settings', { id, ...values });
    syncSoon(); modal.close(); refresh(); toast(select.value ? 'Recording linked. Original records kept.' : 'Recording kept separate.');
  } }, h('p', null, `${watch.activity}, ${Math.round(watch.durationSec / 60)} min, ${shortDate(date)}. Check activity and timing before linking. Neither original record is deleted.`),
  h('label', { class: 'stack' }, 'Matching logged entry', select), kind === 'cardio' ? h('label', { class: 'stack' }, 'Duration to use', duration) : null,
  h('p', { class: 'note' }, candidates.length ? 'Possible manual/Watch duplicates stay out of combined cardio totals until reviewed. A linked session never creates lifting sets.' : 'No matching logged entry on this day. The Watch recording stays separate.'), h('button', { type: 'submit', class: 'btn primary' }, 'Save connection'));
  const modal = sheet('Review recording connection', form);
}
