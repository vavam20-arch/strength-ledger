import test from 'node:test';
import assert from 'node:assert/strict';
import { tapeReadings, tapeComparisons, type TapeReview } from '../src/measurements.ts';
import type { Measurement } from '../src/model.ts';
const record = (id: string, date: string, values: Partial<Measurement> = {}): Measurement => ({ id, date, bodyWeight: null, waist: null, chest: null, shoulders: null, leftArm: null, rightArm: null, leftCalf: null, rightCalf: null, source: 'app', ...values });
const review = (id: string, unit: TapeReview['unit'], armMethod: TapeReview['armMethod'], unitAssumed = false): TapeReview => ({ id: `tape-review:${id}`, kind: 'tape-review', measurementId: id, unit, armMethod, unitAssumed, _v: {} });
test('legacy readings with unknown units or arm position are not silently compared', () => {
  const records = [record('legacy', '2025-01-01', { source: 'earlier-app', leftArm: 10.4, waist: 28.1 }), record('current', '2025-02-01', { leftArmRelaxed: 12.5 })];
  const rows = tapeReadings(records, []);
  assert.equal(rows.find((r) => r.recordId === 'legacy')!.inches, null);
  const comparisons = tapeComparisons(rows);
  assert.equal(comparisons.length, 1); assert.equal(comparisons[0]!.previous, undefined);
});
test('reviewed cun conversions match flexed with flexed and preserve raw records and bodyweight', () => {
  const old = record('old', '2025-01-01', { source: 'earlier-app', leftArm: 10.4, waist: 28.1, bodyWeight: 180 });
  const before = JSON.stringify(old);
  const records = [old, record('relaxed', '2025-01-15', { leftArmRelaxed: 12.1 }), record('new', '2025-02-01', { leftArmFlexed: 14.8, leftArmRelaxed: 12.5 })];
  const rows = tapeReadings(records, [review('old', 'cun', 'flexed', true)]);
  const flexed = tapeComparisons(rows).find((r) => r.field === 'leftArmFlexed')!;
  assert.equal(flexed.previous!.inches, 10.4 * 1.312); assert.equal(flexed.previous!.method, 'flexed'); assert.equal(flexed.tentative, true);
  const relaxed = tapeComparisons(rows).find((r) => r.field === 'leftArmRelaxed')!;
  assert.equal(relaxed.previous!.inches, 12.1); assert.equal(relaxed.previous!.recordId, 'relaxed');
  assert.equal(JSON.stringify(old), before); assert.equal(old.bodyWeight, 180);
});
test('explicit arm positions override duplicate legacy values and deleted reviews do not revive', () => {
  const old = record('old', '2025-01-01', { leftArm: 10.4, leftArmFlexed: 14.8 });
  const annotations = [review('old', 'in', 'flexed')];
  const readings = tapeReadings([old], annotations);
  assert.equal(readings.length, 1); assert.equal(readings[0]!.inches, 14.8);
  assert.equal(tapeReadings([{ ...old, deleted: true }], annotations).length, 0);
  const removed = { ...review('old', 'cun', 'flexed'), deleted: true };
  const rows = tapeReadings([record('old', '2025-01-01', { source: 'earlier-app', leftArm: 10.4 })], [removed]);
  assert.equal(rows[0]!.inches, null); assert.equal(rows[0]!.method, 'unknown');
});
