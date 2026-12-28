import type { FailureType, WorkoutExercise, WorkoutSession, WorkoutSet } from '../types/workout';
import { completeWorkoutSet, startWorkoutSet } from './adaptiveTraining';

export interface RoundItem { exercise: WorkoutExercise; set: WorkoutSet }
export interface GroupRound { number: number; items: RoundItem[] }
export interface RoundSurvey { rpe: number | null; stimulusFeedback?: number; failureType: FailureType; comment: string }

/** An exercise swapped in mid-workout keeps its set numbers, so its first set can belong to a later round. */
const roundNumber = (exercise: WorkoutExercise, index: number) => Math.max(1, exercise.sets[0]?.setNumber || 1) + index;

export function groupRounds(exercises: WorkoutExercise[], groupId: string): GroupRound[] {
  const rounds = new Map<number, RoundItem[]>();
  for (const exercise of exercises) {
    if (exercise.groupId !== groupId) continue;
    exercise.sets.forEach((set, index) => {
      const number = roundNumber(exercise, index);
      rounds.set(number, [...(rounds.get(number) || []), { exercise, set }]);
    });
  }
  return [...rounds].sort(([a], [b]) => a - b).map(([number, items]) => ({ number, items }));
}

export const currentRound = (rounds: GroupRound[]) => rounds.find(round => round.items.some(item => !item.set.completed));

export type AfterSet =
  | { kind: 'none' }
  /** Another exercise of the group is still due, so there is no rest yet. */
  | { kind: 'next'; exerciseId: string; setId: string }
  /** `last` means the exercise, or its whole group, is done. */
  | { kind: 'rest'; last: boolean };

export function afterSet(session: WorkoutSession, exerciseId: string, setId: string): AfterSet {
  const exercise = session.exercises.find(item => item.id === exerciseId);
  if (!exercise?.sets.find(set => set.id === setId)?.completed) return { kind: 'none' };
  if (!exercise.groupId) return { kind: 'rest', last: exercise.sets.every(set => set.completed) };
  const rounds = groupRounds(session.exercises, exercise.groupId);
  const number = rounds.find(round => round.items.some(item => item.set.id === setId))!.number;
  const members = session.exercises.filter(item => item.groupId === exercise.groupId);
  const position = members.indexOf(exercise);
  // Members are taken in turn. One that fell behind in an earlier round is due as well.
  for (const member of [...members.slice(position + 1), ...members.slice(0, position)]) {
    const index = member.sets.findIndex(set => !set.completed);
    if (index >= 0 && roundNumber(member, index) <= number) return { kind: 'next', exerciseId: member.id, setId: member.sets[index].id };
  }
  return { kind: 'rest', last: !currentRound(rounds) };
}

/** Completes the open sets of one round. Sets that were already completed keep their record. */
export function completeRound(
  session: WorkoutSession, groupId: string, round: number,
  values: Record<string, { weight: number; reps: number }>, survey: RoundSurvey | null, startedAt: Date, now = new Date()
): { session: WorkoutSession; exerciseId: string; setId: string } | null {
  const open = groupRounds(session.exercises, groupId).find(item => item.number === round)?.items.filter(item => !item.set.completed) || [];
  if (!open.length) return null;
  const ids = new Set(open.map(item => item.set.id));
  // Opening the round ended the rest, which is recorded on its first set.
  const started = open.some(item => item.set.startedAt) ? session : startWorkoutSet(session, open[0].exercise.id, open[0].set.id, startedAt);
  const comment = survey?.comment.trim();
  const last = open[open.length - 1];
  return {
    exerciseId: last.exercise.id, setId: last.set.id,
    session: { ...started, exercises: started.exercises.map(exercise => ({ ...exercise, sets: exercise.sets.map(set => {
      if (!ids.has(set.id)) return set;
      const value = values[set.id] || { weight: set.weight, reps: set.reps };
      return {
        ...completeWorkoutSet({
          ...set, ...value, weightNeedsConfirmation: false,
          ...(set.dropSegments?.length ? { dropSegments: [{ ...set.dropSegments[0], ...value }, ...set.dropSegments.slice(1)] } : {}),
          ...(survey ? {
            legacyRpe: set.provenance !== 'recorded' && set.rpeSource !== 'recorded' ? set.legacyRpe ?? set.rpe : set.legacyRpe,
            rpe: survey.rpe, rpeSource: 'recorded' as const, stimulusFeedback: survey.stimulusFeedback, failureType: survey.failureType,
            ...(comment ? { comment, commentSource: 'recorded' as const } : {}),
          } : {}),
        }, now),
        completionPausedSeconds: session.pausedSeconds || 0,
      };
    }) })) },
  };
}
