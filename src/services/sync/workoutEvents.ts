import type { WorkoutSession } from '../../types/workout';
import { summarizeAdaptiveSession } from '../../utils/adaptiveAnalysis';

export interface WorkoutEvent {
  id: string;
  type: 'workout.finished' | 'workout.canceled';
  workout: { sessionId: string; title: string; date: string; durationSeconds: number; completedSets: number; totalVolumeKg: number; averageRpe: number | null };
}

/** What the server passes on to registered webhooks. */
export function workoutEvent(type: WorkoutEvent['type'], session: WorkoutSession): WorkoutEvent {
  const { totalSets, totalVolume, averageRpe } = summarizeAdaptiveSession(session);
  return {
    id: crypto.randomUUID(), type,
    workout: { sessionId: session.id, title: session.title, date: session.date, durationSeconds: Math.max(0, Math.round(session.durationSeconds || 0)), completedSets: totalSets, totalVolumeKg: totalVolume, averageRpe },
  };
}
