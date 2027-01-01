import type { WeightUnit, WorkoutSet } from '../types/workout';
import { actualRpe, isWorkingSet } from './adaptiveTraining';

export const DEFAULT_TARGET_RPE = 8;

export type AutoregulationAction = 'increase' | 'decrease' | 'keep';

export interface AutoregulationSuggestion {
  action: AutoregulationAction;
  percentDelta: number;
  recommendedWeight: number;
  weightDelta: number;
  restDeltaSeconds: number;
  targetRpe: number;
  actualRpe: number;
  reasonKey: string;
}

function unitStep(unit: WeightUnit): number {
  return unit === 'lbs' ? 5 : 2.5;
}

function roundToStep(value: number, step: number): number {
  return Math.max(0, Math.round(value / step) * step);
}

/**
 * Evidence-based RPE/RIR autoregulation for the next incomplete working set.
 * Grounded in Zourdos et al. (2016) RIR-based RPE and Helms et al. (2018) 2/4/6% back-off drops.
 * Conservative around ±0.5 RPE to respect typical RIR estimation error (~±1 rep).
 */
export function computeAutoregulationSuggestion(
  completedSet: WorkoutSet,
  nextSet: WorkoutSet | undefined,
  unit: WeightUnit = 'kg',
  defaultTargetRpe = DEFAULT_TARGET_RPE,
): AutoregulationSuggestion | null {
  if (!completedSet.completed || !isWorkingSet(completedSet)) return null;
  if (!nextSet || nextSet.completed || !isWorkingSet(nextSet)) return null;

  const rpe = actualRpe(completedSet);
  const targetRpe =
    typeof completedSet.targetRpe === 'number'
      ? completedSet.targetRpe
      : typeof completedSet.targetRir === 'number'
      ? Math.max(6, Math.min(10, 10 - completedSet.targetRir))
      : defaultTargetRpe;

  const plannedReps =
    typeof completedSet.plannedReps === 'number'
      ? completedSet.plannedReps
      : completedSet.plannedRepRange?.min;
  const repDiff = typeof plannedReps === 'number' && completedSet.reps > 0 ? completedSet.reps - plannedReps : 0;

  if (rpe === null && repDiff === 0) return null;

  const baseWeight = nextSet.weight > 0 ? nextSet.weight : completedSet.weight;
  if (baseWeight <= 0) return null;

  const effectiveRpe = rpe ?? targetRpe;
  const rpeDiff = effectiveRpe - targetRpe;
  const step = unitStep(unit);

  let percentDelta = 0;
  let restDeltaSeconds = 0;
  let action: AutoregulationAction = 'keep';
  let reasonKey = '';

  if ((rpe !== null && rpe >= 9.5 && repDiff <= -2) || rpeDiff >= 1.5) {
    percentDelta = -0.06;
    restDeltaSeconds = 60;
    action = 'decrease';
    reasonKey = '목표보다 많이 힘들어 다음 세트 감량을 추천합니다';
  } else if (rpeDiff >= 1 || repDiff <= -2) {
    percentDelta = -0.04;
    restDeltaSeconds = 30;
    action = 'decrease';
    reasonKey = '피로가 높아 소폭 감량과 충분한 휴식을 추천합니다';
  } else if (rpeDiff <= -1.5 || repDiff >= 2) {
    percentDelta = 0.05;
    action = 'increase';
    reasonKey = '여유가 충분해 다음 세트 증량을 추천합니다';
  } else if (rpeDiff <= -1) {
    percentDelta = 0.025;
    action = 'increase';
    reasonKey = '목표보다 수월해 소폭 증량을 추천합니다';
  } else {
    return null;
  }

  let recommendedWeight = roundToStep(baseWeight * (1 + percentDelta), step);
  if (action === 'increase' && recommendedWeight <= baseWeight) {
    recommendedWeight = roundToStep(baseWeight + step, step);
  } else if (action === 'decrease' && recommendedWeight >= baseWeight) {
    recommendedWeight = Math.max(0, roundToStep(baseWeight - step, step));
  }

  const weightDelta = Math.round((recommendedWeight - baseWeight) * 10) / 10;
  if (weightDelta === 0 && restDeltaSeconds === 0) return null;

  return {
    action,
    percentDelta,
    recommendedWeight,
    weightDelta,
    restDeltaSeconds,
    targetRpe,
    actualRpe: effectiveRpe,
    reasonKey,
  };
}

/** Applies a user-accepted autoregulation suggestion to a single set without losing revision history. */
export function applyAutoregulationToSet(set: WorkoutSet, suggestion: AutoregulationSuggestion): WorkoutSet {
  return {
    ...set,
    weight: suggestion.recommendedWeight,
    ...(suggestion.restDeltaSeconds > 0
      ? { plannedRestSeconds: Math.max(30, (set.plannedRestSeconds ?? 90) + suggestion.restDeltaSeconds) }
      : {}),
  };
}
