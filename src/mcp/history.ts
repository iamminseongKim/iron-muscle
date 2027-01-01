import type { WorkoutSession } from '../types/workout';
import { actualRpe } from '../utils/adaptiveTraining';
import { calculate1RM, isAssistedExercise, KG_TO_LBS } from '../utils/calculations';
import { resolveRecordedExercise } from '../utils/exerciseResolver';
import { sameBrand } from '../utils/machineMatch';

const tenth = (value: number) => Math.round(value * 10) / 10;

/**
 * `sessions` are finished workouts, newest first. Records cover all of them, the list only the latest `limit`.
 * With a brand or a machine, everything but `machines` covers only that.
 */
export function exerciseHistory(sessions: WorkoutSession[], exerciseId: string, limit: number, brand?: string, configId?: string) {
  type Best = { sessionId: string; date: string; weightKg: number; reps: number; rpe: number | null; estimated1RmKg: number | null; machineBrand: string | null; weightUnit: string };
  type Machine = { machineBrand: string | null; weightUnit: string; loadType: string | null; sessions: number; lastDate: string; machineConfigIds: string[] };
  const machines = new Map<string, Machine>();
  let heaviest: Best | null = null, strongest: Best | null = null, assisted = false;

  const all = sessions.flatMap(session => {
    let top: Best | null = null, best: Best | null = null;
    const performed = session.exercises.filter(item => item.exerciseId === exerciseId && item.sets.some(set => set.completed && set.reps > 0));
    const counted = new Set<string>();
    for (const item of performed) {
      const machine = { machineBrand: item.machineBrand || null, weightUnit: item.weightUnit || session.weightUnit || 'kg', loadType: item.loadType || null };
      const key = JSON.stringify(machine);
      const known = machines.get(key) || { ...machine, sessions: 0, lastDate: session.date, machineConfigIds: [] };
      machines.set(key, known);
      if (item.machineConfigId && !known.machineConfigIds.includes(item.machineConfigId)) known.machineConfigIds.push(item.machineConfigId);
      if (counted.has(key)) continue;
      counted.add(key);
      known.sessions += 1;
    }
    const exercises = performed.filter(item => (brand === undefined || sameBrand(item.machineBrand, brand)) && (configId === undefined || item.machineConfigId === configId)).map(exercise => {
      const unit = exercise.weightUnit || session.weightUnit || 'kg';
      assisted ||= isAssistedExercise(resolveRecordedExercise(exercise));
      return {
        exerciseItemId: exercise.id, equipmentType: exercise.equipmentType, loadType: exercise.loadType ?? null, machineBrand: exercise.machineBrand || null, machineConfigId: exercise.machineConfigId ?? null, machineSetting: exercise.machineSetting ?? null, weightUnit: unit,
        sets: exercise.sets.filter(set => set.completed && set.reps > 0).map(set => {
          const weightKg = unit === 'lbs' ? set.weight / KG_TO_LBS : set.weight;
          const rpe = actualRpe(set);
          const estimate = calculate1RM(weightKg, set.reps, rpe) || null;
          const entry: Best = { sessionId: session.id, date: session.date, weightKg: tenth(weightKg), reps: set.reps, rpe, estimated1RmKg: estimate, machineBrand: exercise.machineBrand || null, weightUnit: unit };
          if (set.setType !== 'WARMUP' && set.setType !== 'ACTIVATION') {
            // Assistance is stored as a negative weight, so less help also counts as heavier.
            if (!top || entry.weightKg > top.weightKg || (entry.weightKg === top.weightKg && entry.reps > top.reps)) top = entry;
            if (estimate && estimate > (best?.estimated1RmKg ?? 0)) best = entry;
          }
          return { setId: set.id, setNumber: set.setNumber, setType: set.setType, side: set.side, weight: set.weight, reps: set.reps, rpe, tempo: set.tempoSource === 'recorded' ? set.tempo : undefined, estimated1RmKg: estimate };
        }),
      };
    });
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
    machines: [...machines.values()],
    ...(assisted ? { assisted: 'Negative weights are assistance; closer to 0 is harder.' } : {}),
    personalRecords: { heaviestSet: heaviest as Best | null, bestEstimated1Rm: strongest as Best | null },
    estimated1RmTrend: { changeKg: trend.length > 1 ? tenth(trend[trend.length - 1].estimated1RmKg - trend[0].estimated1RmKg) : null, points: trend },
    sessions: recent,
  };
}
