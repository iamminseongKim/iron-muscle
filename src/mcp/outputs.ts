import { WEBHOOK_EVENTS } from './webhookTools';
import type { Schema } from './schema';

/**
 * What each tool returns in structuredContent. Clients may reject a result that breaks its schema, and the
 * phone can run another app version than the server, so only fields that are always present are required
 * and extra fields are allowed.
 */
const text: Schema = { type: 'string' }, amount: Schema = { type: 'number' }, count: Schema = { type: 'integer' }, yes: Schema = { type: 'boolean' };
const about = (schema: Schema, description: string): Schema => ({ ...schema, description });
const orNull = (schema: Schema): Schema => ({ ...schema, type: [schema.type, 'null'] });
const object = (properties: Record<string, Schema> = {}, required: string[] = []): Schema => ({ type: 'object', properties, ...(required.length ? { required } : {}) });
const list = (items: Schema): Schema => ({ type: 'array', items });
const pick = (source: Record<string, Schema>, ...keys: string[]) => Object.fromEntries(keys.map(key => [key, source[key]]));

const dataAsOf = about(orNull(text), 'When the app last synced this data.');
const unit = about(text, 'kg or lbs');
const group = object({
  id: about(text, 'Matches exercises[].groupId.'), type: about(orNull(text), 'superset, compound, or giant'), label: orNull(text),
  restSeconds: about(orNull(count), 'Planned rest after each round. null when it differs between exercises.'), exerciseItemIds: list(text),
}, ['id', 'type']);
const tempo = object({ eccentric: amount, pause: amount, concentric: amount });
const set = object({ id: text, setNumber: count, weight: about(amount, 'In the weightUnit of the exercise.'), reps: count, completed: yes, rpe: orNull(amount), targetRpe: amount, tempo: about(tempo, 'Performed.'), plannedTempo: about(tempo, 'Target.'), side: text, setType: text, plannedRestSeconds: amount });
const exercise = object({
  id: about(text, 'exerciseItemId'), exerciseId: text, displayName: text, equipmentType: text, loadType: orNull(text), weightUnit: orNull(unit), executionMode: text,
  machineBrand: text, machineConfigId: text, machineSetting: text, notes: text, groupId: text, groupType: text, groupLabel: text, sets: list(set),
  setCount: about(count, 'In a summary.'), completedSetCount: count, done: about(yes, 'Every set is completed.'),
});
const workout = object({ id: text, title: text, date: text, startTime: text, durationSeconds: amount, completed: yes, notes: text, groups: list(group), exercises: list(exercise) });
const routine = object({
  id: text, name: text, groups: list(group),
  exercises: list(object({ exerciseId: text, name: text, equipment: text, mode: text, weightUnit: unit, group: count, groupId: text, groupType: text, sets: list(object({ reps: count, rest: count, side: text, plannedWeight: amount })) })),
}, ['id', 'name', 'exercises']);
const machine = object({ machineConfigId: text, brand: text, weightUnit: unit, loadType: text, machineSetting: text });
const machineIssue = object({ index: count, name: text, reason: text, message: text, machines: list(machine) });
const gymProfile = about({ type: ['object', 'null'] }, 'gyms[] with machines per exerciseId, and activeGymId.');
const area = list(object({ area: text, intensity: count, level: count }));
const body = object({ date: text, weightKg: amount, skeletalMuscleKg: amount, bodyFatKg: amount, bodyFatPercent: amount, bmi: amount, basalMetabolicRateKcal: amount, visceralFatLevel: amount, segmentalMuscleKg: object(), segmentalFatKg: object(), note: text, updatedAt: text }, ['date']);
const condition = object({ date: text, sleepHours: amount, sleepQuality: count, fatigue: count, soreness: area, jointPain: area, headache: yes, note: text, updatedAt: text }, ['date']);
const feedback = object({ sessionId: text, note: text, stimulus: count, failureTypes: list(text), pain: area, conditionNote: text, exercises: list(object({ exerciseItemId: text })), updatedAt: text });
const best = orNull(object({ sessionId: text, date: text, weightKg: amount, reps: count, rpe: orNull(amount), estimated1RmKg: orNull(amount), machineBrand: orNull(text), weightUnit: unit }));
const webhook = { webhookId: text, url: text, events: list({ type: 'string', enum: WEBHOOK_EVENTS }), secret: about(text, 'Shown once.') };
const draft = {
  draftId: text, title: orNull(text), source: text, createdAt: text,
  status: about({ type: 'string', enum: ['pending', 'applied', 'rejected', 'expired'] }, 'The user’s decision.'),
  delivery: about({ type: 'string', enum: ['queued', 'delivered', 'accepted', 'dismissed', 'expired'] }, 'queued: the app has not fetched it. delivered: waiting in the app.'),
  deliveredAt: orNull(text), resolvedAt: orNull(text), appliedAt: orNull(text), expiresAt: orNull(text),
  sessionId: about(orNull(text), 'Workout started from the draft.'), routineId: about(orNull(text), 'null: a draft starts a workout and is not saved as a routine.'),
};

/** An app command can also answer that it is still waiting for the phone. */
const command = (properties: Record<string, Schema> = {}) => object({
  ...properties, commandId: about(text, 'Present while the phone has not answered. Use get_command_status.'), status: text, appOnline: yes, message: text,
});
const changed = command({ workout, workoutId: about(text, 'With changedOnly.'), changedExercises: about(list(exercise), 'With changedOnly, instead of workout.'), unresolvedMachines: list(machineIssue), note: text, nextInRound: object({ exerciseItemId: text, setId: text }) });
const deleted = command({ deleted: {}, restorable: text });
const gym = command({ gymProfile });
const settings = command({ weightUnit: unit, theme: text, accent: text, language: text, sound: yes, vibration: yes, keepAwake: yes, feedback: yes, detailedFeedback: yes, suggestions: yes });

export const OUTPUT_SCHEMAS: Record<string, Schema> = {
  search_exercises: object({ locale: text, count, exercises: list(object({ id: text, name: text, nameEn: text, category: text, equipment: text, loadType: orNull(text), primaryMuscles: list(text), secondaryMuscles: list(text) }, ['id', 'name'])) }, ['count', 'exercises']),
  list_workouts: object({ dataAsOf, count, workouts: list(object({ id: text, title: text, date: text, completed: yes, durationSeconds: amount, exerciseCount: count, totalSets: count, totalVolumeKg: amount, averageRpe: orNull(amount) }, ['id', 'title', 'date'])) }, ['count', 'workouts']),
  get_workout_detail: { ...workout, properties: { ...workout.properties, summary: object(), feedback: orNull(feedback) }, required: ['id', 'title', 'date', 'exercises', 'groups'] },
  get_progress_summary: object({ dataAsOf, exerciseId: text, displayName: text, sessionCount: count, totalVolumeKg: amount, sessions: list(object({ sessionId: text, date: text, title: text, totalVolumeKg: amount }, ['sessionId', 'date'])) }, ['sessions']),
  get_active_workout: command({ activeSession: orNull({ ...workout, properties: { ...workout.properties, currentExerciseItemId: about(orNull(text), 'In a summary: the only exercise with sets.') } }) }),
  get_gym_profile: object({ gymProfile }, ['gymProfile']),
  list_routines: object({ count, routines: list(routine) }, ['count', 'routines']),
  get_routine: object({ dataAsOf, routine }, ['routine']),
  get_exercise_history: object({
    dataAsOf, exerciseId: text, displayName: text, machineBrand: about(text, 'The brand filter, when one was sent.'), machineConfigId: about(text, 'The machine filter, when one was sent.'), totalSessions: count, assisted: text,
    machines: about(list(object({ machineBrand: orNull(text), weightUnit: unit, loadType: orNull(text), sessions: count, lastDate: text, machineConfigIds: about(list(text), 'Registered machines among them.') }, ['machineBrand', 'weightUnit', 'sessions'])), 'Every machine this exercise was done on, without the filters.'),
    personalRecords: object({ heaviestSet: best, bestEstimated1Rm: best }),
    estimated1RmTrend: object({ changeKg: orNull(amount), points: list(object({ date: text, estimated1RmKg: amount })) }),
    sessions: list(object({
      sessionId: text, date: text, title: text, topSet: orNull(object({ weightKg: amount, reps: count, rpe: orNull(amount) })), estimated1RmKg: orNull(amount),
      exercises: list(object({ exerciseItemId: text, equipmentType: text, loadType: orNull(text), machineBrand: orNull(text), machineConfigId: orNull(text), machineSetting: orNull(text), weightUnit: unit, sets: list(object({ setId: text, setNumber: count, weight: about(amount, 'In weightUnit.'), reps: count, rpe: orNull(amount), estimated1RmKg: orNull(amount) })) }, ['machineBrand', 'weightUnit', 'sets'])),
    }, ['sessionId', 'date', 'exercises'])),
  }, ['exerciseId', 'totalSessions', 'sessions']),
  get_workout_import_guide: object({ guide: about(text, 'Markdown.') }, ['guide']),
  queue_workout_draft: object({
    queued: yes, draftId: text, status: text, title: text, exerciseCount: count, groupCount: count,
    unresolvedExercises: about(list(text), 'Exercises the user has to choose in the app, and "name: reason" for machines that did not match.'),
    unresolvedDetails: list(object({ index: count, name: text, reason: about(text, 'exercise_not_found, no_machine_registered, brand_not_registered, unit_mismatch, load_type_mismatch, or ambiguous_machine'), message: text, machines: list(machine) }, ['index', 'name', 'reason'])),
    ignoredFields: list(text),
  }, ['queued', 'draftId', 'status']),
  get_draft_status: object({ ...draft, count, drafts: about(list(object(draft, ['draftId', 'status'])), 'Without draftId.') }),

  save_body_composition: object({ saved: yes, replaced: yes, record: body, warnings: list(text) }, ['saved', 'record']),
  list_body_composition: object({ count, records: list(body) }, ['count', 'records']),
  get_body_composition_trend: object({ count, changes: object(), points: list(object({ date: text })) }, ['count', 'changes', 'points']),
  save_daily_condition: object({ saved: yes, condition }, ['saved', 'condition']),
  get_daily_condition: object({ condition: orNull(condition), count, conditions: list(condition) }),
  save_session_feedback: object({ saved: yes, feedback }, ['saved', 'feedback']),
  register_webhook: object(webhook, ['webhookId', 'secret']),
  list_webhooks: object({ count, webhooks: list(object({ ...pick(webhook, 'webhookId', 'url', 'events'), lastDelivery: orNull(object()) }, ['webhookId'])) }, ['count', 'webhooks']),
  delete_webhook: object({ deleted: text }, ['deleted']),

  ...Object.fromEntries(['start_workout', 'start_set', 'complete_set', 'undo_set', 'replace_exercise', 'update_workout', 'add_exercises', 'update_exercise', 'remove_exercise', 'reorder_exercise', 'group_exercises', 'ungroup_exercise', 'add_sets', 'reorder_sets', 'update_set', 'remove_set', 'log_workout', 'merge_workouts'].map(name => [name, changed])),
  finish_workout: command({ workoutId: text, title: text, durationSeconds: amount, completedSets: count, incompleteSets: count }),
  cancel_workout: command({ canceled: text, restorable: text }),
  pause_workout: command({ paused: yes }),
  resume_workout: command({ paused: yes }),
  start_rest_timer: command({ started: yes }),
  stop_rest_timer: command({ stopped: yes }),
  delete_workouts: deleted,
  save_custom_exercise: command({ exercise: object({ id: text, name: text }) }),
  delete_custom_exercise: deleted,
  save_routine: command({ routine }),
  update_routine: command({ routine }),
  delete_routine: deleted,
  save_gym: gym,
  delete_gym: gym,
  set_gym_equipment: gym,
  get_settings: settings,
  update_settings: settings,
  open_screen: command({ screen: text }),
  list_trash: command({ items: list(object({ id: text, kind: text, from: text, deletedAt: text, workout: text, date: text, exercise: text, setNumber: count })) }),
  restore_trash: command({ restored: count }),
  empty_trash: deleted,
  get_command_status: command(),
  cancel_command: command(),
};
