// Read-only normalization keeps original tape readings and review metadata separate.



export const CUN_TO_INCHES = 1.312;
export const TAPE_FIELDS = [
  ['waist', 'Waist'], ['chest', 'Chest'], ['shoulders', 'Shoulders'], ['hips', 'Hips'],
  ['leftArmRelaxed', 'Left arm, relaxed'], ['rightArmRelaxed', 'Right arm, relaxed'],
  ['leftArmFlexed', 'Left arm, flexed'], ['rightArmFlexed', 'Right arm, flexed'],
  ['leftCalf', 'Left calf'], ['rightCalf', 'Right calf'],
]         ;










export function tapeReview(record             , settings                )                                                         {
  const saved = settings.find((r) => r.id === `tape-review:${record.id}` && !r.deleted && r['kind'] === 'tape-review' && r['measurementId'] === record.id);
  const unit = saved?.['unit']; const armMethod = saved?.['armMethod'];
  return {
    unit: unit === 'in' || unit === 'cun' || unit === 'unknown' ? unit : record.source === 'app' ? 'in' : 'unknown',
    armMethod: armMethod === 'relaxed' || armMethod === 'flexed' || armMethod === 'unknown' ? armMethod : 'unknown',
    unitAssumed: saved?.['unitAssumed'] === true,
  };
}
export function tapeReadings(records                                            , settings                )                {
  const result                = [];
  for (const record of records.filter((r) => !r.deleted)) {
    const review = tapeReview(record, settings);
    const add = (field           , value        , method                       , label         ) => result.push({ recordId: record.id, date: record.date, field, label: label ?? TAPE_FIELDS.find(([k]) => k === field) [1], rawValue: value, inches: review.unit === 'unknown' ? null : value * (review.unit === 'cun' ? CUN_TO_INCHES : 1), unit: review.unit, unitAssumed: review.unitAssumed, method });
    for (const [key] of TAPE_FIELDS) {
      const value = record[key]; if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue;
      add(key, value, key.endsWith('Flexed') ? 'flexed' : key.endsWith('Relaxed') ? 'relaxed' : 'standard');
    }
    for (const key of ['leftArm', 'rightArm']         ) {
      const value = record[key]; if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue;
      const field = `${key}${review.armMethod === 'flexed' ? 'Flexed' : 'Relaxed'}`             ;
      // Explicit method fields take precedence over a reviewed legacy reading on the same record.
      if (review.armMethod !== 'unknown' && typeof record[field] === 'number' && record[field]  > 0) continue;
      add(field, value, review.armMethod, review.armMethod === 'unknown' ? `${key === 'leftArm' ? 'Left' : 'Right'} arm, position unknown` : undefined);
    }
  }
  return result.sort((a, b) => b.date.localeCompare(a.date) || b.recordId.localeCompare(a.recordId));
}
export function tapeComparisons(readings               )                                                                                                                               {
  return TAPE_FIELDS.flatMap(([field, label]) => {
    const rows = readings.filter((r) => r.field === field && r.inches != null && r.method !== 'unknown');
    const latest = rows[0]; if (!latest) return [];
    const previous = rows.find((r) => r.date < latest.date && r.method === latest.method);
    return [{ field, label, latest, previous, change: previous ? latest.inches  - previous.inches  : undefined, tentative: latest.unitAssumed || previous?.unitAssumed === true }];
  });
}
