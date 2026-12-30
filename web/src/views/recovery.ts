import { get, getAll } from '../db.ts';
import { save, update } from '../store.ts';
import { fill, h, sheet, toast } from '../ui.ts';
import { addDays, shortDate, today } from '../dates.ts';
import { syncSoon } from '../sync-client.ts';
import { sleepIntervals, sleepNights, type SleepNight } from '../../../src/sleep.ts';
import type { SyncedRecord } from '../../../src/sync/merge.ts';

export interface CheckIn extends SyncedRecord { date: string; energy: number | null; soreness: number | null; effort: number | null }
export const sleepHistory = async (): Promise<SleepNight[]> => sleepNights(sleepIntervals(await getAll<SyncedRecord>('settings')));
export const sleepTime = (sec: number): string => { const min = Math.round(sec / 60); return `${Math.floor(min / 60)} h ${min % 60} min`; };
export async function recoverySection(date: string, refresh: () => void, compact = false): Promise<HTMLElement> {
  const nights = (await sleepHistory()).filter((n) => n.date <= date);
  const night = nights.find((n) => n.date === date);
  const check = await get<CheckIn>('settings', `training-checkin:${date}`);
  const window = Array.from({ length: 7 }, (_, i) => addDays(date, i - 6));
  const baseline = nights.filter((n) => n.date >= addDays(date, -7) && n.date < date);
  const avg = baseline.length >= 3 ? baseline.reduce((sum, n) => sum + n.asleepSec, 0) / baseline.length : null;
  const box = h('section', { class: 'recovery-block', 'aria-label': compact ? 'Sleep before training' : 'Sleep and recovery' },
    h('div', { class: 'section-title row between' }, h('h2', null, compact ? 'Sleep context' : 'Sleep and recovery'), h('span', { class: 'note' }, shortDate(date))),
    night ? h('div', { class: 'sleep-readout' }, h('strong', { class: 'recovery-number' }, sleepTime(night.asleepSec)), h('p', { class: 'note' }, 'Recorded sleep, estimates from ' + night.sourceName)) : h('div', { class: 'sleep-empty' }, h('h3', null, 'No sleep recorded here yet'), h('p', { class: 'note' }, 'Update Ledger Health on your iPhone, then allow read access for Sleep. Missing nights stay empty.')),
    night && avg != null ? h('p', { class: 'note' }, `${Math.round(Math.abs(night.asleepSec - avg) / 60)} min ${night.asleepSec >= avg ? 'above' : 'below'} your average across ${baseline.length} prior recorded nights.`) : night ? h('p', { class: 'note' }, 'A comparison appears after at least three earlier recorded nights in the prior seven days.') : null,
    !compact ? h('div', { class: 'sleep-week', 'aria-label': 'Recorded sleep in the last seven days' }, window.map((day) => {
      const n = nights.find((n) => n.date === day);
      return h('button', { class: 'sleep-day', type: 'button', 'aria-label': `${shortDate(day)}: ${n ? sleepTime(n.asleepSec) : 'not recorded'}`, onclick: () => n ? sleepDetail(n) : toast('No readable sleep records for this night.') },
        h('span', { class: `sleep-bar${n ? '' : ' missing'}`, style: `--sleep-height:${n ? Math.min(100, n.asleepSec / 360) : 2}%` }),
        h('span', { class: 'note' }, new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: 'narrow' })));
    })) : null,
    night ? h('button', { class: 'link sleep-details', type: 'button', onclick: () => sleepDetail(night) }, 'View sleep and sources') : null,
    h('div', { class: 'recovery-checkin' }, h('h3', null, 'How are you feeling?'),
      h('p', { class: 'note' }, check && (check.energy || check.soreness) ? `${check.energy ? `Energy ${check.energy}/5` : 'Energy not recorded'}, ${check.soreness ? `soreness ${check.soreness}/5` : 'soreness not recorded'}. Self-reported.` : 'A quick energy and soreness check adds your own perspective.'),
      h('button', { type: 'button', class: 'btn', onclick: () => void checkInSheet(date, refresh) }, check ? 'Edit check-in' : 'Quick check-in')),
    h('p', { class: 'note' }, 'Sleep adds context. It does not diagnose recovery or change your planned sets.'));
  return box;
}
function sleepDetail(night: SleepNight): void {
  const stageNames: Record<string, string> = { core: 'Core', deep: 'Deep', rem: 'REM', asleep: 'Unspecified stage' };
  sheet('Sleep in context', h('div', { class: 'stack' },
    h('p', { class: 'recovery-number' }, sleepTime(night.asleepSec)),
    h('p', null, `Sleep window ending ${shortDate(night.date)}. Nights are grouped noon to noon in the record’s time zone, including naps in that window.`),
    ...Object.entries(night.stages).map(([stage, seconds]) => h('div', { class: 'row between' }, h('span', null, stageNames[stage] ?? stage), h('strong', null, sleepTime(seconds!)))),
    h('p', { class: 'note' }, `${night.sourceName}, ${night.timeZone}. ${night.sourceCount > 1 ? 'Several sources were available; one source was selected to avoid counting overlapping sleep twice.' : 'One sleep source.'}`),
    h('p', { class: 'note' }, 'Staged Watch sleep is preferred, followed by another staged source, then unspecified sleep. Overlaps are counted once. In-bed and awake time do not count as sleep. Stage values are estimates, not a medical assessment.')));
}
export async function checkInSheet(date: string, refresh: () => void, effortOnly = false): Promise<void> {
  const id = `training-checkin:${date}`, existing = await get<CheckIn>('settings', id);
  const field = (name: 'energy' | 'soreness' | 'effort', title: string, max: number) => {
    const select = h('select', { class: 'text-input', 'aria-label': title }, h('option', { value: '' }, 'Not recorded'), Array.from({ length: max }, (_, i) => h('option', { value: i + 1 }, `${i + 1}${i === 0 ? name === 'soreness' ? ', none' : name === 'energy' ? ', very low' : ', very easy' : i === max - 1 ? name === 'soreness' ? ', very sore' : name === 'energy' ? ', very high' : ', maximal' : ''}`)));
    select.value = existing?.[name] != null ? String(existing[name]) : '';
    return { name, select, label: h('label', { class: 'stack' }, title, select) };
  };
  const fields = effortOnly ? [field('effort', 'Session effort, 1–10', 10)] : [field('energy', 'Energy, 1–5', 5), field('soreness', 'Muscle soreness, 1–5', 5)];
  const form = h('form', { class: 'stack', onsubmit: async (e: Event) => {
    e.preventDefault(); const values: Partial<CheckIn> = {};
    for (const f of fields) values[f.name] = f.select.value ? Number(f.select.value) : null;
    if (existing) await update<CheckIn>('settings', id, values);
    else await save<CheckIn>('settings', { id, date, energy: null, soreness: null, effort: null, ...values });
    syncSoon(); modal.close(); refresh(); toast('Check-in saved.');
  } }, h('p', { class: 'note' }, `${shortDate(date)}. Optional, self-reported. Your program stays unchanged.`), fields.map((f) => f.label), h('button', { type: 'submit', class: 'btn primary' }, 'Save check-in'));
  const modal = sheet(effortOnly ? 'How hard was this visit?' : 'Your check-in', form);
}

let recoveryDate = today();
export async function renderRecovery(root: HTMLElement): Promise<void> {
  const date = h('input', { type: 'date', value: recoveryDate, max: today(), 'aria-label': 'Recovery date', onchange: () => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(date.value) && date.value <= today()) { recoveryDate = date.value; void renderRecovery(root); }
  } });
  fill(root,
    h('header', { class: 'page-head' }, h('h1', null, 'Recovery'), h('p', { class: 'muted' }, 'Sleep and how you feel, alongside your training.')),
    h('div', { class: 'recovery-date row between' }, h('label', { for: 'recovery-date' }, 'Night ending'), Object.assign(date, { id: 'recovery-date' }),
      h('button', { type: 'button', class: 'btn ghost small', onclick: () => { recoveryDate = today(); void renderRecovery(root); } }, 'Today')),
    h('div', { class: 'recovery-page' }, await recoverySection(recoveryDate, () => void renderRecovery(root))),
    h('a', { class: 'link', href: '#more' }, 'Manage Apple Health connection'));
}

export async function recoveryPreview(): Promise<HTMLElement> {
  const night = (await sleepHistory()).find((n) => n.date === today());
  return h('a', { class: 'recovery-preview', href: '#recovery', 'aria-label': 'Open Recovery' },
    h('span', null, h('strong', null, 'Recovery'), h('span', { class: 'note' }, night ? `${sleepTime(night.asleepSec)} recorded sleep last night` : 'View sleep and your daily check-in')),
    h('span', { class: 'note' }, 'View'));
}
