// Pure workout rules shared by the view and regression tests.



export const equipmentLocked = (sets          )          => sets.some((s) => !s.deleted);
export const slotSets = (sets          , slot      )           => sets.filter((s) => s.slotKey === slot.key && s.exerciseId === slot.exerciseId);
export const draftKey = (session        , slot        , exercise        , kind        , row        )         => [session, slot, exercise, kind, row].join('|');
export const completedWork = (sets          )         => sets.filter((s) => s.completed && s.kind === 'work').length;
export function nextUnfinished(slots        , sets          )                {
  return slots.find((s) => completedWork(slotSets(sets, s)) < s.sets)?.key ?? null;
}
