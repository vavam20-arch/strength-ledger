

import { maxStamp } from './sync/merge.js';

import { unionSeconds } from './sleep.js';






export const activityFamily = (name        )         => {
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
export function activeTrainingLinks(records                )                 {
  const rows = records.filter((r) => !r.deleted && r['kind'] === 'training-link' && r['watchId'] && ((r['active'] && r['targetId']) || r['separate']))                  ;
  rows.sort((a, b) => maxStamp(b).localeCompare(maxStamp(a)) || a.id.localeCompare(b.id));
  const used = new Set        (), result                 = [];
  for (const row of rows) {
    const target = `${row.targetKind}|${row.targetId}|${row.targetDate}`;
    if (used.has(row.watchId) || (row.active && used.has(target))) continue;
    used.add(row.watchId); if (row.active) used.add(target); result.push(row);
  }
  return result;
}
export function cardioActivities(manual               , watches                , links                )                   {
  const used = new Set        ();
  const result                   = manual.map((m) => {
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
export function cardioActivityMinutes(activities                  )         {
  // Possible manual/Watch duplicates are visible for review but never silently added twice.
  const manual = activities.filter((a) => a.manual).reduce((sum, a) => sum + a.minutes, 0);
  const watches = activities.filter((a) => !a.manual && !a.pending && a.watch).map((a) => a.watch );
  // Overlapping Watch recordings contribute their union, even if several apps recorded a visit.
  const union = unionSeconds(watches);
  const elapsed = watches.reduce((sum, w) => sum + (Date.parse(w.endTime) - Date.parse(w.startTime)) / 1000, 0);
  const active = watches.reduce((sum, w) => sum + w.durationSec, 0);
  return manual + Math.min(union, active, elapsed) / 60;
}
export function liftingMinutes(watches                )         {
  const rows = watches.filter((w) => w.category === 'strength');
  return Math.min(unionSeconds(rows), rows.reduce((sum, w) => sum + w.durationSec, 0)) / 60;
}
