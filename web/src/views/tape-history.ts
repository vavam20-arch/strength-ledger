import { getAll } from '../db.ts';
import { save, type AppMeasurement } from '../store.ts';
import { h, sheet, toast, fmtNum } from '../ui.ts';
import { syncSoon } from '../sync-client.ts';
import { shortDate } from '../dates.ts';
import { CUN_TO_INCHES, tapeReadings, tapeReview, tapeComparisons, type ArmMethod, type TapeReview, type TapeUnit } from '../../../src/measurements.ts';
import type { SyncedRecord } from '../../../src/sync/merge.ts';

const fullDate = (date: string) => `${shortDate(date)}, ${date.slice(0, 4)}`;
const unitLabel = (unit: TapeUnit) => unit === 'cun' ? 'Chinese cun (市寸)' : unit === 'in' ? 'inches' : 'unit not confirmed';
export async function tapeHistory(records: AppMeasurement[], refresh: () => void, hasDraft: () => boolean): Promise<HTMLElement> {
  const settings = await getAll<SyncedRecord>('settings'), readings = tapeReadings(records, settings), comparisons = tapeComparisons(readings);
  const value = (r: typeof readings[number]) => h('span', null, `${fmtNum(r.inches!)} in`, h('small', { class: 'tape-date' }, fullDate(r.date)));
  const table = h('div', { class: 'tape-table-wrap' }, h('table', { class: 'tape-comparison-table' },
    h('caption', { class: 'note' }, 'Only the same measurement and arm position are compared. Values are shown in inches.'),
    h('thead', null, h('tr', null, ['Measurement', 'Latest', 'Previous', 'Change'].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', null, comparisons.map((c) => h('tr', { 'data-field': c.field },
      h('th', { scope: 'row' }, c.label, c.tentative ? h('small', { class: 'tape-date' }, 'Unit assumption') : null), h('td', null, value(c.latest)),
      h('td', null, c.previous ? value(c.previous) : 'No match'), h('td', null, c.change != null ? `${c.change > 0 ? '+' : ''}${fmtNum(c.change)} in` : '—'))))));
  const history = h('div', { class: 'stack tape-records' }, h('h3', null, 'Saved tape records'),
    records.filter((r) => readings.some((v) => v.recordId === r.id)).sort((a, b) => b.date.localeCompare(a.date)).map((record) => {
      const review = tapeReview(record, settings), own = readings.filter((r) => r.recordId === record.id);
      return h('section', { class: 'tape-record', 'data-record-date': record.date },
        h('div', { class: 'row between' }, h('h3', null, fullDate(record.date)), h('button', { type: 'button', class: 'btn ghost small', 'aria-label': `Review measurement units and arm position for ${record.date}`, onclick: () => {
          if (hasDraft()) return toast('Save your current readings before reviewing older measurements.');
          reviewSheet(record, settings, refresh);
        } }, 'Review units and position')),
        h('p', { class: 'note' }, `${unitLabel(review.unit)}${review.unitAssumed ? ', assumed' : ''}. Legacy arm position: ${review.armMethod === 'unknown' ? 'not confirmed' : review.armMethod}.`),
        h('p', { class: 'note' }, own.map((r) => `${r.label}: ${r.rawValue}${r.unit === 'cun' ? ` cun, ${fmtNum(r.inches!)} in converted` : r.unit === 'in' ? ' in' : ', unit unknown'}`).join('; ')));
    }));
  return h('details', { class: 'tape-history' }, h('summary', null, 'History and comparisons'),
    h('div', { class: 'stack' }, comparisons.length ? table : h('p', { class: 'note' }, 'Comparable readings appear after their units and arm position are known. Review older records below.'),
      h('p', { class: 'note' }, `Chinese cun conversions use × ${CUN_TO_INCHES}. Assumed units make a comparison tentative. Different tape placement or workout conditions may still affect results.`), history));
}
function reviewSheet(record: AppMeasurement, settings: SyncedRecord[], refresh: () => void): void {
  const existing = tapeReview(record, settings);
  const unit = h('select', { class: 'text-input', 'aria-label': 'Original tape unit' }, h('option', { value: 'unknown' }, 'Not confirmed'), h('option', { value: 'in' }, 'Inches'), h('option', { value: 'cun' }, 'Chinese cun (市寸)')); unit.value = existing.unit;
  const method = h('select', { class: 'text-input', 'aria-label': 'Original arm position' }, h('option', { value: 'unknown' }, 'Not confirmed'), h('option', { value: 'relaxed' }, 'Relaxed'), h('option', { value: 'flexed' }, 'Flexed')); method.value = existing.armMethod;
  const assumed = h('input', { type: 'checkbox', checked: existing.unitAssumed, 'aria-label': 'Unit is an assumption' });
  const readings = tapeReadings([record], settings);
  const form = h('form', { class: 'stack', onsubmit: async (e: Event) => {
    e.preventDefault();
    await save<TapeReview>('settings', { id: `tape-review:${record.id}`, kind: 'tape-review', measurementId: record.id, unit: unit.value as TapeUnit, armMethod: method.value as ArmMethod, unitAssumed: unit.value !== 'unknown' && assumed.checked });
    syncSoon(); modal.close(); refresh(); toast('Measurement review saved. Original readings kept.');
  } }, h('p', null, fullDate(record.date)),
    h('p', { class: 'note' }, 'Original readings stay unchanged. This review tells the app how to interpret and compare them. It never converts bodyweight.'),
    h('p', { class: 'note' }, readings.map((r) => `${r.label}: ${r.rawValue}`).join('; ')),
    h('label', { class: 'stack' }, 'Unit used on the original tape', unit),
    h('label', { class: 'row tape-assumption' }, assumed, 'Unit is an assumption, not verified'),
    h('label', { class: 'stack' }, 'Position used for the original left/right arm readings', method),
    h('p', { class: 'note' }, 'Separate flexed-arm fields always mean flexed. Unconfirmed arm positions are excluded from comparisons.'),
    h('button', { class: 'btn primary', type: 'submit' }, 'Save measurement review'));
  const modal = sheet('Review measurement record', form);
}
