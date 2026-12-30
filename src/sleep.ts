import type { SyncedRecord } from './sync/merge.ts';

export const SLEEP_PREFIX = 'watch-sleep:';
export const SLEEP_STAGES = ['asleep', 'core', 'deep', 'rem', 'awake', 'inBed'] as const;
export type SleepStage = (typeof SLEEP_STAGES)[number];
/** HealthKit category intervals, never raw sensor measurements. IDs support anchored deletions. */
export interface SleepInterval {
  id: string; startTime: string; endTime: string; timeZone: string;
  sourceName: string; sourceBundleId: string; isWatch: boolean; stage: SleepStage;
}
export interface SleepBatch { version: 1; upserts: SleepInterval[]; deletedIds: string[] }
export interface SleepNight {
  date: string; timeZone: string; sourceName: string; sourceBundleId: string;
  startTime: string; endTime: string; asleepSec: number;
  stages: Partial<Record<SleepStage, number>>; sourceCount: number;
}
const object = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Expected sleep object.');
  return v as Record<string, unknown>;
};
const text = (v: unknown, max: number): string => {
  if (typeof v !== 'string' || !v.trim() || v.length > max || /[\u0000-\u001f]/.test(v)) throw new Error('Invalid sleep text.');
  return v;
};
const uuid = (v: unknown): string => {
  const id = text(v, 36);
  if (!/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(id)) throw new Error('Invalid sleep ID.');
  return id.toLowerCase();
};
export function parseSleepBatch(input: unknown): SleepBatch {
  const b = object(input);
  if (b['version'] !== 1 || !Array.isArray(b['upserts']) || !Array.isArray(b['deletedIds']) || b['upserts'].length + b['deletedIds'].length > 25) throw new Error('Invalid sleep batch.');
  const upserts = b['upserts'].map((v): SleepInterval => {
    const s = object(v);
    const instant = (v: unknown): string => {
      const t = text(v, 40);
      if (!/^\d{4}-\d{2}-\d{2}T.*Z$/.test(t) || !Number.isFinite(Date.parse(t))) throw new Error('Invalid sleep time.');
      return new Date(t).toISOString();
    };
    const startTime = instant(s['startTime']), endTime = instant(s['endTime']);
    const duration = Date.parse(endTime) - Date.parse(startTime);
    if (duration <= 0 || duration > 36 * 3600000 || Date.parse(endTime) > Date.now() + 86400000) throw new Error('Invalid sleep interval.');
    const timeZone = text(s['timeZone'], 80);
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date(startTime));
    const stage = text(s['stage'], 12) as SleepStage;
    if (!SLEEP_STAGES.includes(stage) || typeof s['isWatch'] !== 'boolean') throw new Error('Invalid sleep category.');
    return { id: uuid(s['id']), startTime, endTime, timeZone, stage, isWatch: s['isWatch'], sourceName: text(s['sourceName'], 160), sourceBundleId: text(s['sourceBundleId'], 160) };
  });
  const deletedIds = b['deletedIds'].map(uuid);
  const ids = [...upserts.map((s) => s.id), ...deletedIds];
  if (new Set(ids).size !== ids.length) throw new Error('Repeated sleep IDs.');
  return { version: 1, upserts, deletedIds };
}
export function sleepIntervals(records: SyncedRecord[]): SleepInterval[] {
  return records.filter((r) => r.id.startsWith(SLEEP_PREFIX) && !r.deleted && r['kind'] === 'watch-sleep' && r['sleep']).map((r) => r['sleep'] as SleepInterval);
}
/** Nights use a local noon-to-noon window. Naps within that window count as recorded sleep. */
export function sleepDate(endTime: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(Date.parse(endTime) - 1));
  const part = (key: string) => parts.find((p) => p.type === key)!.value;
  const date = `${part('year')}-${part('month')}-${part('day')}`;
  if (Number(part('hour')) < 12) return date;
  const next = new Date(`${date}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}
const asleep = (stage: SleepStage) => stage !== 'inBed' && stage !== 'awake';
export function unionSeconds(intervals: Array<{ startTime: string; endTime: string }>): number {
  const spans = intervals.map((s) => [Date.parse(s.startTime), Date.parse(s.endTime)] as const).sort((a, b) => a[0] - b[0]);
  let end = -Infinity, total = 0;
  for (const [a, b] of spans) { total += Math.max(0, b - Math.max(a, end)); end = Math.max(end, b); }
  return total / 1000;
}
function nextLocalNoon(after: number, timeZone: string): number {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const parts = (ms: number) => Object.fromEntries(format.formatToParts(new Date(ms)).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)])) as Record<string, number>;
  const p = parts(after), target = new Date(Date.UTC(p['year']!, p['month']! - 1, p['day']!, 12));
  if (p['hour']! >= 12) target.setUTCDate(target.getUTCDate() + 1);
  let guess = target.getTime();
  // Resolve local noon against the offset at that instant, including DST transitions.
  for (let i = 0; i < 3; i++) {
    const q = parts(guess), asUTC = Date.UTC(q['year']!, q['month']! - 1, q['day']!, q['hour']!, q['minute']!, q['second']!);
    guess = target.getTime() - (asUTC - Math.floor(guess / 1000) * 1000);
  }
  return guess;
}
export function sleepNights(intervals: SleepInterval[]): SleepNight[] {
  const nights = new Map<string, SleepInterval[]>();
  for (const raw of intervals) {
    let cursor = Date.parse(raw.startTime); const end = Date.parse(raw.endTime);
    while (cursor < end) {
      const cut = Math.min(end, nextLocalNoon(cursor, raw.timeZone));
      if (cut <= cursor) break;
      const s = { ...raw, startTime: new Date(cursor).toISOString(), endTime: new Date(cut).toISOString() };
      const key = sleepDate(s.endTime, s.timeZone); nights.set(key, [...(nights.get(key) ?? []), s]); cursor = cut;
    }
  }
  const result: SleepNight[] = [];
  for (const [date, rows] of nights) {
    const sources = new Map<string, SleepInterval[]>();
    for (const s of rows) { const key = `${s.sourceBundleId}|${s.isWatch}`; sources.set(key, [...(sources.get(key) ?? []), s]); }
    // Prefer staged Watch sleep, then another staged source, then unspecified sleep.
    // Select ONE source for a night. Do not add phone in-bed or duplicate app records.
    const candidates = [...sources.values()].filter((xs) => xs.some((s) => asleep(s.stage))).sort((a, b) => {
      const rank = (xs: SleepInterval[]) => (xs.some((s) => ['core', 'deep', 'rem'].includes(s.stage)) ? 2 : 0) + (xs[0]!.isWatch ? 1 : 0);
      return rank(b) - rank(a) || unionSeconds(b.filter((s) => asleep(s.stage))) - unionSeconds(a.filter((s) => asleep(s.stage))) || a[0]!.sourceBundleId.localeCompare(b[0]!.sourceBundleId);
    });
    const chosen = candidates[0]; if (!chosen) continue; // in-bed is not evidence of sleep
    const sleeping = chosen.filter((s) => asleep(s.stage));
    const cuts = [...new Set(chosen.flatMap((s) => [Date.parse(s.startTime), Date.parse(s.endTime)]))].sort((a, b) => a - b);
    const stages: Partial<Record<SleepStage, number>> = {};
    let total = 0;
    for (let i = 0; i < cuts.length - 1; i++) {
      const a = cuts[i]!, b = cuts[i + 1]!;
      const active = chosen.filter((s) => Date.parse(s.startTime) < b && Date.parse(s.endTime) > a);
      // Explicit wake takes precedence over a source's overlapping generic asleep block.
      if (active.some((s) => s.stage === 'awake')) continue;
      const labels = [...new Set(active.filter((s) => asleep(s.stage)).map((s) => s.stage).filter((s) => s !== 'asleep'))];
      if (!active.some((s) => asleep(s.stage))) continue;
      const stage: SleepStage = labels.length === 1 ? labels[0]! : 'asleep';
      const sec = (b - a) / 1000; total += sec; stages[stage] = (stages[stage] ?? 0) + sec;
    }
    if (total <= 0) continue;
    const first = sleeping.reduce((a, b) => a.startTime < b.startTime ? a : b), last = sleeping.reduce((a, b) => a.endTime > b.endTime ? a : b);
    result.push({ date, timeZone: chosen[0]!.timeZone, sourceName: chosen[0]!.sourceName, sourceBundleId: chosen[0]!.sourceBundleId, startTime: first.startTime, endTime: last.endTime, asleepSec: total, stages, sourceCount: candidates.length });
  }
  return result.sort((a, b) => a.date.localeCompare(b.date));
}
