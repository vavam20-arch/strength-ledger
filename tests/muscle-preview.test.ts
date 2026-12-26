import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plannedMuscles } from '../src/muscle-preview.ts';

const nameOf = (id: string) => id;
const slot = (key: string, exerciseId: string, sets: number) => ({ key, exerciseId, sets });

test('the Pull A breakdown separates direct work from supporting work', () => {
  const plan = plannedMuscles([
    slot('pull', 'Lat Pulldown', 3),
    slot('assisted', 'Assisted Pull Up', 3),
    slot('row', 'Cable Row', 2),
    slot('fly', 'Machine Rear Delt Fly', 3),
    slot('curl', 'Hammer Curl', 2),
  ], [], nameOf);
  assert.equal(plan.sets, 13);
  assert.deepEqual(plan.muscles.map((m) => [m.muscle, m.directSets, m.credits]), [
    ['Back', 8, 8], ['Rear delts', 3, 4], ['Biceps', 2, 6],
  ]);
  assert.deepEqual(plan.muscles[1]?.lifts, [
    { name: 'Cable Row', sets: 2, direct: false },
    { name: 'Machine Rear Delt Fly', sets: 3, direct: true },
  ]);
});

test('the current exercise gets the remaining slot credit, not the exercise already logged', () => {
  const plan = plannedMuscles([slot('fly', 'Cable Face Pull', 3)], [
    { slotKey: 'fly', kind: 'work', completed: true },
    { slotKey: 'fly', kind: 'work', completed: false },
    { slotKey: 'fly', kind: 'warmup', completed: true },
    { slotKey: 'fly', kind: 'extra', completed: true },
    { slotKey: null, kind: 'work', completed: true },
  ], nameOf);
  assert.equal(plan.sets, 2);
  assert.deepEqual(plan.muscles.map((m) => [m.muscle, m.directSets, m.credits]), [['Rear delts', 2, 2], ['Traps', 0, 1]]);
  assert.deepEqual(plan.muscles[1]?.lifts, [{ name: 'Cable Face Pull', sets: 2, direct: false }]);
});

test('finished slots are dropped, repeated lifts combine, and unmapped work is explicit', () => {
  const plan = plannedMuscles([
    slot('done', 'Leg Press', 1),
    slot('a', 'Cable Curl', 2),
    slot('b', 'Cable Curl', 1),
    slot('added', 'Unmapped lift', 3),
  ], [{ slotKey: 'done', kind: 'work', completed: true }], nameOf);
  assert.equal(plan.sets, 6);
  assert.deepEqual(plan.muscles, [{
    muscle: 'Biceps', directSets: 3, credits: 3, lifts: [{ name: 'Cable Curl', sets: 3, direct: true }],
  }]);
  assert.deepEqual(plan.unmapped, [{ name: 'Unmapped lift', sets: 3 }]);
});
