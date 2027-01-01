import { flag, list, number, oneOf, string } from './schema';
import type { McpToolDefinition } from './types';

/**
 * Tools that act on the live app. The server relays each call to the phone, which holds the original data,
 * and returns what the phone answered. They exist only when the store can reach an app.
 */
const EQUIPMENT = ['smith', 'barbell', 'dumbbell', 'machine', 'cable', 'bodyweight', 'other'];
const LOAD = ['plate-loaded', 'pin-loaded', 'barbell', 'dumbbell', 'cable', 'bodyweight', 'other'];
const CATEGORY = ['chest', 'back', 'legs', 'shoulders', 'arms', 'core', 'fullbody'];
const tempo = { type: 'object', description: 'Seconds per phase.', properties: { eccentric: number('0-30'), pause: number('0-30'), concentric: number('0-30') }, required: ['eccentric', 'pause', 'concentric'] };

const workoutId = string('A finished workout to edit (id from list_workouts). Omit for the workout in progress.');
const exerciseItemId = string('exercises[].id inside the workout. This is not the catalog exerciseId.');
const changedOnly = flag('Return only the exercises this changed (changedExercises) instead of the whole workout. Use it to keep the answer short.');
const setId = string('exercises[].sets[].id inside the workout.');
const plan = { type: 'object', description: 'One workout in the format from get_workout_import_guide. Use exerciseId values from search_exercises.' };
const exercises = list({ type: 'object' }, 'Exercises in the get_workout_import_guide format (exerciseId, sets, reps, weight, weightUnit, restSeconds, machineBrand, groupId, ...).');
const groups = list({ type: 'object', properties: { id: { type: 'string' }, type: { type: 'string', enum: ['superset', 'compound', 'giant'] }, restSeconds: { type: 'integer', minimum: 0, maximum: 3600 } }, required: ['id', 'type'] }, 'Groups that exercises[].groupId refers to. restSeconds is the rest after each round.');

const setFields = {
  weight: number('In the exercise’s own weight unit.', -2000, 2000),
  reps: { type: 'integer', minimum: 0, maximum: 1000 },
  rpe: { type: ['number', 'null'], description: 'Performed RPE, 6-10 in 0.5 steps.' },
  tempo: { ...tempo, description: 'Seconds per phase. Target tempo of a set that is not completed, performed tempo of a completed one.' },
  plannedTempo: { ...tempo, description: 'Target tempo, whether or not the set is completed.' },
  comment: string('Note on the performed set.'),
  side: oneOf(['left', 'right', 'both'], 'Recorded side.'),
  setType: oneOf(['WARMUP', 'ACTIVATION', 'WORKING', 'TOP_SET', 'BACK_OFF', 'DROP_SET', 'UNSPECIFIED'], 'Set type.'),
  restSeconds: number('Rest actually taken before this set.', 0, 3600),
  plannedRestSeconds: number('Recommended rest after this set.', 0, 3600),
  targetRpe: number('Planned RPE.', 6, 10),
  targetRir: number('Planned reps in reserve.', 0, 10),
  plannedNotes: string('Planned cue for this set.'),
  failureType: oneOf(['NONE', 'TECHNICAL', 'MUSCULAR', 'OTHER', 'UNKNOWN'], 'How the set ended.'),
  assistedReps: { type: 'integer', minimum: 0, maximum: 1000 },
  stimulusFeedback: number('1-5', 1, 5),
  painFeedback: { type: 'object', properties: { location: { type: 'string' }, intensity: number('0-10', 0, 10) }, required: ['location', 'intensity'] },
  dropSegments: list({ type: 'object', properties: { weight: { type: 'number' }, reps: { type: 'integer' } }, required: ['weight', 'reps'] }, 'Drop set segments.'),
};
const sessionFields = {
  title: string('Workout title.'),
  notes: string('Workout notes.'),
  conditionEmoji: string('Condition: 🔥 💪 🥱 🤕 🚀 ⚡'),
  isDeload: flag('Deload session.'),
  programId: string('Program id.'),
  programWeek: { type: 'integer', minimum: 1, maximum: 1000 },
  trainingPhase: oneOf(['RECOVERY', 'HYPERTROPHY', 'STRENGTH', 'DELOAD'], 'Training phase.'),
  sessionGoal: string('Session goal.'),
  checkIn: { type: 'object', description: 'sleepHours, sleepQuality 1-5, hoursAwake, energy 1-5, fatigue 1-5, soreness, jointPain, preWorkoutMeal, notes.' },
};

type Kind = 'read' | 'change' | 'delete';
function tool(kind: Kind, name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []): McpToolDefinition {
  return {
    name, description,
    annotations: { readOnlyHint: kind === 'read', destructiveHint: kind === 'delete', idempotentHint: kind === 'read', openWorldHint: false },
    inputSchema: { type: 'object', properties, ...(required.length ? { required } : {}) },
  };
}

export const CONTROL_TOOLS: McpToolDefinition[] = [
  // Workout in progress
  tool('change', 'start_workout', 'Start a workout in the app now. Give one of plan, routineId, or repeatWorkoutId, or none for an empty workout. Fails if a workout is already in progress.', {
    plan, routineId: string('Saved routine id from list_routines.'), repeatWorkoutId: string('Finished workout to repeat.'),
    targetPartIds: list({ type: 'string', enum: ['chest', 'back', 'legs', 'shoulders', 'biceps', 'triceps', 'core', 'fullbody'] }, 'Target body parts.'), ...sessionFields,
  }),
  tool('change', 'finish_workout', 'Finish the workout in progress and save it to history. Sets that were not completed stay marked as incomplete.', { notes: sessionFields.notes }),
  tool('delete', 'cancel_workout', 'Stop the workout in progress without saving it to history. It stays in the trash for 30 days.'),
  tool('change', 'pause_workout', 'Pause the workout clock. The app shows its lock screen until the workout resumes.'),
  tool('change', 'resume_workout', 'Resume a paused workout.'),
  tool('change', 'start_set', 'Mark a set as started. It must be the next incomplete set of its exercise.', { setId, changedOnly }, ['setId']),
  tool('change', 'complete_set', 'Mark a set as completed, optionally recording what was performed, and start the rest timer. In a group the timer starts after the last exercise of the round; before that the result has nextInRound. During a workout ask for RPE and tempo at most; the rest can wait for save_session_feedback.', { setId, ...setFields, startRestTimer: flag('Default true.'), changedOnly }, ['setId']),
  tool('change', 'undo_set', 'Return a started or completed set to not started.', { setId, changedOnly }, ['setId']),
  tool('change', 'replace_exercise', 'Replace the remaining sets of an exercise in the current workout with another exercise. Completed sets stay with the original.', {
    exerciseItemId, exerciseId: string('Catalog exercise id.'), equipmentType: oneOf(EQUIPMENT, 'Equipment.'), loadType: oneOf(LOAD, 'Load type.'), weightUnit: oneOf(['kg', 'lbs'], 'Unit.'), reason: string('Reason.'),
  }, ['exerciseItemId', 'exerciseId']),
  tool('change', 'start_rest_timer', 'Open the rest timer after the most recently completed set.', { seconds: number('Default: the planned rest of that set.', 1, 3600) }),
  tool('change', 'stop_rest_timer', 'Close the rest timer.'),

  // Current or finished workout
  tool('change', 'update_workout', 'Change workout details. date, startTime, and durationMinutes apply to finished workouts only.', {
    workoutId, ...sessionFields, date: string('YYYY-MM-DD'), startTime: string('ISO 8601 date and time.'), durationMinutes: number('Duration.', 0, 1440),
  }),
  tool('change', 'add_exercises', 'Add exercises to a workout. In a finished workout the sets are recorded as completed.', { workoutId, exercises, groups, changedOnly }, ['exercises']),
  tool('change', 'update_exercise', 'Change an exercise inside a workout. Changing weightUnit converts its weights. Send null to clear a field.', {
    workoutId, exerciseItemId, notes: string('Exercise notes.'), weightUnit: oneOf(['kg', 'lbs'], 'Unit.'), executionMode: oneOf(['bilateral', 'unilateral', 'alternating'], 'How sides are recorded.'),
    loadType: oneOf(LOAD, 'Load type.'), machineBrand: string('Only if the user named it.'), machineSetting: string('Seat, pad, or pin setting.'), machineConfigId: string('gymId:configId from get_gym_profile.'), weightIncrement: number('Weight step.', 0.01, 100),
    feedback: { type: 'object', description: 'stimulus 1-5, fatigue 1-5, compensation, painLocation, painIntensity 0-10, notes.' }, changedOnly,
  }, ['exerciseItemId']),
  tool('delete', 'remove_exercise', 'Remove an exercise from a workout. It stays in the trash for 30 days.', { workoutId, exerciseItemId }, ['exerciseItemId']),
  tool('change', 'reorder_exercise', 'Move an exercise before or after another one. Grouped exercises move together.', { workoutId, exerciseItemId, targetExerciseItemId: string('Exercise to move next to.'), placement: oneOf(['before', 'after'], 'Default before.') }, ['exerciseItemId', 'targetExerciseItemId']),
  tool('change', 'group_exercises', 'Link two or more exercises as a superset, compound set, or giant set.', { workoutId, exerciseItemIds: list({ type: 'string' }, 'exercises[].id values. They are grouped in workout order and moved next to each other.'), groupType: oneOf(['superset', 'compound', 'giant'], 'Group type.') }, ['exerciseItemIds', 'groupType']),
  tool('change', 'ungroup_exercise', 'Take an exercise out of its group.', { workoutId, exerciseItemId }, ['exerciseItemId']),
  tool('change', 'add_sets', 'Add sets to an exercise. Missing weight, reps, side, and rest follow the adjacent set; send targetRpe and tempo for each set that has them. Optionally pass beforeSetId or afterSetId to insert in place (cannot insert before completed or active sets). In a finished workout the sets are recorded as completed.', { workoutId, exerciseItemId, beforeSetId: string('Insert before this set ID.'), afterSetId: string('Insert after this set ID.'), sets: list({ type: 'object', properties: setFields }, 'One object per set.'), changedOnly }, ['exerciseItemId', 'sets']),
  tool('change', 'reorder_sets', 'Reorder pending sets inside an exercise. Completed or active sets must stay at their original positions.', { workoutId, exerciseItemId, setIds: list({ type: 'string' }, 'All set IDs of the exercise in the new order.'), changedOnly }, ['exerciseItemId', 'setIds']),
  tool('change', 'update_set', 'Change recorded or planned values of a set without changing whether it is completed. Send null to clear a field.', { workoutId, setId, ...setFields, changedOnly }, ['setId']),
  tool('delete', 'remove_set', 'Remove a set. It stays in the trash for 30 days.', { workoutId, setId, changedOnly }, ['setId']),

  // History
  tool('change', 'log_workout', 'Record a workout the user already did, without starting it. All sets are saved as completed.', {
    plan, date: string('YYYY-MM-DD, not in the future.'), startTime: string('Local time HH:MM. Default 12:00.'), durationMinutes: number('Duration.', 0, 1440), ...sessionFields,
  }, ['plan', 'date']),
  tool('change', 'merge_workouts', 'Merge finished workouts from the same day into one. This cannot be undone.', { workoutIds: list({ type: 'string' }, 'Two or more workout ids.') }, ['workoutIds']),
  tool('delete', 'delete_workouts', 'Delete finished workouts. They stay in the trash for 30 days. all: true also stops the workout in progress.', { workoutIds: list({ type: 'string' }, 'Workout ids.'), all: flag('Delete every workout. Only when the user clearly asked for it.') }),

  // Exercises, routines, equipment
  tool('change', 'save_custom_exercise', 'Register a custom exercise, or update one when exerciseId is given. Search first to avoid duplicates. Name it by movement, without a brand.', {
    exerciseId: string('Existing custom exercise to update.'), name: string('Name.'), nameEn: string('English name.'), category: oneOf(CATEGORY, 'Body part.'),
    primaryMuscles: list({ type: 'string' }, 'Muscle ids from get_workout_import_guide.'), secondaryMuscles: list({ type: 'string' }, 'Muscle ids.'), equipment: oneOf(EQUIPMENT, 'Equipment.'), loadType: oneOf(LOAD, 'Load type for machines.'),
  }),
  tool('delete', 'delete_custom_exercise', 'Delete a custom exercise from the catalog. Past workouts keep its name. This cannot be undone.', { exerciseId: string('Custom exercise id.') }, ['exerciseId']),
  tool('change', 'save_routine', 'Save a reusable routine from a plan or an existing workout. Give routineId to overwrite one.', { name: string('Routine name.'), plan, workoutId: string('Workout to copy.'), routineId: string('Routine to overwrite.') }, ['name']),
  tool('change', 'update_routine', 'Change a saved routine and keep its id. Read it with get_routine first: exercises replaces the whole list, so send every exercise that should remain.', {
    routineId: string('Routine id from list_routines.'), name: string('New name.'), groups: { ...groups, description: 'Send with exercises to set the groups through exercises[].groupId. Without it, group and groupType apply.' },
    exercises: list({ type: 'object', properties: {
      exerciseId: string('Catalog exercise id.'), name: string('Default: the catalog name.'), equipment: oneOf(EQUIPMENT, 'Default: from the catalog.'), mode: oneOf(['bilateral', 'unilateral', 'alternating'], 'Default bilateral.'), weightUnit: oneOf(['kg', 'lbs'], 'Unit of plannedWeight.'),
      group: { type: 'integer', minimum: 0, maximum: 49, description: 'Same number for exercises done as one group.' }, groupType: oneOf(['superset', 'compound', 'giant'], 'Required with group.'), groupId: string('An id in groups. Used only when groups is sent.'),
      sets: list({ type: 'object', properties: {
        reps: { type: 'integer', minimum: 0, maximum: 1000 }, rest: { type: 'integer', minimum: 0, maximum: 3600, description: 'Seconds. Default 90.' }, side: oneOf(['left', 'right', 'both'], 'Default both.'), plannedWeight: number('Planned weight.', -2000, 2000), plannedReps: { type: 'integer', minimum: 0, maximum: 1000 },
        targetRpe: number('6-10 in 0.5 steps.', 6, 10), targetRir: number('Reps in reserve.', 0, 10), plannedRepRange: { type: 'object', properties: { min: { type: 'integer' }, max: { type: 'integer' } }, required: ['min', 'max'] }, plannedTempo: tempo, plannedSetType: setFields.setType, plannedNotes: string('Cue.'),
      }, required: ['reps'] }, '1-50 sets.'),
    }, required: ['exerciseId', 'sets'] }, 'The full new list, in the format of get_routine.'),
  }, ['routineId']),
  tool('delete', 'delete_routine', 'Delete a saved routine. This cannot be undone.', { routineId: string('Routine id.') }, ['routineId']),
  tool('change', 'save_gym', 'Add a gym (up to 3), or update one when gymId is given.', { gymId: string('Gym to update.'), name: string('Gym name.'), includeFreeWeights: flag('Has barbells and dumbbells.'), activate: flag('Use this gym now.') }),
  tool('delete', 'delete_gym', 'Delete a gym and its equipment. This cannot be undone. The last gym cannot be deleted.', { gymId: string('Gym id.') }, ['gymId']),
  tool('change', 'set_gym_equipment', 'Replace the machines saved for one exercise, or for all smith or cable work. An empty list removes them.', {
    gymId: string('Default: the gym in use.'), exerciseId: string('Catalog exercise id.'), shared: oneOf(['smith', 'cable'], 'Use instead of exerciseId.'),
    configs: list({ type: 'object', properties: { id: { type: 'string' }, brand: { type: 'string' }, loadType: { type: 'string', enum: LOAD }, weightUnit: { type: 'string', enum: ['kg', 'lbs'] }, machineSetting: { type: 'string' } } }, 'Machines. Keep the id of existing ones.'),
  }, ['configs']),

  // App
  tool('read', 'get_settings', 'Read the app settings that update_settings can change.'),
  tool('change', 'update_settings', 'Change app settings.', {
    weightUnit: oneOf(['kg', 'lbs'], 'Unit for statistics.'), theme: oneOf(['light', 'dark'], 'Theme.'), accent: oneOf(['blue', 'green', 'purple'], 'Accent color.'), language: oneOf(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es', 'fr', 'de'], 'Language.'),
    sound: flag('Workout sounds.'), vibration: flag('Vibration.'), keepAwake: flag('Keep the screen on during workouts.'), feedback: flag('Ask for feedback after sets.'), detailedFeedback: flag('Detailed feedback.'), suggestions: flag('Suggest the next set.'),
    bodyWeightKg: number('Record the user’s body weight. It is never returned.', 1, 500),
  }),
  tool('change', 'open_screen', 'Show a screen in the app.', { screen: oneOf(['workout', 'explore', 'history', 'analytics', 'my'], 'Screen.') }, ['screen']),
  tool('read', 'list_trash', 'List deleted workouts, exercises, and sets that can be restored.'),
  tool('change', 'restore_trash', 'Restore items from the trash.', { ids: list({ type: 'string' }, 'Ids from list_trash.') }, ['ids']),
  tool('delete', 'empty_trash', 'Permanently delete trash items. This cannot be undone.', { ids: list({ type: 'string' }, 'Ids from list_trash.'), all: flag('Delete everything in the trash.') }),
];

export const CONTROL_STATUS_TOOLS: McpToolDefinition[] = [
  tool('read', 'get_command_status', 'Check an app command that was still waiting for the phone.', { commandId: string('commandId from the earlier result.') }, ['commandId']),
  tool('change', 'cancel_command', 'Cancel an app command that the phone has not run yet.', { commandId: string('commandId from the earlier result.') }, ['commandId']),
];
