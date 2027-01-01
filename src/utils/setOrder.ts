import type { WeightUnit, WorkoutSet } from '../types/workout';

export const isLockedSet = (set: WorkoutSet): boolean =>
  Boolean(set.completed || set.startedAt);

export const renumberSets = (sets: WorkoutSet[]): WorkoutSet[] =>
  sets.map((set, index) => ({ ...set, setNumber: index + 1 }));

/**
 * Earliest index where a new set may be inserted or where sets may be moved.
 * Completed and currently active (startedAt) sets stay pinned before this index
 * so history order, rest durations, and getSetProgress() never drift.
 */
export function firstEditableSetIndex(sets: WorkoutSet[]): number {
  let boundary = 0;
  for (let i = 0; i < sets.length; i += 1) {
    if (isLockedSet(sets[i])) boundary = i + 1;
  }
  return boundary;
}

export function canInsertSetAt(sets: WorkoutSet[], index: number): boolean {
  return Number.isInteger(index) && index >= firstEditableSetIndex(sets) && index <= sets.length;
}

export function canMoveSet(sets: WorkoutSet[], index: number, direction: -1 | 1): boolean {
  const target = index + direction;
  if (index < 0 || target < 0 || index >= sets.length || target >= sets.length) return false;
  return !isLockedSet(sets[index]) && !isLockedSet(sets[target]);
}

export function insertSetsAt(sets: WorkoutSet[], index: number, added: WorkoutSet[]): WorkoutSet[] {
  if (!canInsertSetAt(sets, index)) {
    throw new Error('완료되었거나 진행 중인 세트 앞에는 삽입할 수 없습니다.');
  }
  const next = [...sets.slice(0, index), ...added, ...sets.slice(index)];
  return renumberSets(next);
}

export function moveSet(sets: WorkoutSet[], index: number, direction: -1 | 1): WorkoutSet[] {
  if (!canMoveSet(sets, index, direction)) {
    throw new Error('완료되었거나 진행 중인 세트의 순서는 바꿀 수 없습니다.');
  }
  const next = [...sets];
  const target = index + direction;
  [next[index], next[target]] = [next[target], next[index]];
  return renumberSets(next);
}

/**
 * Reorders an exercise's sets safely while verifying:
 * - setIds is a permutation of the existing set IDs
 * - every completed or started set remains at its exact original index
 */
export function reorderSetsSafe(sets: WorkoutSet[], setIds: string[]): WorkoutSet[] {
  if (setIds.length !== sets.length || new Set(setIds).size !== sets.length) {
    throw new Error('setIds must include every set ID exactly once.');
  }
  const byId = new Map(sets.map(set => [set.id, set]));
  const next: WorkoutSet[] = [];
  for (let i = 0; i < setIds.length; i += 1) {
    const item = byId.get(setIds[i]);
    if (!item) throw new Error('setIds must include every set ID exactly once.');
    if (isLockedSet(sets[i]) && sets[i].id !== item.id) {
      throw new Error('Cannot reorder completed or active sets.');
    }
    next.push(item);
  }
  return renumberSets(next);
}

/** Computes a conservative warmup weight (~60% of reference working weight), rounded to unit step. */
export function suggestWarmupWeight(referenceWeight: number, unit: WeightUnit = 'kg'): number {
  if (!Number.isFinite(referenceWeight) || referenceWeight <= 0) return 0;
  const step = unit === 'lbs' ? 5 : 2.5;
  return Math.max(0, Math.round((referenceWeight * 0.6) / step) * step);
}
