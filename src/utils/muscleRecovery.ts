import type { Exercise, MuscleTarget, WorkoutSession } from '../types/workout';
import { actualRpe, isWorkingSet } from './adaptiveTraining';

export const ALL_MUSCLE_TARGETS: MuscleTarget[] = [
  'chest', 'chest_upper', 'lats', 'traps', 'erectors',
  'deltoid_front', 'deltoid_side', 'deltoid_rear',
  'biceps', 'triceps', 'forearms',
  'abs', 'obliques',
  'glutes', 'quads', 'hamstrings', 'calves',
];

/**
 * Large/high-load muscle groups default to a 72h recovery window;
 * smaller/isolation-dominant groups default to 48h.
 * Grounded in Morán-Navarro et al. (2017) & Refalo et al. (2023).
 */
const LARGE_MUSCLES = new Set<MuscleTarget>([
  'chest', 'chest_upper', 'lats', 'erectors', 'glutes', 'quads', 'hamstrings',
]);

export type VolumeTier = 'low' | 'high_efficiency' | 'optimal' | 'high_volume' | 'overreach';

export interface MuscleRecoveryStat {
  muscle: MuscleTarget;
  /** Fractional weekly sets (primary = 1.0, secondary = 0.5). Pelland et al. (2026). */
  weeklySets: number;
  directSets: number;
  indirectSets: number;
  volumeTier: VolumeTier;
  /** Estimated recovery percentage (0–100). */
  recoveryPercent: number;
  recoveryWindowHours: number;
  lastTrainedAt: number | null;
  lastSessionRpe: number | null;
  hoursSinceLast: number | null;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export function getVolumeTier(weeklySets: number): VolumeTier {
  if (weeklySets < 4) return 'low';
  if (weeklySets <= 10) return 'high_efficiency';
  if (weeklySets <= 18) return 'optimal';
  if (weeklySets <= 29) return 'high_volume';
  return 'overreach';
}

function getRecoveryWindowHours(muscle: MuscleTarget, avgRpe: number | null, lastSessionSets: number): number {
  let hours = LARGE_MUSCLES.has(muscle) ? 72 : 48;
  if (avgRpe !== null) {
    if (avgRpe >= 9.5) hours *= 1.2;
    else if (avgRpe <= 7.5 && lastSessionSets <= 4) hours *= 0.85;
  }
  return Math.round(hours);
}

function parseSessionTime(session: WorkoutSession): number | null {
  const candidates = [session.endTime, session.startTime, session.date];
  for (const raw of candidates) {
    if (!raw) continue;
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
    if (dateOnly) {
      const ms = new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])).getTime();
      if (Number.isFinite(ms)) return ms;
      continue;
    }
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

/**
 * Computes weekly fractional volume and estimated recovery per muscle target.
 * - Primary muscle working set = 1.0
 * - Secondary muscle working set = 0.5 (Pelland et al. 2026)
 * - Recovery window = 48–72h modulated by proximity to failure (RPE)
 */
export function calculateMuscleRecoveryStats(
  history: WorkoutSession[],
  catalog: Exercise[],
  nowMs = Date.now(),
): Record<MuscleTarget, MuscleRecoveryStat> {
  const exerciseMap = new Map(catalog.map(ex => [ex.id, ex]));
  const cutoffMs = nowMs - WEEK_MS;

  const accum = new Map<MuscleTarget, {
    directSets: number;
    indirectSets: number;
    lastTrainedAt: number | null;
    lastRpeSum: number;
    lastRpeCount: number;
    lastSessionSets: number;
  }>();

  for (const muscle of ALL_MUSCLE_TARGETS) {
    accum.set(muscle, {
      directSets: 0,
      indirectSets: 0,
      lastTrainedAt: null,
      lastRpeSum: 0,
      lastRpeCount: 0,
      lastSessionSets: 0,
    });
  }

  for (const session of history) {
    const time = parseSessionTime(session);
    if (time === null || time > nowMs) continue;

    const perMuscleThisSession = new Map<MuscleTarget, { sets: number; rpeSum: number; rpeCount: number }>();

    for (const item of session.exercises) {
      const exercise = exerciseMap.get(item.exerciseId);
      if (!exercise) continue;

      const workingSets = item.sets.filter(s => s.completed && isWorkingSet(s));
      if (!workingSets.length) continue;

      const effectiveSets = workingSets.filter(s => {
        const rpe = actualRpe(s);
        return rpe === null || rpe >= 6;
      });
      const count = effectiveSets.length;
      if (!count) continue;

      const rpeValues = effectiveSets.map(actualRpe).filter((v): v is number => v !== null);
      const rpeSum = rpeValues.reduce((sum, v) => sum + v, 0);

      for (const muscle of exercise.primaryMuscles) {
        const bucket = accum.get(muscle);
        if (!bucket) continue;
        if (time >= cutoffMs) bucket.directSets += count;
        const local = perMuscleThisSession.get(muscle) ?? { sets: 0, rpeSum: 0, rpeCount: 0 };
        local.sets += count;
        local.rpeSum += rpeSum;
        local.rpeCount += rpeValues.length;
        perMuscleThisSession.set(muscle, local);
      }

      for (const muscle of exercise.secondaryMuscles) {
        const bucket = accum.get(muscle);
        if (!bucket) continue;
        if (time >= cutoffMs) bucket.indirectSets += count;
        const local = perMuscleThisSession.get(muscle) ?? { sets: 0, rpeSum: 0, rpeCount: 0 };
        local.sets += count * 0.5;
        local.rpeSum += rpeSum * 0.5;
        local.rpeCount += rpeValues.length * 0.5;
        perMuscleThisSession.set(muscle, local);
      }
    }

    for (const [muscle, local] of perMuscleThisSession.entries()) {
      const bucket = accum.get(muscle);
      if (!bucket) continue;
      if (bucket.lastTrainedAt === null || time > bucket.lastTrainedAt) {
        bucket.lastTrainedAt = time;
        bucket.lastSessionSets = local.sets;
        bucket.lastRpeSum = local.rpeSum;
        bucket.lastRpeCount = local.rpeCount;
      }
    }
  }

  const result = {} as Record<MuscleTarget, MuscleRecoveryStat>;
  for (const muscle of ALL_MUSCLE_TARGETS) {
    const bucket = accum.get(muscle)!;
    const weeklySets = Math.round((bucket.directSets + bucket.indirectSets * 0.5) * 10) / 10;
    const lastSessionRpe = bucket.lastRpeCount > 0
      ? Math.round((bucket.lastRpeSum / bucket.lastRpeCount) * 10) / 10
      : null;
    const recoveryWindowHours = getRecoveryWindowHours(muscle, lastSessionRpe, bucket.lastSessionSets);
    const hoursSinceLast = bucket.lastTrainedAt !== null
      ? Math.max(0, Math.round(((nowMs - bucket.lastTrainedAt) / HOUR_MS) * 10) / 10)
      : null;
    const recoveryPercent = hoursSinceLast === null
      ? 100
      : Math.min(100, Math.max(0, Math.round((hoursSinceLast / recoveryWindowHours) * 100)));

    result[muscle] = {
      muscle,
      weeklySets,
      directSets: bucket.directSets,
      indirectSets: bucket.indirectSets,
      volumeTier: getVolumeTier(weeklySets),
      recoveryPercent,
      recoveryWindowHours,
      lastTrainedAt: bucket.lastTrainedAt,
      lastSessionRpe,
      hoursSinceLast,
    };
  }

  return result;
}

/** Maps a recovery stat to a hex color for the 3D anatomy heatmap. */
export function getRecoveryHeatColor(recoveryPercent: number): string {
  if (recoveryPercent >= 85) return '#22c55e'; // ready
  if (recoveryPercent >= 60) return '#eab308'; // recovering
  if (recoveryPercent >= 30) return '#f97316'; // fatigued
  return '#ef4444'; // fresh fatigue
}

/** Maps a weekly fractional volume tier to a hex color for the 3D anatomy heatmap. */
export function getVolumeHeatColor(tier: VolumeTier): string {
  switch (tier) {
    case 'low': return '#94a3b8';
    case 'high_efficiency': return '#86efac';
    case 'optimal': return '#16a34a';
    case 'high_volume': return '#f97316';
    case 'overreach': return '#ef4444';
  }
}
