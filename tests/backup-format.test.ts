import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBackup, backupCounts } from '../src/backup-format.ts';
const tables = () => ({ sessions: [], sets: [], cardio: [], pushups: [], measurements: [], settings: [] });
const backup = (extra = {}) => JSON.stringify({ app: 'Strength Ledger', format: 1, exportedAt: '2026-01-01T00:00:00Z', tables: tables(), ...extra });
test('native backup format is distinct from earlier-app JSON and unsupported formats fail before writes', () => {
  assert.equal(backupCounts(parseBackup(backup())).length, 6);
  assert.throws(() => parseBackup('{"sessions":[]}'));
  assert.throws(() => parseBackup(backup({ format: 2 })));
  assert.throws(() => parseBackup(backup({ tables: {} })));
});
test('backup validation rejects duplicate or malformed records and preserves deletion markers', () => {
  const t = tables() as Record<string, unknown[]>;
  t.sessions = [{ id: 's', _v: { '*': 'clock' }, deleted: true }];
  assert.equal(parseBackup(backup({ tables: t })).tables.sessions[0]!.deleted, true);
  t.sessions.push({ id: 's', _v: {} });
  assert.throws(() => parseBackup(backup({ tables: t })));
  t.sessions = []; t.sets = [{ id: 'x', _v: {}, weight: 'bad' }];
  assert.throws(() => parseBackup(backup({ tables: t })));
});
