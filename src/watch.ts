// Versioned, summary-only contract shared by the companion, server and web views.
// Health records, routes and raw heart-rate samples never enter this contract.
import type { SyncedRecord } from './sync/merge.ts';

export const WATCH_PREFIX = 'watch-workout:';
export const WATCH_STATUS_ID = 'watch-connection';
export const WATCH_ACTIVITIES = ['Indoor walk', 'Walk', 'Run', 'Stair climber', 'Stairs', 'Bike', 'Elliptical', 'Rowing', 'Strength training', 'Other workout'] as const;
export interface WatchWorkout {
  id: string;
  activity: (typeof WATCH_ACTIVITIES)[number];
  category: 'cardio' | 'strength' | 'other';
  startTime: string;
  endTime: string;
  localDate: string;
  timeZone: string;
  durationSec: number;
  sourceName: string;
  sourceBundleId: string;
  distanceM: number | null;
  activeEnergyKcal: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
}
export interface WatchBatch { version: 1; upserts: WatchWorkout[]; deletedIds: string[] }
export interface WatchRecord extends SyncedRecord { kind: 'watch-workout'; workout?: WatchWorkout }
export interface WatchConnection extends SyncedRecord { connected: boolean; pairedAt: string | null; lastSyncAt: string | null }

const uuid = (v: unknown): string => {
  if (typeof v !== 'string' || !/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(v)) throw new Error('Invalid workout identifier.');
  return v.toLowerCase();
};
const obj = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Expected an object.');
  return v as Record<string, unknown>;
};
const text = (v: unknown, max = 160): string => {
  if (typeof v !== 'string' || !v.trim() || v.length > max || /[\u0000-\u001f]/.test(v)) throw new Error('Invalid summary text.');
  return v;
};
const quantity = (v: unknown, max: number): number | null => {
  if (v == null) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) throw new Error('Invalid summary quantity.');
  return v;
};

/** Validate the whole batch before writing anything; return an explicit whitelist of fields. */
export function parseWatchBatch(input: unknown): WatchBatch {
  const b = obj(input);
  if (b['version'] !== 1 || !Array.isArray(b['upserts']) || !Array.isArray(b['deletedIds'])) throw new Error('Unsupported Watch sync format.');
  if (b['upserts'].length + b['deletedIds'].length > 25) throw new Error('Send at most 25 workout changes.');
  const upserts = b['upserts'].map((value): WatchWorkout => {
    const w = obj(value), activity = text(w['activity']);
    if (!(WATCH_ACTIVITIES as readonly string[]).includes(activity)) throw new Error('Unknown workout activity.');
    const category = activity === 'Strength training' ? 'strength' : activity === 'Other workout' ? 'other' : 'cardio';
    if (w['category'] !== category) throw new Error('Activity category does not match.');
    const instant = (v: unknown): string => {
      const s = text(v, 40);
      if (!/^\d{4}-\d{2}-\d{2}T.*Z$/.test(s) || !Number.isFinite(Date.parse(s))) throw new Error('Workout times must be UTC timestamps.');
      return new Date(s).toISOString();
    };
    const startTime = instant(w['startTime']), endTime = instant(w['endTime']);
    const start = Date.parse(startTime), end = Date.parse(endTime);
    if (end < start || end - start > 7 * 86400000 || end > Date.now() + 86400000) throw new Error('Invalid workout interval.');
    const timeZone = text(w['timeZone'], 80);
    let date: string;
    try { date = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(start)); }
    catch { throw new Error('Invalid workout time zone.'); }
    if (w['localDate'] !== date) throw new Error('Workout date does not match its time zone.');
    const durationSec = quantity(w['durationSec'], 7 * 86400);
    if (durationSec == null || durationSec > (end - start) / 1000 + 1) throw new Error('Invalid workout duration.');
    const avgHeartRate = quantity(w['avgHeartRate'], 350), maxHeartRate = quantity(w['maxHeartRate'], 350);
    if ((avgHeartRate != null && avgHeartRate <= 0) || (maxHeartRate != null && maxHeartRate <= 0) || (avgHeartRate != null && maxHeartRate != null && avgHeartRate > maxHeartRate)) throw new Error('Invalid heart-rate summary.');
    return { id: uuid(w['id']), activity: activity as WatchWorkout['activity'], category, startTime, endTime, localDate: date, timeZone, durationSec,
      sourceName: text(w['sourceName']), sourceBundleId: text(w['sourceBundleId']),
      distanceM: quantity(w['distanceM'], 10000000), activeEnergyKcal: quantity(w['activeEnergyKcal'], 100000), avgHeartRate, maxHeartRate };
  });
  const deletedIds = b['deletedIds'].map(uuid);
  const ids = [...upserts.map((w) => w.id), ...deletedIds];
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate workout identifiers in batch.');
  return { version: 1, upserts, deletedIds };
}

/** Read-only summaries stay separate from manual cardio and from programmed sets. */
export function watchWorkoutsBetween(records: SyncedRecord[], first: string, last: string): WatchWorkout[] {
  return records.filter((r) => r.id.startsWith(WATCH_PREFIX) && r['kind'] === 'watch-workout' && !r.deleted && r['workout'])
    .map((r) => r['workout'] as WatchWorkout).filter((w) => w.localDate >= first && w.localDate <= last)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
}
