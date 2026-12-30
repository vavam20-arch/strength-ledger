import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSleepBatch, sleepDate, sleepNights, sleepIntervals, type SleepInterval } from '../src/sleep.ts';
import { activeTrainingLinks, cardioActivities, cardioActivityMinutes, liftingMinutes, type TrainingLink } from '../src/recap.ts';
import type { CardioEntry } from '../src/model.ts';
import type { WatchWorkout } from '../src/watch.ts';

const interval = (id: number, stage: SleepInterval['stage'], startTime: string, endTime: string, extra: Partial<SleepInterval> = {}): SleepInterval => ({ id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`, stage, startTime, endTime, timeZone: 'America/New_York', sourceName: 'Test Watch', sourceBundleId: 'test.watch', isWatch: true, ...extra });
const core = interval(1, 'core', '2026-11-19T03:00:00Z', '2026-11-19T11:00:00Z');
test('sleep wire format validates complete batches and strips unrequested fields', () => {
  const result = parseSleepBatch({ version: 1, upserts: [{ ...core, medical: 'discard', sensor: [1] }], deletedIds: [] });
  assert.equal(result.upserts[0]!.stage, 'core'); assert.ok(!('medical' in result.upserts[0]!));
  for (const bad of [{ ...core, endTime: core.startTime }, { ...core, stage: 'diagnosis' }, { ...core, timeZone: 'No/Zone' }, { ...core, isWatch: 'yes' }]) assert.throws(() => parseSleepBatch({ version: 1, upserts: [bad], deletedIds: [] }));
  assert.throws(() => parseSleepBatch({ version: 1, upserts: [core, core], deletedIds: [] }));
  assert.throws(() => parseSleepBatch({ version: 1, upserts: Array(26).fill(core), deletedIds: [] }));
});
test('in-bed and duplicate sources never inflate recorded sleep', () => {
  const phone = interval(2, 'inBed', core.startTime, core.endTime, { sourceBundleId: 'test.phone', isWatch: false });
  assert.equal(sleepNights([phone]).length, 0);
  const duplicate = interval(3, 'asleep', '2026-11-19T02:00:00Z', core.endTime, { sourceBundleId: 'test.other', isWatch: false });
  const nights = sleepNights([core, { ...core, id: 'another-duplicate' }, phone, duplicate]);
  assert.equal(nights[0]!.asleepSec, 8 * 3600); assert.equal(nights[0]!.sourceBundleId, 'test.watch'); assert.equal(nights[0]!.sourceCount, 2);
});
test('explicit wake excludes generic asleep overlap, stage totals cannot exceed sleep', () => {
  const generic = { ...core, stage: 'asleep' as const };
  const awake = interval(4, 'awake', '2026-11-19T05:00:00Z', '2026-11-19T05:30:00Z');
  const staged = interval(5, 'deep', '2026-11-19T06:00:00Z', '2026-11-19T07:00:00Z');
  const night = sleepNights([generic, awake, staged])[0]!;
  assert.equal(night.asleepSec, 7.5 * 3600); assert.equal(night.stages.deep, 3600);
  assert.equal(Object.values(night.stages).reduce((a, b) => a + b, 0), night.asleepSec);
});
test('sleep follows the recorded time zone and actual elapsed time over DST', () => {
  assert.equal(sleepDate('2026-11-19T03:00:00Z', 'America/New_York'), '2026-11-19'); // 10 PM belongs to next noon window
  assert.equal(sleepDate('2026-11-19T11:00:00Z', 'America/New_York'), '2026-11-19');
  const fall = interval(6, 'asleep', '2026-11-01T04:00:00Z', '2026-11-01T12:00:00Z');
  assert.equal(sleepNights([fall])[0]!.asleepSec, 8 * 3600);
  assert.equal(sleepIntervals([{ id: 'watch-sleep:' + core.id, kind: 'watch-sleep', sleep: core, deleted: true, _v: {} }]).length, 0);
});
const manual = { id: 'manual', date: '2026-11-19', activity: 'Incline treadmill walk', durationMin: 25 } as CardioEntry;
const watch = { id: 'watch', activity: 'Indoor walk', category: 'cardio', localDate: manual.date, durationSec: 1800, startTime: '2026-11-19T15:00:00Z', endTime: '2026-11-19T15:30:00Z' } as WatchWorkout;
const link = { id: 'training-link:watch', _v: {}, kind: 'training-link', watchId: 'watch', targetKind: 'cardio', targetId: manual.id, targetDate: manual.date, durationSource: 'watch', active: true } as TrainingLink;
test('unreviewed manual/Watch matches are visible without doubling combined totals', () => {
  const activities = cardioActivities([manual], [watch], []);
  assert.equal(activities.length, 2); assert.equal(activities.filter((a) => a.pending).length, 1); assert.equal(cardioActivityMinutes(activities), 25);
  assert.equal(cardioActivityMinutes(cardioActivities([manual], [watch], [link])), 30);
  assert.equal(cardioActivityMinutes(cardioActivities([manual], [watch], [{ ...link, durationSource: 'manual' }])), 25);
  assert.equal(cardioActivityMinutes(cardioActivities([], [watch], [])), 30);
});
test('conflicting and stale links cannot attach a record twice or across dates', () => {
  const other = { ...link, id: 'other-link', watchId: 'watch2' };
  const links = activeTrainingLinks([link, other]); assert.equal(links.length, 1);
  assert.equal(cardioActivities([manual], [{ ...watch, localDate: '2026-11-18' }], [link])[0]!.linked, false);
  assert.equal(activeTrainingLinks([{ ...link, active: false }]).length, 0);
});
test('overlapping Watch strength recordings contribute time once', () => {
  const a = { ...watch, category: 'strength' as const }, b = { ...a, id: 'second' };
  assert.equal(liftingMinutes([a, b]), 30);
  assert.equal(cardioActivityMinutes(cardioActivities([], [watch, { ...watch, id: 'dup' }], [])), 30);
});


test('sleep intervals crossing local noon split once, without losing or doubling elapsed time', () => {
  const long = interval(10, 'asleep', '2026-11-18T15:00:00Z', '2026-11-18T20:00:00Z');
  const rows = sleepNights([long]);
  assert.equal(rows.length, 2); assert.equal(rows[0]!.date, '2026-11-18'); assert.equal(rows[0]!.asleepSec, 7200);
  assert.equal(rows[1]!.date, '2026-11-19'); assert.equal(rows[1]!.asleepSec, 10800);
  assert.equal(sleepDate('2026-11-18T17:00:00Z', 'America/New_York'), '2026-11-18');
});


test('explicitly separate recordings remain distinct and count after owner review', () => {
  const decision = { ...link, targetId: '', active: false, separate: true };
  const links = activeTrainingLinks([decision]);
  const activities = cardioActivities([manual], [watch], links);
  assert.equal(activities.filter((a) => a.pending).length, 0);
  assert.equal(cardioActivityMinutes(activities), 55);
});
