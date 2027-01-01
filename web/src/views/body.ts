// Body tab: morning weigh-ins with a 7-day average, progress toward the goal, optional tape measurements.

import { fill, h, icon, sheet, toast } from '../ui.ts';
import { measurements, save, update, type AppMeasurement } from '../store.ts';
import { addDays, daysBetween, shortDate, today } from '../dates.ts';
import { syncSoon } from '../sync-client.ts';
import { get, getAll } from '../db.ts';
import type { SyncedRecord } from '../../../src/sync/merge.ts';
import { cardioProgress } from './cardio.ts';
import { strengthSection } from './strength.ts';
import { openMeasurementGuide } from './measurement-guide.ts';
import { TAPE_FIELDS, tapeReadings, tapeReview } from '../../../src/measurements.ts';
import { tapeHistory } from './tape-history.ts';

let goalLb = 205;
let activeTab: 'strength' | 'body' | 'cardio' = 'strength';

export async function renderBody(root: HTMLElement): Promise<void> {
  const settings = await get<SyncedRecord>('settings', 'body-goal');
  goalLb = typeof settings?.['pounds'] === 'number' ? settings['pounds'] : 205;
  const all = await measurements();
  const weights = all.filter((m) => m.bodyWeight != null).map((m) => ({ date: m.date, lb: m.bodyWeight! }));
  const avg = (from: string, to: string): number | null => {
    const xs = weights.filter((w) => w.date >= from && w.date <= to).map((w) => w.lb);
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };
  const t = today();
  const now7 = avg(addDays(t, -6), t);
  const prev7 = avg(addDays(t, -34), addDays(t, -28));
  const ratePerWeek = now7 != null && prev7 != null ? (now7 - prev7) / 4 : null;
  const delta = now7 == null ? null : goalLb - now7;
  const weeksToGoal = ratePerWeek != null && delta != null && delta * ratePerWeek > 0 ? Math.abs(delta / ratePerWeek) : null;

  const input = h('input', { type: 'text', inputmode: 'decimal', placeholder: 'lb', class: 'num-input wide', 'aria-label': 'Bodyweight in pounds' });
  const date = h('input', { type: 'date', value: t, max: t, 'aria-label': 'Date' });
  const form = h('form', { class: 'weigh stack', onsubmit: async (e: Event) => {
    e.preventDefault();
    const v = Number(input.value.replace(',', '.'));
    if (!Number.isFinite(v) || v < 70 || v > 600) return toast('Enter your weight in pounds, for example 210.5.');
    const d = date.value || t;
    await save<AppMeasurement>('measurements', { id: `bw-${d}`, date: d, bodyWeight: v, waist: null, chest: null, shoulders: null, leftArm: null, rightArm: null, leftCalf: null, rightCalf: null, source: 'app' });
    syncSoon();
    toast(`Saved ${v} lb for ${shortDate(d)}.`);
    void renderBody(root);
  } },
    h('label', { class: 'weigh-label' }, h('strong', null, 'Weigh-in'), h('span', { class: 'muted' }, 'Mornings, before eating')),
    h('div', { class: 'weigh-row' }, input, date, h('button', { class: 'btn primary', type: 'submit' }, icon('check'), 'Save')));

  fill(
    root,
    h('header', { class: 'page-head' }, h('h1', null, 'Progress'), h('p', { class: 'muted' }, 'Your training, over time.'), h('button', { class: 'btn small', type: 'button', onclick: async () => { activeTab = 'body'; await renderBody(root); root.querySelector<HTMLInputElement>('[aria-label="Bodyweight in pounds"]')?.focus(); } }, 'Log weigh-in')),
    h('div', { class: 'progress-tabs', role: 'group', 'aria-label': 'Progress section' }, (['strength', 'body', 'cardio'] as const).map((tab) => h('button', { class: `btn ghost${activeTab === tab ? ' selected' : ''}`, 'aria-pressed': String(activeTab === tab), onclick: () => { activeTab = tab; void renderBody(root); } }, tab === 'strength' ? 'Strength' : tab === 'body' ? 'Body' : 'Cardio'))),
    activeTab === 'strength' ? await strengthSection() : activeTab === 'cardio' ? await cardioProgress() : h('section', { class: 'body-content' },
    h('div', { class: 'row between' }, h('h2', null, 'Body measurements'), h('button', { class: 'btn small', onclick: () => editGoal(root) }, `Goal: ${goalLb} lb`)),
    h('div', { class: 'body-top' },
    form,
    h('div', { class: 'stat-row' },
      stat('7-day average', now7 != null ? `${now7.toFixed(1)} lb` : '—'),
      stat('Change per week', ratePerWeek != null ? `${ratePerWeek > 0 ? '+' : ''}${ratePerWeek.toFixed(1)} lb` : now7 == null ? 'Needs recent readings' : 'Needs comparison readings'),
      stat(`To ${goalLb} lb`, weeksToGoal != null ? `~${Math.ceil(weeksToGoal)} weeks` : now7 != null ? `${Math.abs(now7 - goalLb).toFixed(1)} lb from goal` : '—')),
    sparkline(weights.filter((w) => daysBetween(w.date, t) <= 120)),
    h('p', { class: 'note' }, 'Use a consistent time and conditions. A recent average is only as representative as the readings you log.')),
    h('p', { class: 'note' }, now7 == null ? 'No weigh-in in the last seven days. Log a current reading to calculate a recent average.' : ratePerWeek == null ? 'A rate needs readings in both the current seven-day window and the comparison window four weeks ago.' : 'The rate compares two seven-day windows four weeks apart. Sparse readings can make it noisy.'),
    await tapeForm(all, root),
    h('h2', { class: 'section-title' }, 'Recent weigh-ins'),
    h('ul', { class: 'plain-list' }, weights.slice(-14).reverse().map((w) => h('li', null, h('span', null, shortDate(w.date)), h('span', { class: 'mono' }, `${w.lb} lb`))))),
  );
}

// Numbers stand out; their units sit small beside them ("12.5" + "lb to go"). Words get the text face.
const stat = (label: string, value: string): HTMLElement => {
  const m = /^([+−-]?[\d.,]+)\s*(.*)$/.exec(value);
  return h('div', { class: 'stat' }, h('span', { class: 'muted' }, label),
    m ? h('strong', null, m[1]!, m[2] ? h('small', null, m[2]) : null) : h('strong', { class: 'is-text' }, value));
};

function sparkline(points: Array<{ date: string; lb: number }>): HTMLElement {
  if (points.length < 2) return h('p', { class: 'muted' }, 'Your weight chart appears after two weigh-ins.');
  const W = 340, H = 150, P = 25;
  const t0 = points[0]!.date;
  const span = Math.max(1, daysBetween(t0, points.at(-1)!.date));
  const lo = Math.min(goalLb, ...points.map((p) => p.lb)) - 1;
  const hi = Math.max(...points.map((p) => p.lb)) + 1;
  const X = (d: string) => P + (daysBetween(t0, d) / span) * (W - 2 * P);
  const Y = (v: number) => P + (1 - (v - lo) / (hi - lo)) * (H - 2 * P);
  const avgPts = points.map((p) => {
    const win = points.filter((q) => daysBetween(q.date, p.date) >= 0 && daysBetween(q.date, p.date) < 7);
    return { date: p.date, lb: win.reduce((a, b) => a + b.lb, 0) / win.length };
  });
  const path = avgPts.map((p, i) => `${i && daysBetween(avgPts[i - 1]!.date, p.date) <= 7 ? 'L' : 'M'}${X(p.date).toFixed(1)} ${Y(p.lb).toFixed(1)}`).join(' ');
  const dots = points.map((p) => `<circle cx="${X(p.date).toFixed(1)}" cy="${Y(p.lb).toFixed(1)}" r="2.2" class="sp-dot"/>`).join('');
  return h('figure', { class: 'spark' },
    h('div', { html: `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Bodyweight over the last four months, with 7-day average and the ${goalLb} lb goal"><line x1="${P}" x2="${W - P}" y1="${Y(goalLb)}" y2="${Y(goalLb)}" class="sp-goal"/>${dots}<path d="${path}" class="sp-line"/><text x="${P}" y="${H - 2}" class="tr-label">${shortDate(t0)}</text><text x="${W - P}" y="${H - 2}" text-anchor="end" class="tr-label">${shortDate(points.at(-1)!.date)}</text><text x="${P}" y="12" class="tr-label">${hi.toFixed(0)} lb</text><text x="${W - P}" y="12" text-anchor="end" class="tr-label">Goal ${goalLb} lb</text></svg>` }),
    h('figcaption', { class: 'muted' }, `Dots are weigh-ins, short lines connect local averages only when readings are within seven days. Gaps are left open. The dashed line is your ${goalLb} lb goal.`));
}

async function tapeForm(all: AppMeasurement[], root: HTMLElement): Promise<HTMLElement> {
  const fields = TAPE_FIELDS;
  const settings = await getAll<SyncedRecord>('settings'), readings = tapeReadings(all, settings);
  const last = [...all].reverse().find((m) => fields.some(([k]) => m[k] != null));
  const inputs = fields.map(([k, label]) => {
    const previous = readings.find((m) => m.field === k && m.inches != null && m.method !== 'unknown');
    return { key: k, label, input: h('input', { type: 'text', inputmode: 'decimal', placeholder: previous?.inches != null ? String(Math.round(previous.inches * 10) / 10) : 'in', 'aria-label': `${label} in inches`, ...(k === 'hips' ? { 'aria-describedby': 'hips-placement' } : {}), class: 'num-input' }) };
  });
  const history = await tapeHistory(all, () => void renderBody(root), () => inputs.some(({ input }) => !!input.value.trim()));
  return h('details', { class: 'card tape' },
    h('summary', null, 'Tape measurements (optional)', last ? h('span', { class: 'muted' }, `last ${shortDate(last.date)}`) : null),
    h('form', { onsubmit: async (e: Event) => {
      e.preventDefault();
      const d = today(), id = `tape-${d}`;
      const changes: Partial<AppMeasurement> = {};
      for (const { key, label, input } of inputs) {
        const text = input.value.trim();
        if (!text) continue;
        const value = Number(text.replace(',', '.'));
        if (!Number.isFinite(value) || value <= 0) return toast(`${label}: enter a positive measurement in inches.`);
        changes[key] = value;
      }
      if (!Object.keys(changes).length) return toast('Enter at least one measurement.');
      const existing = await get<AppMeasurement>('measurements', id);
      if (existing?.deleted) return toast('Today’s measurement record was deleted. It has not been changed.');
      if (existing && tapeReview(existing, await getAll<SyncedRecord>('settings')).unit !== 'in') return toast('Today’s record has a different or unconfirmed unit. Review its unit before adding inch measurements.');
      if (existing) await update<AppMeasurement>('measurements', id, changes);
      else await save<AppMeasurement>('measurements', { id, date: d, bodyWeight: null, waist: null, chest: null, shoulders: null, hips: null, leftArm: null, rightArm: null, leftCalf: null, rightCalf: null, source: 'app', ...changes });
      syncSoon();
      toast('Measurements saved.');
      void renderBody(root);
    } },
      h('button', { type: 'button', class: 'btn ghost', 'aria-haspopup': 'dialog', onclick: () => openMeasurementGuide('hips') }, icon('body'), 'Measurement guide'),
      h('p', { class: 'note' }, 'Enter only what you measured today. Gray numbers are previous readings, not new entries. Blank fields keep readings already saved today.'),
      h('div', { class: 'tape-grid' }, inputs.map(({ key, label, input }) => h('label', null, h('span', null, label), input, key === 'hips' ? h('span', { class: 'note', id: 'hips-placement' }, 'Fullest part of buttocks, feet together. Keep the tape level.') : null))),
      h('p', { class: 'note' }, 'All new entries are in inches. Relaxed and flexed arms are separate measurements. Gray values only use matching units and positions.'),
      h('button', { class: 'btn', type: 'submit' }, 'Save measurements')), history);
}

function editGoal(root: HTMLElement): void {
  const input = h('input', { type: 'number', min: 70, max: 600, step: 0.1, value: goalLb, class: 'num-input', 'aria-label': 'Goal in pounds' });
  const form = h('form', { class: 'stack', onsubmit: async (e: Event) => {
    e.preventDefault(); const pounds = Number(input.value);
    if (!Number.isFinite(pounds) || pounds < 70 || pounds > 600) return toast('Enter a goal between 70 and 600 pounds.');
    await save<SyncedRecord>('settings', { id: 'body-goal', pounds }); syncSoon(); modal.close(); void renderBody(root);
  } }, h('label', null, 'Goal in pounds', input), h('button', { type: 'submit', class: 'btn primary' }, 'Save goal'));
  const modal = sheet('Bodyweight goal', form);
}
