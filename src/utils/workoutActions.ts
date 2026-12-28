import { flushWorkoutExports } from '../services/health/healthService';
import { enqueueWorkout, loadHealthPreferences } from '../services/health/healthStore';
import type { WeightUnit, WorkoutSession } from '../types/workout';
import { calculateAverageRPE } from './calculations';
import { WORKOUT_FINISHED } from './workoutEvents';
import { completeWorkoutSession, loadActiveSession, saveActiveSession } from './storage';

export { WORKOUT_FINISHED };
export const REST_TIMER_REQUEST = 'iron_rest_timer_request';
export const APP_PREFERENCES_REQUEST = 'iron_app_preferences_request';

export interface FinishedWorkout { session: WorkoutSession; history: WorkoutSession[]; health: 'none' | 'queued' | 'failed' }
export interface RestTimerRequest {
  exerciseName: string; exerciseId: string; setId: string; setNumber: number; isLastSetOfExercise: boolean;
  initialSeconds: number; initialElapsedSeconds: number;
}
export interface AppPreferences {
  weightUnit?: WeightUnit; theme?: 'light' | 'dark'; accent?: 'blue' | 'green' | 'purple';
  screen?: 'workout' | 'history' | 'analytics' | 'explore' | 'my';
}

export function startSession(next: WorkoutSession): WorkoutSession {
  // Read the raw value: a damaged workout must not be overwritten.
  if (localStorage.getItem('iron_active_session_v1') !== null) throw new Error('먼저 진행 중인 운동을 완료하거나 취소하세요.');
  const session = { ...next, bodyWeight: loadHealthPreferences().weight?.kg };
  saveActiveSession(session);
  if (loadActiveSession()?.id !== session.id) throw new Error('운동을 저장하지 못했습니다. 저장 공간을 확인하고 다시 시도하세요.');
  return session;
}

export function setWorkoutPaused(paused: boolean, now = new Date()): void {
  const current = loadActiveSession();
  if (!current || Boolean(current.pausedAt) === paused) return;
  if (paused) { saveActiveSession({ ...current, pausedAt: now.toISOString() }); return; }
  const pausedSeconds = (current.pausedSeconds || 0) + Math.max(0, (now.getTime() - Date.parse(current.pausedAt!)) / 1000);
  saveActiveSession({ ...current, pausedAt: undefined, pausedSeconds });
}

/** Saves the workout in progress to history. Throws without changing anything when storage fails. */
export function finishActiveWorkout(now = new Date()): FinishedWorkout {
  const current = loadActiveSession();
  if (!current) throw new Error('진행 중인 운동이 없습니다.');
  const session: WorkoutSession = { ...current, completed: true, endTime: now.toISOString(), overallRpe: calculateAverageRPE(current) || undefined };
  const history = completeWorkoutSession(session);
  let health: FinishedWorkout['health'] = 'none';
  try {
    if (enqueueWorkout(session)) {
      health = 'queued';
      void flushWorkoutExports().catch(() => {});
    }
  } catch { health = 'failed'; }
  const detail = { session, history, health };
  window.dispatchEvent(new CustomEvent<FinishedWorkout>(WORKOUT_FINISHED, { detail }));
  return detail;
}
