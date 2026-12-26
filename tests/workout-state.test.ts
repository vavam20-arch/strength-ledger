import { test } from 'node:test';
import assert from 'node:assert/strict';
import { equipmentLocked, slotSets, nextUnfinished, draftKey } from '../web/src/workout-state.ts';
import type { AppSet } from '../web/src/store.ts';
const slot = { key: 'row', exerciseId: 'cable-row', sets: 3, role: 'secondary' as const, repMin: 8, repMax: 12 };
const set = (changes = {}): AppSet => ({ id: 'one', _v: {}, sessionId: 'session', exerciseId: 'cable-row', slotKey: 'row', kind: 'work', weight: 100, reps: 10, completed: true, performedDate: '2026-01-01', enteredAt: null, order: 1, rir: null, note: null, source: 'app', ...changes });
test('equipment can be selected before logging, then locks across the workout, including undone records', () => {
  assert.equal(equipmentLocked([]), false);
  assert.equal(equipmentLocked([set()]), true);
  assert.equal(equipmentLocked([set({ completed: false })]), true);
  assert.equal(equipmentLocked([set({ slotKey: 'other-lift' })]), true);
  assert.equal(equipmentLocked([set({ deleted: true })]), false);
});
test('a legacy slot containing multiple equipment IDs never labels one machine’s sets as another', () => {
  const rows = [set(), set({ id: 'two', exerciseId: 'machine-row' })];
  assert.deepEqual(slotSets(rows, slot).map((s) => s.id), ['one']);
});
test('Continue finds the next incomplete exercise without counting extras or undone sets', () => {
  const next = { ...slot, key: 'next', exerciseId: 'pulldown' };
  assert.equal(nextUnfinished([slot, next], [set(), set({ id: 'two' }), set({ id: 'three', kind: 'extra' })]), 'row');
  assert.equal(nextUnfinished([slot, next], [set(), set({ id: 'two' }), set({ id: 'three' })]), 'next');
});
test('draft identities distinguish session, slot, equipment and set index', () => {
  assert.notEqual(draftKey('s', 'row', 'a', 'work', 0), draftKey('s', 'row', 'b', 'work', 0));
  assert.notEqual(draftKey('s', 'row', 'a', 'work', 0), draftKey('s', 'row', 'a', 'extra', 0));
});
