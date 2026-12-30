import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker, { type Env } from '../worker/src/index.ts';
import { makeD1, makeKV } from './d1-shim.ts';
import { newSyncKey, type SyncResponse } from '../src/sync/protocol.ts';
import { parseWatchBatch, WATCH_PREFIX, watchWorkoutsBetween, type WatchWorkout } from '../src/watch.ts';

const workout: WatchWorkout = { id: '00000000-0000-4000-8000-000000000001', activity: 'Stair climber', category: 'cardio', startTime: '2026-11-02T15:00:00.000Z', endTime: '2026-11-02T15:25:00.000Z', localDate: '2026-11-02', timeZone: 'America/New_York', durationSec: 1500, sourceName: 'Test Watch', sourceBundleId: 'example.watch', distanceM: null, activeEnergyKcal: null, avgHeartRate: 135, maxHeartRate: 155 };
const batch = (upserts: unknown[] = [workout], deletedIds: string[] = []) => ({ version: 1, upserts, deletedIds });
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
async function server() {
  const env: Env = { DB: makeD1(), BACKUPS: makeKV() };
  const key = newSyncKey();
  await env.DB.prepare("INSERT INTO meta (key, value) VALUES ('sync_key_sha256', ?)").bind(sha(key.replace(/-/g, ''))).run();
  const call = (path: string, method = 'POST', body?: unknown, token?: string) => worker.fetch(new Request('https://app.example' + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), env);
  const pair = async () => {
    const response = await call('/api/watch/connection', 'POST', undefined, key);
    assert.equal(response.status, 200);
    const code = (await response.json() as { code: string }).code;
    const paired = await call('/api/watch/pair', 'POST', { code });
    assert.equal(paired.status, 200);
    return { code, token: (await paired.json() as { token: string }).token };
  };
  const records = async () => (await (await call('/api/sync', 'POST', {}, key)).json() as SyncResponse).records;
  return { env, call, pair, records, key };
}

test('Watch summary validation keeps only the allowed fields and preserves missing quantities', () => {
  const result = parseWatchBatch(batch([{ ...workout, avgHeartRate: null, maxHeartRate: null, route: ['private'], medicalRecord: 'not allowed' }]));
  assert.equal(result.upserts[0]!.avgHeartRate, null);
  assert.equal('route' in result.upserts[0]!, false);
  assert.equal('medicalRecord' in result.upserts[0]!, false);
  assert.equal(parseWatchBatch(batch([{ ...workout, id: workout.id.toUpperCase() }])).upserts[0]!.id, workout.id);
  for (const changes of [{ durationSec: -1 }, { durationSec: 2000 }, { avgHeartRate: 170 }, { category: 'strength' }, { localDate: '2026-11-03' }, { timeZone: 'not/a-zone' }, { endTime: 'invalid' }, { id: 'broken' }]) assert.throws(() => parseWatchBatch(batch([{ ...workout, ...changes }])));
  assert.throws(() => parseWatchBatch(batch([workout], [workout.id])));
  assert.throws(() => parseWatchBatch(batch(Array(26).fill(workout))));
});

test('connection codes are owner-created, expire, and can be claimed only once', async () => {
  const { call, pair, env, key } = await server();
  assert.equal((await call('/api/watch/connection', 'POST')).status, 401);
  assert.equal((await call('/api/watch/pair', 'POST', { code: 'wrong' })).status, 401);
  const { code } = await pair();
  assert.equal((await call('/api/watch/pair', 'POST', { code })).status, 401);
  assert.equal((await call('/api/watch/pair', 'POST', null)).status, 401);
  const next = await call('/api/watch/connection', 'POST', undefined, key);
  const expiredCode = (await next.json() as { code: string }).code;
  const raw = await env.DB.prepare("SELECT value FROM meta WHERE key = 'watch_credential'").first<{ value: string }>();
  const value = JSON.parse(raw!.value); value.expiresAt = Date.now() - 1;
  await env.DB.prepare("UPDATE meta SET value = ? WHERE key = 'watch_credential'").bind(JSON.stringify(value)).run();
  assert.equal((await call('/api/watch/pair', 'POST', { code: expiredCode })).status, 401);
});

test('simultaneous claims cannot turn a one-time connection code into two credentials', async () => {
  const { call, key } = await server();
  const response = await call('/api/watch/connection', 'POST', undefined, key);
  const { code } = await response.json() as { code: string };
  const results = await Promise.all([call('/api/watch/pair', 'POST', { code }), call('/api/watch/pair', 'POST', { code })]);
  assert.equal(results.filter((r) => r.status === 200).length, 1);
});

test('the companion credential can upload summaries but cannot read or change other app data', async () => {
  const { call, pair, records, key } = await server();
  const { token } = await pair();
  assert.equal((await call('/api/sync', 'POST', {}, token)).status, 401);
  assert.equal((await call('/api/backups', 'GET', undefined, token)).status, 401);
  assert.equal((await call('/api/watch/connection', 'DELETE', undefined, token)).status, 401);
  assert.equal((await call('/api/watch/workouts', 'POST', batch(), key)).status, 401);
  const response = await call('/api/watch/workouts', 'POST', batch(), token);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, received: 1 });
  const rows = await records();
  assert.equal(rows.filter((r) => r.t !== 'settings').length, 0);
  assert.equal(rows.filter((r) => r.r.id === WATCH_PREFIX + workout.id).length, 1);
});

test('retries are idempotent and deletions cannot be revived by stale uploads', async () => {
  const { call, pair, records } = await server();
  const { token } = await pair();
  await call('/api/watch/workouts', 'POST', batch(), token);
  const original = (await records()).find((r) => r.r.id === WATCH_PREFIX + workout.id)!;
  await call('/api/watch/workouts', 'POST', batch(), token);
  const repeated = (await records()).find((r) => r.r.id === original.r.id)!;
  assert.equal(original.s, repeated.s, 'unchanged workouts are not written again');
  await call('/api/watch/workouts', 'POST', batch([{ ...workout, avgHeartRate: 136 }]), token);
  assert.equal(((await records()).find((r) => r.r.id === original.r.id)!.r['workout'] as WatchWorkout).avgHeartRate, 136);
  await call('/api/watch/workouts', 'POST', batch([], [workout.id]), token);
  await call('/api/watch/workouts', 'POST', batch(), token);
  const rows = (await records()).map((r) => r.r);
  assert.equal(rows.find((r) => r.id === original.r.id)!.deleted, true);
  assert.equal(watchWorkoutsBetween(rows, '2026-11-01', '2026-11-30').length, 0);
});

test('invalid batches write nothing, and replacing or revoking a connection stops old credentials', async () => {
  const { call, pair, records, key } = await server();
  const first = await pair();
  assert.equal((await call('/api/watch/workouts', 'POST', batch([workout, { ...workout, id: 'invalid' }]), first.token)).status, 400);
  assert.equal((await records()).filter((r) => r.r.id.startsWith(WATCH_PREFIX)).length, 0);
  const second = await pair();
  assert.equal((await call('/api/watch/workouts', 'POST', batch(), first.token)).status, 401);
  assert.equal((await call('/api/watch/workouts', 'POST', batch(), second.token)).status, 200);
  assert.equal((await call('/api/watch/connection', 'DELETE', undefined, key)).status, 200);
  assert.equal((await call('/api/watch/workouts', 'POST', batch(), second.token)).status, 401);
  assert.equal((await records()).filter((r) => r.r.id.startsWith(WATCH_PREFIX)).length, 1, 'disconnect preserves history');
});

test('workout dates remain in the recorded time zone, across midnight and daylight saving', () => {
  const late = { ...workout, startTime: '2026-11-03T02:00:00.000Z', endTime: '2026-11-03T02:25:00.000Z' };
  assert.equal(parseWatchBatch(batch([late])).upserts[0]!.localDate, '2026-11-02');
  const summer = { ...workout, startTime: '2026-07-02T03:00:00.000Z', endTime: '2026-07-02T03:25:00.000Z', localDate: '2026-07-01' };
  assert.equal(parseWatchBatch(batch([summer])).upserts[0]!.localDate, '2026-07-01');
});


test('sleep uploads share scoped auth, preserve deletion and never revive an old interval', async () => {
  const { call, pair, records } = await server();
  const sleep = { id: workout.id, stage: 'core', startTime: '2026-11-02T04:00:00Z', endTime: '2026-11-02T11:00:00Z', timeZone: 'America/New_York', sourceName: 'Test Watch', sourceBundleId: 'example.watch', isWatch: true };
  const data = { version: 1, upserts: [sleep], deletedIds: [] };
  assert.equal((await call('/api/watch/sleep', 'POST', data)).status, 401);
  const { token } = await pair();
  assert.equal((await call('/api/watch/sleep', 'POST', data, token)).status, 200);
  assert.equal((await call('/api/watch/sleep', 'POST', data, token)).status, 200);
  let rows = (await records()).filter((r) => r.r.id === 'watch-sleep:' + sleep.id); assert.equal(rows.length, 1);
  assert.equal((await call('/api/watch/sleep', 'POST', { version: 1, upserts: [], deletedIds: [sleep.id] }, token)).status, 200);
  await call('/api/watch/sleep', 'POST', data, token);
  rows = (await records()).filter((r) => r.r.id === 'watch-sleep:' + sleep.id); assert.equal(rows[0]!.r.deleted, true);
  assert.equal((await call('/api/sync', 'POST', {}, token)).status, 401);
});
