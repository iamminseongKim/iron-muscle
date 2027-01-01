import type { Exercise, WeightUnit, WorkoutSession } from '../types/workout';
import { isWorkingSet } from './adaptiveTraining';
import { getExerciseEquipment } from './equipment';

export interface ExerciseAlternative {
  exercise: Exercise;
  score: number;
  primaryOverlap: number;
  secondaryOverlap: number;
  inGym: boolean;
  hasHistory: boolean;
  lastWeight?: number;
  lastReps?: number;
  lastUnit?: WeightUnit;
  samePattern: boolean;
}

const isCompound = (exercise: Exercise) =>
  exercise.primaryMuscles.length >= 2 || exercise.secondaryMuscles.length >= 2;

function getLastWorkingSet(exerciseId: string, history: WorkoutSession[]): { weight: number; reps: number; unit: WeightUnit } | null {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const session = history[i];
    for (let j = session.exercises.length - 1; j >= 0; j -= 1) {
      const item = session.exercises[j];
      if (item.exerciseId !== exerciseId) continue;
      for (let k = item.sets.length - 1; k >= 0; k -= 1) {
        const set = item.sets[k];
        if (set.completed && isWorkingSet(set) && set.weight > 0 && set.reps > 0) {
          return { weight: set.weight, reps: set.reps, unit: item.weightUnit || 'kg' };
        }
      }
    }
  }
  return null;
}

/**
 * Ranks alternative exercises when a machine/equipment is busy.
 * Scoring priority:
 * 1. Primary muscle overlap (highest)
 * 2. Secondary muscle overlap & compound/isolation pattern match
 * 3. Available in user's registered gym equipment
 * 4. Previously performed (lower setup/learning cost)
 * Never auto-assigns a machine brand.
 */
export function recommendAlternativeExercises(
  source: Exercise,
  catalog: Exercise[],
  options: {
    history?: WorkoutSession[];
    gymEquipmentIds?: Set<string>;
    excludeIds?: Set<string>;
    limit?: number;
  } = {},
): ExerciseAlternative[] {
  const { history = [], gymEquipmentIds, excludeIds, limit = 5 } = options;
  const sourcePrimary = new Set(source.primaryMuscles);
  const sourceSecondary = new Set(source.secondaryMuscles);
  const sourceCompound = isCompound(source);

  const candidates: ExerciseAlternative[] = [];

  for (const candidate of catalog) {
    if (candidate.id === source.id) continue;
    if (excludeIds?.has(candidate.id)) continue;

    const primaryOverlap = candidate.primaryMuscles.filter(m => sourcePrimary.has(m)).length;
    if (primaryOverlap === 0 && candidate.category !== source.category) continue;

    const secondaryOverlap = candidate.secondaryMuscles.filter(m => sourceSecondary.has(m)).length;
    const primaryRatio = sourcePrimary.size > 0 ? primaryOverlap / sourcePrimary.size : 0;
    const secondaryRatio = sourceSecondary.size > 0 ? secondaryOverlap / sourceSecondary.size : 0;
    const samePattern = isCompound(candidate) === sourceCompound;
    const inGym = Boolean(gymEquipmentIds && gymEquipmentIds.has(candidate.id));
    const last = getLastWorkingSet(candidate.id, history);
    const hasHistory = last !== null;

    let score = 0;
    score += primaryRatio * 60;
    score += secondaryRatio * 15;
    if (candidate.category === source.category) score += 10;
    if (samePattern) score += 10;
    if (inGym) score += 12;
    if (hasHistory) score += 8;
    // Slight preference for a different equipment type when replacing a busy machine.
    if (getExerciseEquipment(candidate) !== getExerciseEquipment(source)) score += 3;

    candidates.push({
      exercise: candidate,
      score: Math.round(score * 10) / 10,
      primaryOverlap,
      secondaryOverlap,
      inGym,
      hasHistory,
      lastWeight: last?.weight,
      lastReps: last?.reps,
      lastUnit: last?.unit,
      samePattern,
    });
  }

  return candidates
    .sort((a, b) => b.score - a.score || Number(b.inGym) - Number(a.inGym) || Number(b.hasHistory) - Number(a.hasHistory))
    .slice(0, limit);
}
