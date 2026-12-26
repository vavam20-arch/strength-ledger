// Pure workout rules shared by the view and regression tests.
import type { Slot } from '../../src/model.ts';
import type { AppSet } from './store.ts';
export interface DraftSet { weight: number; reps: number }
export const equipmentLocked = (sets: AppSet[]): boolean => sets.some((s) => !s.deleted);
export const slotSets = (sets: AppSet[], slot: Slot): AppSet[] => sets.filter((s) => s.slotKey === slot.key && s.exerciseId === slot.exerciseId);
export const draftKey = (session: string, slot: string, exercise: string, kind: string, row: number): string => [session, slot, exercise, kind, row].join('|');
export const completedWork = (sets: AppSet[]): number => sets.filter((s) => s.completed && s.kind === 'work').length;
export function nextUnfinished(slots: Slot[], sets: AppSet[]): string | null {
  return slots.find((s) => completedWork(slotSets(sets, s)) < s.sets)?.key ?? null;
}
