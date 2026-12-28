import type { WorkoutSession } from '../types/workout';
import { actualRpe } from '../utils/adaptiveTraining';
import { calculate1RM, isAssistedExercise, KG_TO_LBS } from '../utils/calculations';
import { resolveRecordedExercise } from '../utils/exerciseResolver';

const tenth = (value: number) => Math.round(value * 10) / 10;

/** `sessions` are finished workouts, newest first. Records cover all of them, the list only the latest `limit`. */
export function exerciseHistory(sessions: WorkoutSession[], exerciseId: string, limit: number) {
  type Best = { sessionId: string; date: string; weightKg: number; reps: number; rpe: number | null; estimated1RmKg: number | null };
  let heaviest: Best | null = null, strongest: Best | null = null, assisted = false;

  const all = sessions.flatMap(session => {
    let top: Best | null = null, best: Best | null = null;
    const exercises = session.exercises.filter(item => item.exerciseId === exerciseId).map(exercise => {
      const unit = exercise.weightUnit || session.weightUnit || 'kg';
      assisted ||= isAssistedExercise(resolveRecordedExercise(exercise));
      return {
        exerciseItemId: exercise.id, equipmentType: exercise.equipmentType, machineBrand: exercise.machineBrand, machineSetting: exercise.machineSetting, weightUnit: unit,
        sets: exercise.sets.filter(set => set.completed && set.reps > 0).map(set => {
          const weightKg = unit === 'lbs' ? set.weight / KG_TO_LBS : set.weight;
          const rpe = actualRpe(set);
          const estimate = calculate1RM(weightKg, set.reps, rpe) || null;
          const entry: Best = { sessionId: session.id, date: session.date, weightKg: tenth(weightKg), reps: set.reps, rpe, estimated1RmKg: estimate };
          if (set.setType !== 'WARMUP' && set.setType !== 'ACTIVATION') {
            // Assistance is stored as a negative weight, so less help also counts as heavier.
            if (!top || entry.weightKg > top.weightKg || (entry.weightKg === top.weightKg && entry.reps > top.reps)) top = entry;
            if (estimate && estimate > (best?.estimated1RmKg ?? 0)) best = entry;
          }
          return { setId: set.id, setNumber: set.setNumber, setType: set.setType, side: set.side, weight: set.weight, reps: set.reps, rpe, tempo: set.tempoSource === 'recorded' ? set.tempo : undefined, estimated1RmKg: estimate };
        }),
      };
    }).filter(item => item.sets.length);
    if (!exercises.length) return [];
    // Sessions run newest first, so an equal older set takes the record: that is when it was first reached.
    const [t, b] = [top as Best | null, best as Best | null];
    if (t && (!heaviest || t.weightKg > heaviest.weightKg || (t.weightKg === heaviest.weightKg && t.reps >= heaviest.reps))) heaviest = t;
    if (b && (!strongest || b.estimated1RmKg! >= strongest.estimated1RmKg!)) strongest = b;
    return [{ sessionId: session.id, date: session.date, title: session.title, topSet: t && { weightKg: t.weightKg, reps: t.reps, rpe: t.rpe }, estimated1RmKg: b?.estimated1RmKg ?? null, exercises }];
  });

  const recent = all.slice(0, limit);
  const trend = recent.filter(item => item.estimated1RmKg !== null).reverse().map(item => ({ date: item.date, estimated1RmKg: item.estimated1RmKg! }));
  return {
    totalSessions: all.length,
    ...(assisted ? { assisted: 'Negative weights are assistance; closer to 0 is harder.' } : {}),
    personalRecords: { heaviestSet: heaviest as Best | null, bestEstimated1Rm: strongest as Best | null },
    estimated1RmTrend: { changeKg: trend.length > 1 ? tenth(trend[trend.length - 1].estimated1RmKg - trend[0].estimated1RmKg) : null, points: trend },
    sessions: recent,
  };
}
