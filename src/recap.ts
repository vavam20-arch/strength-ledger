import type { CardioEntry } from './model.ts';
import type { SyncedRecord } from './sync/merge.ts';
import { maxStamp } from './sync/merge.ts';
import type { WatchWorkout } from './watch.ts';
import { unionSeconds } from './sleep.ts';

export interface TrainingLink extends SyncedRecord {
  kind: 'training-link'; watchId: string; targetId: string; targetDate: string;
  targetKind: 'cardio' | 'session'; durationSource: 'manual' | 'watch'; active: boolean; separate?: boolean;
}
export interface CardioActivity { manual?: CardioEntry; watch?: WatchWorkout; minutes: number; pending: boolean; linked: boolean }
export const activityFamily = (name: string): string => {
  const s = name.toLowerCase();
  if (/walk|treadmill/.test(s)) return 'walk';
  if (/stair|step/.test(s)) return 'stairs';
  if (/bike|cycling/.test(s)) return 'bike';
  if (/row/.test(s)) return 'row';
  if (/elliptical/.test(s)) return 'elliptical';
  if (/run/.test(s)) return 'run';
  return s;
};
/** Concurrent links resolve deterministically. A target and Watch recording are used once. */
export function activeTrainingLinks(records: SyncedRecord[]): TrainingLink[] {
  const rows = records.filter((r) => !r.deleted && r['kind'] === 'training-link' && r['watchId'] && ((r['active'] && r['targetId']) || r['separate'])) as TrainingLink[];
  rows.sort((a, b) => maxStamp(b).localeCompare(maxStamp(a)) || a.id.localeCompare(b.id));
  const used = new Set<string>(), result: TrainingLink[] = [];
  for (const row of rows) {
    const target = `${row.targetKind}|${row.targetId}|${row.targetDate}`;
    if (used.has(row.watchId) || (row.active && used.has(target))) continue;
    used.add(row.watchId); if (row.active) used.add(target); result.push(row);
  }
  return result;
}
export function cardioActivities(manual: CardioEntry[], watches: WatchWorkout[], links: TrainingLink[]): CardioActivity[] {
  const used = new Set<string>();
  const result: CardioActivity[] = manual.map((m) => {
    const link = links.find((l) => l.targetKind === 'cardio' && l.targetId === m.id && l.targetDate === m.date);
    const watch = link ? watches.find((w) => w.id === link.watchId && w.category === 'cardio' && w.localDate === m.date && activityFamily(w.activity) === activityFamily(m.activity)) : undefined;
    if (watch) used.add(watch.id);
    return { manual: m, watch, minutes: watch && link?.durationSource === 'watch' ? watch.durationSec / 60 : m.durationMin, pending: false, linked: !!watch };
  });
  for (const watch of watches.filter((w) => w.category === 'cardio' && !used.has(w.id))) {
    const pending = !links.some((l) => l.watchId === watch.id && !l.active && l.separate) && manual.some((m) => m.date === watch.localDate && activityFamily(m.activity) === activityFamily(watch.activity));
    result.push({ watch, minutes: watch.durationSec / 60, pending, linked: false });
  }
  return result;
}
export function cardioActivityMinutes(activities: CardioActivity[]): number {
  // Possible manual/Watch duplicates are visible for review but never silently added twice.
  const manual = activities.filter((a) => a.manual).reduce((sum, a) => sum + a.minutes, 0);
  const watches = activities.filter((a) => !a.manual && !a.pending && a.watch).map((a) => a.watch!);
  // Overlapping Watch recordings contribute their union, even if several apps recorded a visit.
  const union = unionSeconds(watches);
  const elapsed = watches.reduce((sum, w) => sum + (Date.parse(w.endTime) - Date.parse(w.startTime)) / 1000, 0);
  const active = watches.reduce((sum, w) => sum + w.durationSec, 0);
  return manual + Math.min(union, active, elapsed) / 60;
}
export function liftingMinutes(watches: WatchWorkout[]): number {
  const rows = watches.filter((w) => w.category === 'strength');
  return Math.min(unionSeconds(rows), rows.reduce((sum, w) => sum + w.durationSec, 0)) / 60;
}
