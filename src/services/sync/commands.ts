import { EXERCISES_DATABASE } from '../../data/exercises';
import { MUSCLE_INFO_MAP } from '../../data/muscleMap';
import { displayExercise, getLanguage, setLanguage, t, type Language } from '../../i18n';
import { TARGET_BODY_PARTS, type Category, type EquipmentType, type LoadType, type MuscleTarget, type WeightUnit, type WorkoutExercise, type WorkoutSession, type WorkoutSet } from '../../types/workout';
import { loadAdaptiveSettings, saveAdaptiveSettings, type AdaptiveSettings } from '../../utils/adaptiveSettings';
import { completeWorkoutSet, getSetProgress, recordSetRevision, startWorkoutSet, undoWorkoutSet } from '../../utils/adaptiveTraining';
import { GROUP_TYPES, groupTypeName, linkImportedGroups, parseGroups, parseImportedWorkout, sessionFromImportedWorkout, type ImportedWorkout } from '../../utils/aiRoutineImport';
import { checkSession } from '../../utils/backup';
import { getTodayString } from '../../utils/calendar';
import { buildCustomExercise } from '../../utils/customExercise';
import { getExerciseSearchFields, normalizeSearch } from '../../utils/exerciseSearch';
import { resolveRecordedExercise } from '../../utils/exerciseResolver';
import { addGym, loadGymState, removeGym, saveGymState, sharedEquipmentKey, withGymConfigs, type GymMachineConfig } from '../../utils/gymStorage';
import { matchMachines } from '../../utils/machineMatch';
import { changeExerciseUnit } from '../../utils/gymWorkout';
import { loadRecovery, purgeRecoveryItems, removeAllSessions, removeSession, restoreRecoveryItems, saveReplacementWithRecovery, saveWithRecovery } from '../../utils/recovery';
import { deleteRoutine, loadRoutines, parseRoutine, recipeFromSession, saveRoutine, sessionFromRoutine, type Routine } from '../../utils/routines';
import { mergeDaySessions } from '../../utils/sessionMerge';
import { deleteCustomExercise, loadActiveSession, loadCustomExercises, loadSavedSessions, saveCustomExercise, saveSessions } from '../../utils/storage';
import { APP_PREFERENCES_REQUEST, finishActiveWorkout, REST_TIMER_REQUEST, setWorkoutPaused, startSession, type AppPreferences, type RestTimerRequest } from '../../utils/workoutActions';
import { afterSet, describeGroups, describeRoutine, summarizeActive } from '../../utils/workoutGroups';
import { linkWorkoutExercises, removeWorkoutExercise, reorderWorkoutExercise, repeatWorkout, replaceWorkoutExercise, unlinkWorkoutExercise } from '../../utils/workoutFlow';
import { insertSetsAt, reorderSetsSafe } from '../../utils/setOrder';
import { saveManualWeight } from '../health/healthStore';

type Args = Record<string, unknown>;
type Location = 'active' | 'history';

const fail = (message: string): never => { throw new Error(message); };
const has = (args: Args, key: string) => args[key] !== undefined;
const isRecord = (value: unknown): value is Args => typeof value === 'object' && value !== null && !Array.isArray(value);
function text(args: Args, key: string): string {
  const value = args[key];
  return typeof value === 'string' && value.trim() ? value.trim() : fail(`${key} is required`);
}
function texts(args: Args, key: string): string[] {
  const value = args[key];
  return Array.isArray(value) && value.length && value.every(item => typeof item === 'string') ? [...new Set(value as string[])] : fail(`${key} must be a non-empty list of ids`);
}
function choice<T extends string>(value: unknown, allowed: readonly T[], key: string): T {
  return allowed.includes(value as T) ? value as T : fail(`${key} must be one of: ${allowed.join(', ')}`);
}
function numeric(value: unknown, min: number, max: number, key: string): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : fail(`${key} must be a number from ${min} to ${max}`);
}

const EQUIPMENT: EquipmentType[] = ['smith', 'barbell', 'dumbbell', 'machine', 'cable', 'bodyweight', 'other'];
const LOAD: LoadType[] = ['plate-loaded', 'pin-loaded', 'barbell', 'dumbbell', 'cable', 'bodyweight', 'other'];
const CATEGORIES: Category[] = ['chest', 'back', 'legs', 'shoulders', 'arms', 'core', 'fullbody'];
const UNITS: WeightUnit[] = ['kg', 'lbs'];
const SESSION_FIELDS = ['title', 'notes', 'conditionEmoji', 'isDeload', 'programId', 'programWeek', 'trainingPhase', 'sessionGoal', 'checkIn'];
const EXERCISE_FIELDS = ['notes', 'executionMode', 'loadType', 'machineBrand', 'machineSetting', 'machineConfigId', 'weightIncrement'];
const SET_FIELDS = ['weight', 'reps', 'rpe', 'tempo', 'plannedTempo', 'comment', 'side', 'setType', 'restSeconds', 'plannedRestSeconds', 'targetRpe', 'targetRir', 'plannedNotes', 'failureType', 'assistedReps', 'stimulusFeedback', 'painFeedback', 'dropSegments'];

function catalog() {
  const custom = loadCustomExercises();
  return [...custom, ...EXERCISES_DATABASE.filter(item => !custom.some(entry => entry.id === item.id))];
}
function catalogExercise(id: string) {
  return catalog().find(item => item.id === id) || fail(`Unknown exerciseId: ${id}. Use search_exercises.`);
}

/** Copies only known fields. null clears a field. */
function pick<T extends object>(target: T, args: Args, fields: string[]): T {
  const next = { ...target } as Args;
  for (const field of fields) {
    if (!has(args, field)) continue;
    if (args[field] === null) delete next[field]; else next[field] = args[field];
  }
  return next as T;
}
/** Before a set is performed, its tempo is a target and goes where drafts and the set views keep it. */
function patchSet(set: WorkoutSet, args: Args, performed = set.completed): WorkoutSet {
  if (!performed && has(args, 'tempo')) {
    const { tempo, ...rest } = args;
    const { tempo: old, tempoSource, ...open } = set;
    return patchSet(open, { plannedTempo: tempo, ...rest });
  }
  const next = pick(set, args, SET_FIELDS);
  if (has(args, 'weight')) { numeric(args.weight, -2000, 2000, 'weight'); next.weightNeedsConfirmation = false; }
  if (has(args, 'reps')) { if (!Number.isInteger(numeric(args.reps, 0, 1000, 'reps'))) fail('reps must be an integer'); }
  if (has(args, 'rpe')) {
    if (args.rpe !== null && !Number.isInteger(numeric(args.rpe, 6, 10, 'rpe') * 2)) fail('rpe uses 0.5 steps');
    next.rpe = args.rpe as number | null;
    next.rpeSource = args.rpe === null ? undefined : 'recorded';
  }
  if (has(args, 'tempo')) next.tempoSource = args.tempo === null ? undefined : 'recorded';
  if (has(args, 'comment')) next.commentSource = args.comment === null ? undefined : 'recorded';
  if (has(args, 'restSeconds')) next.restSource = args.restSeconds === null ? undefined : 'reported';
  return next;
}

function visible(session: WorkoutSession) {
  const { bodyWeight, ...rest } = session;
  return {
    ...rest,
    groups: describeGroups(rest.exercises),
    exercises: rest.exercises.map(exercise => ({
      ...exercise,
      displayName: displayExercise(resolveRecordedExercise(exercise)),
      sets: exercise.sets.map(({ revisions, ...set }) => set),
    })),
  };
}

function active(): WorkoutSession {
  return loadActiveSession() || fail('No workout is in progress.');
}
function locate(args: Args): { session: WorkoutSession; location: Location } {
  if (!has(args, 'workoutId')) return { session: active(), location: 'active' };
  const id = text(args, 'workoutId');
  const current = loadActiveSession();
  if (current?.id === id) return { session: current, location: 'active' };
  return { session: loadSavedSessions().find(item => item.id === id) || fail(`Workout not found: ${id}`), location: 'history' };
}
function findExercise(session: WorkoutSession, id: string): WorkoutExercise {
  return session.exercises.find(item => item.id === id) || fail(`Exercise not found in this workout: ${id}. Use exercises[].id.`);
}
function findSet(session: WorkoutSession, id: string) {
  for (const exercise of session.exercises) {
    const set = exercise.sets.find(item => item.id === id);
    if (set) return { exercise, set };
  }
  return fail(`Set not found in this workout: ${id}`);
}
/** Values come from outside the app, so anything that would break a backup is refused before it is stored. */
function checked(session: WorkoutSession): WorkoutSession {
  const plain = JSON.parse(JSON.stringify(session));
  if (!plain.title?.trim() || !checkSession(plain)) fail('Some values are missing or out of range. Nothing was changed.');
  return plain;
}
function commit(session: WorkoutSession, location: Location) {
  const next = checked(session);
  saveWithRecovery(next, location);
  return { workout: visible(next) };
}
const withExercise = (session: WorkoutSession, id: string, change: (exercise: WorkoutExercise) => WorkoutExercise): WorkoutSession =>
  ({ ...session, exercises: session.exercises.map(item => item.id === id ? change(item) : item) });
const withSet = (session: WorkoutSession, id: string, change: (set: WorkoutSet) => WorkoutSet): WorkoutSession =>
  ({ ...session, exercises: session.exercises.map(item => ({ ...item, sets: item.sets.map(set => set.id === id ? change(set) : set) })) });
const renumber = (sets: WorkoutSet[]) => sets.map((set, index) => ({ ...set, setNumber: index + 1 }));

interface Plan { session: WorkoutSession; draft: ImportedWorkout; notice: { unresolvedMachines?: object[] } }
function importPlan(value: unknown): Plan {
  const raw = typeof value === 'string' ? value : isRecord(value) ? JSON.stringify({ title: 'Workout', ...value }) : fail('plan must be a workout object. See get_workout_import_guide.');
  const items = catalog();
  const { draft, issues } = matchMachines(parseImportedWorkout(raw, items), loadGymState(), items);
  const unknown = draft.exercises.filter(item => !item.exerciseId).map(item => item.sourceName);
  if (unknown.length) fail(`Unknown exercises: ${unknown.join(', ')}. Use exerciseId from search_exercises, or register them with save_custom_exercise.`);
  return { session: sessionFromImportedWorkout(draft, items), draft, notice: issues.length ? { unresolvedMachines: issues } : {} };
}
/** Positions of the draft's exercises after grouping moved members next to each other. */
function order(draft: ImportedWorkout): number[] {
  return draft.exercises.flatMap(({ groupId }, index) => groupId === undefined ? [index]
    : draft.exercises.findIndex(item => item.groupId === groupId) === index ? draft.exercises.flatMap((item, at) => item.groupId === groupId ? [at] : []) : []);
}
/** A plan for work already done: planned values become the recorded ones. */
function performed(exercises: WorkoutExercise[]): WorkoutExercise[] {
  return exercises.map(exercise => ({
    ...exercise,
    sets: exercise.sets.map(({ plannedWeight, plannedReps, targetRpe, plannedTempo, plannedNotes, plannedSetType, ...set }) => ({
      ...set, completed: true, provenance: 'recorded' as const,
      ...(targetRpe === undefined ? {} : { rpe: targetRpe, rpeSource: 'recorded' as const }),
      ...(plannedTempo === undefined ? {} : { tempo: plannedTempo, tempoSource: 'recorded' as const }),
      ...(plannedNotes === undefined ? {} : { comment: plannedNotes, commentSource: 'recorded' as const }),
    })),
  }));
}

/** Refuses to touch a history it cannot read, instead of replacing it with an empty one. */
function writeHistory(change: (sessions: WorkoutSession[]) => WorkoutSession[]) {
  const raw = localStorage.getItem('iron_workout_sessions_v1');
  if (raw !== null) { try { if (!Array.isArray(JSON.parse(raw))) throw 0; } catch { fail('The saved history could not be read. Nothing was changed.'); } }
  const next = change(loadSavedSessions());
  saveSessions(next);
  const saved = loadSavedSessions();
  if (saved.length !== next.length || saved.some((item, index) => item.id !== next[index].id)) fail('The app could not save the change. Check its storage space.');
  window.dispatchEvent(new Event('iron_sessions_change'));
}

const showRestTimer = (detail: RestTimerRequest | null) => window.dispatchEvent(new CustomEvent(REST_TIMER_REQUEST, { detail }));
function openRestTimer(session: WorkoutSession, setId: string, seconds?: number) {
  const { exercise, set } = findSet(session, setId);
  const next = afterSet(session, exercise.id, setId);
  showRestTimer({
    exerciseName: displayExercise(resolveRecordedExercise(exercise)), exerciseId: exercise.id, setId, setNumber: set.setNumber,
    isLastSetOfExercise: next.kind === 'rest' && next.last, initialSeconds: seconds ?? set.plannedRestSeconds ?? 90,
    initialElapsedSeconds: seconds === undefined && set.completedAt ? Math.max(0, (Date.now() - Date.parse(set.completedAt)) / 1000) : 0,
  });
}
const preferences = (detail: AppPreferences) => window.dispatchEvent(new CustomEvent(APP_PREFERENCES_REQUEST, { detail }));
const stored = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const ADAPTIVE = ['sound', 'vibration', 'keepAwake', 'feedback', 'detailedFeedback', 'suggestions'] as const;
function settings() {
  const { sound, vibration, keepAwake, feedback, detailedFeedback, suggestions } = loadAdaptiveSettings();
  return {
    weightUnit: stored('iron_weight_unit') === 'lbs' ? 'lbs' : 'kg', theme: stored('iron_theme_dark') === 'true' ? 'dark' : 'light',
    accent: stored('iron_accent_theme') || 'blue', language: getLanguage(), sound, vibration, keepAwake, feedback, detailedFeedback, suggestions,
  };
}

interface Command {
  /** Shown to the user when it succeeds. Reads have none. */
  label?: string;
  /** `at` is when the AI app asked, which can be earlier than now if the phone was away. */
  run(args: Args, at: Date): unknown;
}
const edit = '운동 내용 변경', history = '운동 기록 변경';

const COMMANDS: Record<string, Command> = {
  get_active_workout: { run: args => { const session = loadActiveSession(); return { activeSession: session && (args.summary === true ? summarizeActive(visible(session)) : visible(session)) }; } },

  start_workout: { label: '운동 시작', run(args, at) {
    const sources = ['plan', 'routineId', 'repeatWorkoutId'].filter(key => has(args, key));
    if (sources.length > 1) fail(`Give only one of ${sources.join(', ')}.`);
    let session: WorkoutSession, notice: Plan['notice'] = {};
    if (has(args, 'plan')) ({ session, notice } = importPlan(args.plan));
    else if (has(args, 'routineId')) session = sessionFromRoutine(loadRoutines().find(item => item.id === args.routineId) || fail('Routine not found.'));
    else if (has(args, 'repeatWorkoutId')) session = repeatWorkout(loadSavedSessions().find(item => item.id === args.repeatWorkoutId) || fail('Workout not found.'));
    else session = { id: crypto.randomUUID(), title: t('자유 루틴'), date: getTodayString(), startTime: '', durationSeconds: 0, exercises: [], completed: false, weightUnit: 'kg', notes: '' };
    if (has(args, 'targetPartIds')) {
      const ids = texts(args, 'targetPartIds').map(id => choice(id, TARGET_BODY_PARTS.map(part => part.id), 'targetPartIds'));
      session = { ...session, targetPartIds: ids, targetCategories: [...new Set(TARGET_BODY_PARTS.filter(part => ids.includes(part.id)).map(part => part.category))] };
    }
    session = checked(pick({ conditionEmoji: '💪', isDeload: false, ...session, startTime: at.toISOString(), durationSeconds: Math.max(0, Math.round((Date.now() - at.getTime()) / 1000)) }, args, SESSION_FIELDS));
    const started = startSession(session);
    preferences({ screen: 'workout' });
    return { workout: visible(started), ...notice };
  } },
  finish_workout: { label: '운동 완료', run(args) {
    const session = active();
    if (has(args, 'notes')) commit(pick(session, args, ['notes']), 'active');
    if (session.pausedAt) setWorkoutPaused(false);
    // The summary lives on the workout screen.
    preferences({ screen: 'workout' });
    const done = finishActiveWorkout().session;
    const sets = done.exercises.flatMap(item => item.sets);
    return { workoutId: done.id, title: done.title, durationSeconds: done.durationSeconds, completedSets: sets.filter(set => set.completed).length, incompleteSets: sets.filter(set => !set.completed).length };
  } },
  cancel_workout: { label: '운동 취소', run() {
    const { id, title } = active();
    removeSession(id, 'active');
    showRestTimer(null);
    return { canceled: title, restorable: 'restore_trash within 30 days' };
  } },
  pause_workout: { label: '운동 일시정지', run() { active(); setWorkoutPaused(true); return { paused: true }; } },
  resume_workout: { label: '운동 재개', run() { active(); setWorkoutPaused(false); return { paused: false }; } },
  start_set: { label: '세트 시작', run(args, at) {
    const session = active();
    const { exercise, set } = findSet(session, text(args, 'setId'));
    ready(session, exercise, set, false);
    const result = commit(startWorkoutSet(session, exercise.id, set.id, at), 'active');
    showRestTimer(null);
    return result;
  } },
  complete_set: { label: '세트 완료', run(args, at) {
    const session = active();
    const { exercise, set } = findSet(session, text(args, 'setId'));
    ready(session, exercise, set, true);
    const done = { ...completeWorkoutSet(patchSet({ ...set, provenance: set.provenance ?? 'recorded' }, args, true), at), completionPausedSeconds: session.pausedSeconds || 0 };
    const result = commit(withSet(session, set.id, () => done), 'active');
    const next = afterSet(active(), exercise.id, set.id);
    if (next.kind === 'next') { showRestTimer(null); return { ...result, nextInRound: { exerciseItemId: next.exerciseId, setId: next.setId } }; }
    if (args.startRestTimer !== false) openRestTimer(active(), set.id);
    return result;
  } },
  undo_set: { label: '세트 되돌리기', run(args) {
    const session = active();
    const { set } = findSet(session, text(args, 'setId'));
    if (!set.completed && !set.startedAt) fail('This set has not been started.');
    return commit(withSet(session, set.id, previous => recordSetRevision(previous, undoWorkoutSet(previous))), 'active');
  } },
  replace_exercise: { label: edit, run(args) {
    const session = active();
    const target = findExercise(session, text(args, 'exerciseItemId'));
    const item = catalogExercise(text(args, 'exerciseId'));
    const equipmentType = has(args, 'equipmentType') ? choice(args.equipmentType, EQUIPMENT, 'equipmentType') : item.equipment;
    const exercises = replaceWorkoutExercise(session.exercises, target.id, {
      exerciseId: item.id, exerciseName: item.name, equipmentType,
      loadType: has(args, 'loadType') ? choice(args.loadType, LOAD, 'loadType') : item.loadType,
      weightUnit: has(args, 'weightUnit') ? choice(args.weightUnit, UNITS, 'weightUnit') : target.weightUnit,
      reason: typeof args.reason === 'string' ? args.reason.trim() || undefined : undefined,
    });
    if (JSON.stringify(exercises) === JSON.stringify(session.exercises)) fail('Nothing to replace: every set is completed, or it is the same exercise.');
    const next = checked({ ...session, exercises });
    saveReplacementWithRecovery(next);
    return { workout: visible(next), note: 'Weights were reset to 0. Set the new weight before completing a set.' };
  } },
  start_rest_timer: { label: '휴식 타이머 시작', run(args) {
    const session = active();
    const last = session.exercises.flatMap(item => item.sets).filter(set => set.completed && set.completedAt).sort((a, b) => Date.parse(b.completedAt!) - Date.parse(a.completedAt!))[0];
    if (!last) fail('Complete a set first.');
    openRestTimer(session, last.id, has(args, 'seconds') ? Math.round(numeric(args.seconds, 1, 3600, 'seconds')) : undefined);
    return { started: true };
  } },
  stop_rest_timer: { label: '휴식 타이머 종료', run() { showRestTimer(null); return { stopped: true }; } },

  update_workout: { label: edit, run(args) {
    const { session, location } = locate(args);
    let next = pick(session, args, SESSION_FIELDS);
    if (isRecord(args.checkIn)) next.checkIn = pick(session.checkIn || {}, args.checkIn, Object.keys(args.checkIn));
    if (['date', 'startTime', 'durationMinutes'].some(key => has(args, key))) {
      if (location === 'active') fail('date, startTime, and durationMinutes can be changed only after the workout is finished.');
      if (has(args, 'date')) next = { ...next, date: day(args) };
      if (has(args, 'startTime')) next = { ...next, startTime: Number.isFinite(Date.parse(text(args, 'startTime'))) ? new Date(text(args, 'startTime')).toISOString() : fail('startTime must be an ISO 8601 date and time') };
      if (has(args, 'durationMinutes')) next = { ...next, durationSeconds: Math.round(numeric(args.durationMinutes, 0, 1440, 'durationMinutes') * 60) };
    }
    return commit(next, location);
  } },
  add_exercises: { label: edit, run(args) {
    const { session, location } = locate(args);
    const { session: { exercises: added }, draft, notice } = importPlan({ exercises: args.exercises, ...(has(args, 'groups') ? { groups: args.groups } : {}) });
    const combined = [...session.exercises, ...(location === 'history' ? performed(added) : added)];
    // Linked again among all exercises, so new groups do not repeat a letter that is already used.
    const ids = draft.exercises.map((_, index) => added[order(draft).indexOf(index)].id);
    return { ...commit({ ...session, exercises: linkImportedGroups(combined, draft, ids) }, location), ...notice };
  } },
  update_exercise: { label: edit, run(args) {
    const { session, location } = locate(args);
    const target = findExercise(session, text(args, 'exerciseItemId'));
    return commit(withExercise(session, target.id, exercise => {
      let next = exercise;
      const from = exercise.weightUnit || session.weightUnit || 'kg';
      const to = has(args, 'weightUnit') ? choice(args.weightUnit, UNITS, 'weightUnit') : from;
      if (to !== from) next = changeExerciseUnit(next, from, to);
      next = pick(next, args, EXERCISE_FIELDS);
      if (has(args, 'loadType') && args.loadType !== null) choice(args.loadType, LOAD, 'loadType');
      if (args.feedback === null) next = { ...next, feedback: undefined };
      else if (isRecord(args.feedback)) next = { ...next, feedback: pick(exercise.feedback || {}, args.feedback, ['stimulus', 'fatigue', 'compensation', 'painLocation', 'painIntensity', 'notes']) };
      return next;
    }), location);
  } },
  remove_exercise: { label: edit, run(args) {
    const { session, location } = locate(args);
    return commit({ ...session, exercises: removeWorkoutExercise(session.exercises, findExercise(session, text(args, 'exerciseItemId')).id) }, location);
  } },
  reorder_exercise: { label: edit, run(args) {
    const { session, location } = locate(args);
    const placement = has(args, 'placement') ? choice(args.placement, ['before', 'after'] as const, 'placement') : 'before';
    const source = findExercise(session, text(args, 'exerciseItemId')), target = findExercise(session, text(args, 'targetExerciseItemId'));
    return commit({ ...session, exercises: reorderWorkoutExercise(session.exercises, source.id, target.id, placement) }, location);
  } },
  group_exercises: { label: edit, run(args) {
    const { session, location } = locate(args);
    const ids = texts(args, 'exerciseItemIds').map(id => findExercise(session, id).id);
    if (ids.length < 2) fail('Choose at least two exercises.');
    const type = choice(args.groupType, GROUP_TYPES, 'groupType');
    return commit({ ...session, exercises: linkWorkoutExercises(session.exercises, ids, type, groupTypeName(type)) }, location);
  } },
  ungroup_exercise: { label: edit, run(args) {
    const { session, location } = locate(args);
    return commit({ ...session, exercises: unlinkWorkoutExercise(session.exercises, findExercise(session, text(args, 'exerciseItemId')).id) }, location);
  } },
  add_sets: { label: edit, run(args) {
    const { session, location } = locate(args);
    const target = findExercise(session, text(args, 'exerciseItemId'));
    const rows = args.sets;
    if (!Array.isArray(rows) || !rows.length || !rows.every(isRecord) || target.sets.length + rows.length > 50) return fail('sets must be a list of 1 or more objects, up to 50 sets per exercise');
    if (has(args, 'beforeSetId') && has(args, 'afterSetId')) return fail('Specify either beforeSetId or afterSetId, not both.');
    let insertIndex = target.sets.length;
    if (has(args, 'beforeSetId')) {
      const idx = target.sets.findIndex(item => item.id === text(args, 'beforeSetId'));
      if (idx < 0) return fail('beforeSetId not found in exercise.');
      insertIndex = idx;
    } else if (has(args, 'afterSetId')) {
      const idx = target.sets.findIndex(item => item.id === text(args, 'afterSetId'));
      if (idx < 0) return fail('afterSetId not found in exercise.');
      insertIndex = idx + 1;
    }
    return commit(withExercise(session, target.id, exercise => {
      const added: WorkoutSet[] = [];
      for (const row of rows) {
        const ref = added[added.length - 1] || exercise.sets[Math.max(0, insertIndex - 1)] || exercise.sets[insertIndex];
        const next = patchSet({
          id: crypto.randomUUID(), setNumber: 1, weight: ref?.weight ?? 0, reps: ref?.reps ?? 10, completed: location === 'history', rpe: null, provenance: 'recorded',
          setType: 'UNSPECIFIED', side: ref?.side || (exercise.executionMode === 'unilateral' ? 'left' : 'both'), plannedRestSeconds: ref?.plannedRestSeconds,
        }, row);
        // The plan is kept apart from the performed values, as in a draft.
        added.push(next.completed ? next : { ...next, plannedWeight: next.weight, plannedReps: next.reps, plannedSetType: next.setType });
      }
      return { ...exercise, sets: location === 'history' ? renumber([...exercise.sets.slice(0, insertIndex), ...added, ...exercise.sets.slice(insertIndex)]) : insertSetsAt(exercise.sets, insertIndex, added) };
    }), location);
  } },
  reorder_sets: { label: edit, run(args) {
    const { session, location } = locate(args);
    const target = findExercise(session, text(args, 'exerciseItemId'));
    const setIds = args.setIds;
    if (!Array.isArray(setIds) || !setIds.every(id => typeof id === 'string')) return fail('setIds must be an array of set ID strings.');
    return commit(withExercise(session, target.id, exercise => ({
      ...exercise,
      sets: location === 'history'
        ? (() => {
            if (setIds.length !== exercise.sets.length || new Set(setIds).size !== exercise.sets.length) fail('setIds must include every set ID exactly once.');
            const byId = new Map(exercise.sets.map(s => [s.id, s]));
            return renumber(setIds.map(id => byId.get(id) || fail('setIds must include every set ID exactly once.')));
          })()
        : reorderSetsSafe(exercise.sets, setIds),
    })), location);
  } },
  update_set: { label: edit, run(args) {
    const { session, location } = locate(args);
    const { set } = findSet(session, text(args, 'setId'));
    return commit(withSet(session, set.id, previous => recordSetRevision(previous, patchSet(previous, args))), location);
  } },
  remove_set: { label: edit, run(args) {
    const { session, location } = locate(args);
    const { exercise, set } = findSet(session, text(args, 'setId'));
    if (exercise.sets.length === 1) fail('This is the only set. Use remove_exercise.');
    return commit(withExercise(session, exercise.id, item => ({ ...item, sets: renumber(item.sets.filter(entry => entry.id !== set.id)) })), location);
  } },

  log_workout: { label: history, run(args) {
    const date = day(args);
    const time = has(args, 'startTime') ? text(args, 'startTime') : '12:00';
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail('startTime must be HH:MM');
    const start = new Date(`${date}T${time}:00`);
    const seconds = has(args, 'durationMinutes') ? Math.round(numeric(args.durationMinutes, 0, 1440, 'durationMinutes') * 60) : 0;
    const { session: planned, notice } = importPlan(args.plan);
    const session = checked(pick({ ...planned, date, startTime: start.toISOString(), endTime: new Date(start.getTime() + seconds * 1000).toISOString(), durationSeconds: seconds, completed: true, exercises: performed(planned.exercises) }, args, SESSION_FIELDS));
    // History is stored newest first.
    writeHistory(sessions => {
      const index = sessions.findIndex(item => item.date <= session.date);
      return index < 0 ? [...sessions, session] : [...sessions.slice(0, index), session, ...sessions.slice(index)];
    });
    return { workout: visible(session), ...notice };
  } },
  merge_workouts: { label: history, run(args) {
    const ids = texts(args, 'workoutIds');
    const chosen = loadSavedSessions().filter(item => ids.includes(item.id));
    if (chosen.length !== ids.length || ids.length < 2) fail('Give two or more existing workout ids.');
    if (new Set(chosen.map(item => item.date)).size > 1) fail('Only workouts from the same day can be merged.');
    const merged = checked(mergeDaySessions(chosen));
    writeHistory(sessions => [merged, ...sessions.filter(item => !ids.includes(item.id))]);
    return { workout: visible(merged) };
  } },
  delete_workouts: { label: history, run(args) {
    if (args.all === true) { const count = loadSavedSessions().length; removeAllSessions(); return { deleted: count, restorable: 'restore_trash within 30 days' }; }
    const ids = texts(args, 'workoutIds');
    const known = new Set(loadSavedSessions().map(item => item.id));
    const missing = ids.filter(id => !known.has(id));
    if (missing.length) fail(`Workout not found: ${missing.join(', ')}. Nothing was deleted.`);
    ids.forEach(id => removeSession(id, 'history'));
    return { deleted: ids.length, restorable: 'restore_trash within 30 days' };
  } },

  save_custom_exercise: { label: '내 운동 변경', run(args) {
    const saved = loadCustomExercises();
    const existing = has(args, 'exerciseId') ? saved.find(item => item.id === args.exerciseId) || fail('Only custom exercises can be updated.') : undefined;
    const name = has(args, 'name') || !existing ? text(args, 'name') : existing.name;
    const nameEn = typeof args.nameEn === 'string' ? args.nameEn.trim() : existing?.nameEn;
    if (name.length > 160 || (nameEn || '').length > 160) fail('The name is too long.');
    const wanted = [name, nameEn].filter(Boolean).map(value => normalizeSearch(value!));
    const same = catalog().find(item => item.id !== existing?.id && getExerciseSearchFields(item).some(field => field.trim() && wanted.includes(normalizeSearch(field))));
    if (same) fail(`An exercise with this name already exists: ${same.id}`);
    const muscles = (key: 'primaryMuscles' | 'secondaryMuscles'): MuscleTarget[] => !has(args, key) ? existing?.[key] || [] :
      Array.isArray(args[key]) ? [...new Set((args[key] as unknown[]).map(id => choice(id, Object.values(MUSCLE_INFO_MAP).map(item => item.id), key)))] : fail(`${key} must be a list`);
    const primaryMuscles = muscles('primaryMuscles');
    if (!primaryMuscles.length) fail('primaryMuscles is required');
    const built = buildCustomExercise({
      id: existing?.id || `custom_${crypto.randomUUID()}`, name, nameEn, primaryMuscles, secondaryMuscles: muscles('secondaryMuscles').filter(id => !primaryMuscles.includes(id)),
      category: choice(args.category ?? existing?.category, CATEGORIES, 'category'), equipment: choice(args.equipment ?? existing?.equipment, EQUIPMENT, 'equipment'),
      loadType: has(args, 'loadType') ? choice(args.loadType, LOAD, 'loadType') : existing?.loadType || 'plate-loaded',
    });
    if (!saveCustomExercise(built)) fail('The app could not save the exercise.');
    return { exercise: built };
  } },
  delete_custom_exercise: { label: '내 운동 변경', run(args) {
    const id = text(args, 'exerciseId');
    if (!loadCustomExercises().some(item => item.id === id)) fail('Custom exercise not found.');
    deleteCustomExercise(id);
    if (loadCustomExercises().some(item => item.id === id)) fail('The app could not delete the exercise.');
    return { deleted: id };
  } },
  save_routine: { label: '루틴 변경', run(args) {
    if (has(args, 'plan') === has(args, 'workoutId')) fail('Give either plan or workoutId.');
    const recipe = recipeFromSession(has(args, 'plan') ? importPlan(args.plan).session : locate(args).session, text(args, 'name'), 90);
    if (has(args, 'routineId')) recipe.id = (loadRoutines().find(item => item.id === args.routineId) || fail('Routine not found.')).id;
    saveRoutine(recipe);
    return { routine: describeRoutine(recipe) };
  } },
  update_routine: { label: '루틴 변경', run(args) {
    const existing = loadRoutines().find(item => item.id === text(args, 'routineId')) || fail('Routine not found.');
    if (!has(args, 'name') && !has(args, 'exercises')) fail('Give name or exercises.');
    if (has(args, 'groups') && !has(args, 'exercises')) fail('Send exercises together with groups.');
    const groups = !has(args, 'groups') ? undefined : routineGroups(args);
    const exercises = !has(args, 'exercises') ? existing.exercises : !Array.isArray(args.exercises) || !args.exercises.length || !args.exercises.every(isRecord) ? fail('exercises must be a non-empty list of objects') :
      args.exercises.map(row => {
        const item = catalogExercise(text(row, 'exerciseId'));
        if (!Array.isArray(row.sets) || !row.sets.length || !row.sets.every(isRecord)) return fail(`sets of ${item.id} must be a non-empty list of objects`);
        const position = groups?.findIndex(group => group.id === row.groupId) ?? -1;
        const rest = groups?.[position]?.restSeconds;
        // With groups, groupId decides. Without it, the group numbers from get_routine do.
        return {
          name: item.name, equipment: item.equipment, mode: 'bilateral', ...row, ...(groups ? { group: position < 0 ? undefined : position, groupType: groups[position]?.type } : {}),
          sets: row.sets.map(set => ({ rest: 90, side: 'both', ...set, ...(rest === undefined ? {} : { rest }) })),
        };
      });
    let routine: Routine;
    try { routine = parseRoutine(JSON.stringify({ ...existing, name: has(args, 'name') ? text(args, 'name') : existing.name, exercises })); } catch { return fail('Some values are missing or out of range. Nothing was changed.'); }
    saveRoutine(routine);
    return { routine: describeRoutine(routine) };
  } },
  delete_routine: { label: '루틴 변경', run(args) {
    const id = text(args, 'routineId');
    if (!loadRoutines().some(item => item.id === id)) fail('Routine not found.');
    deleteRoutine(id);
    if (loadRoutines().some(item => item.id === id)) fail('The app could not delete the routine.');
    return { deleted: id };
  } },
  save_gym: { label: '기구 정보 변경', run(args) {
    const name = has(args, 'name') ? text(args, 'name') : undefined;
    if (name && name.length > 100) fail('The name is too long.');
    const before = loadGymState();
    const id = has(args, 'gymId') ? gym(text(args, 'gymId')).id : (addGym(name || fail('name is required')) || fail('Up to 3 gyms can be saved.')).id;
    const state = loadGymState();
    saveGymState({
      activeGymId: args.activate === true ? id : before.activeGymId,
      gyms: state.gyms.map(item => item.id !== id ? item : { ...item, name: name ?? item.name, includeFreeWeights: typeof args.includeFreeWeights === 'boolean' ? args.includeFreeWeights : item.includeFreeWeights, updatedAt: new Date().toISOString() }),
    });
    return { gymProfile: loadGymState() };
  } },
  delete_gym: { label: '기구 정보 변경', run(args) {
    if (!removeGym(gym(text(args, 'gymId')).id)) fail('The last gym cannot be deleted.');
    return { gymProfile: loadGymState() };
  } },
  set_gym_equipment: { label: '기구 정보 변경', run(args) {
    if (has(args, 'exerciseId') === has(args, 'shared')) fail('Give either exerciseId or shared.');
    const key = has(args, 'shared') ? sharedEquipmentKey(choice(args.shared, ['smith', 'cable'] as const, 'shared')) : catalogExercise(text(args, 'exerciseId')).id;
    if (!Array.isArray(args.configs) || args.configs.length > 20 || !args.configs.every(isRecord)) return fail('configs must be a list of up to 20 objects');
    const optional = (row: Args, field: string) => row[field] === undefined || row[field] === null ? undefined : typeof row[field] === 'string' && (row[field] as string).length <= 200 ? (row[field] as string).trim() || undefined : fail(`${field} must be text`);
    const configs: GymMachineConfig[] = args.configs.map(row => ({
      id: optional(row, 'id') || crypto.randomUUID(), exerciseId: key, brand: optional(row, 'brand'), machineSetting: optional(row, 'machineSetting'),
      loadType: row.loadType === undefined ? undefined : choice(row.loadType, LOAD, 'loadType'), weightUnit: row.weightUnit === undefined ? undefined : choice(row.weightUnit, UNITS, 'weightUnit'),
    }));
    if (new Set(configs.map(item => item.id)).size !== configs.length) fail('Config ids must be unique.');
    const state = loadGymState();
    const target = has(args, 'gymId') ? gym(text(args, 'gymId')).id : state.activeGymId;
    saveGymState({ ...state, gyms: state.gyms.map(item => item.id === target ? { ...withGymConfigs(item, key, configs), updatedAt: new Date().toISOString() } : item) });
    return { gymProfile: loadGymState() };
  } },

  get_settings: { run: settings },
  update_settings: { label: '앱 설정 변경', run(args) {
    // Check everything first so a bad value cannot leave half of the change applied.
    const display: AppPreferences = {
      ...(has(args, 'weightUnit') ? { weightUnit: choice(args.weightUnit, UNITS, 'weightUnit') } : {}),
      ...(has(args, 'theme') ? { theme: choice(args.theme, ['light', 'dark'] as const, 'theme') } : {}),
      ...(has(args, 'accent') ? { accent: choice(args.accent, ['blue', 'green', 'purple'] as const, 'accent') } : {}),
    };
    const language = has(args, 'language') ? choice(args.language, ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es', 'fr', 'de'] as Language[], 'language') : undefined;
    const adaptive: Partial<AdaptiveSettings> = {};
    for (const name of ADAPTIVE) if (has(args, name)) adaptive[name] = typeof args[name] === 'boolean' ? args[name] as boolean : fail(`${name} must be true or false`);
    const weight = has(args, 'bodyWeightKg') ? numeric(args.bodyWeightKg, 1, 500, 'bodyWeightKg') : undefined;
    if (Object.keys(adaptive).length) saveAdaptiveSettings(adaptive);
    if (weight !== undefined) saveManualWeight(weight);
    if (language) setLanguage(language);
    preferences(display);
    // The screen stores display settings a moment later, so report the requested values.
    return { ...settings(), ...display };
  } },
  open_screen: { run(args) { const screen = choice(args.screen, ['workout', 'explore', 'history', 'analytics', 'my'] as const, 'screen'); preferences({ screen }); return { screen }; } },
  list_trash: { run: () => ({ items: loadRecovery().map(item => {
    const exercise = item.session.exercises.find(entry => entry.id === item.exerciseId);
    return { id: item.id, kind: item.kind, from: item.location, deletedAt: new Date(item.deletedAt).toISOString(), workout: item.session.title, date: item.session.date, exercise: exercise && displayExercise(resolveRecordedExercise(exercise)), setNumber: exercise?.sets.find(set => set.id === item.setId)?.setNumber };
  }) }) },
  restore_trash: { label: '휴지통 복원', run: args => { const count = restoreRecoveryItems(texts(args, 'ids')); if (!count) fail('No matching trash items.'); return { restored: count }; } },
  empty_trash: { label: '휴지통 비우기', run: args => ({ deleted: purgeRecoveryItems(args.all === true ? loadRecovery().map(item => item.id) : texts(args, 'ids')) }) },
};

function ready(session: WorkoutSession, exercise: WorkoutExercise, set: WorkoutSet, mayBeActive: boolean) {
  const progress = getSetProgress(session, exercise.id, set.id);
  if (progress.kind === 'ready' || (mayBeActive && progress.kind === 'active')) return;
  fail(progress.kind === 'completed' ? 'This set is already completed.' : progress.kind === 'active' ? 'This set has already started.' :
    progress.reason === 'paused' ? 'The workout is paused. Use resume_workout first.' : progress.reason === 'active-set' ? 'Another set is in progress. Complete or undo it first.' : 'An earlier set of this exercise is not completed.');
}
function day(args: Args): string {
  const date = text(args, 'date');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) fail('date must be YYYY-MM-DD');
  if (date > getTodayString()) fail('date cannot be in the future');
  return date;
}
function routineGroups(args: Args) {
  try { return parseGroups(args.groups, (args.exercises as unknown[]).filter(isRecord)); } catch { return fail('groups needs id, type, and optional restSeconds, and every group needs two or more exercises with its groupId.'); }
}
const gym = (id: string) => loadGymState().gyms.find(item => item.id === id) || fail('Gym not found.');

/** Commands whose change stays inside the exercises they report. */
const CHANGED_ONLY = ['start_set', 'complete_set', 'undo_set', 'add_exercises', 'update_exercise', 'add_sets', 'reorder_sets', 'update_set', 'remove_set'];

export const commandNames = Object.keys(COMMANDS);
export function runCommand(action: string, args: Args, at = new Date()): { result: unknown; label?: string } {
  const command = Object.prototype.hasOwnProperty.call(COMMANDS, action) ? COMMANDS[action] : fail('This app version does not support the command. Update the app.');
  const before = args.changedOnly === true && CHANGED_ONLY.includes(action) ? locate(args).session : undefined;
  const result = command.run(args, at) ?? { ok: true };
  return { result: before ? changedOnly(result, before, args) : result, label: command.label };
}
/** The edited exercise and any other that changed with it, instead of the whole workout. */
function changedOnly(result: unknown, before: WorkoutSession, args: Args): unknown {
  if (!isRecord(result) || !isRecord(result.workout)) return result;
  const { workout, ...rest } = result as { workout: ReturnType<typeof visible> };
  const old = new Map(visible(before).exercises.map(item => [item.id, JSON.stringify(item)]));
  return {
    ...rest, workoutId: workout.id,
    changedExercises: workout.exercises.filter(item => item.id === args.exerciseItemId || item.sets.some(set => set.id === args.setId) || old.get(item.id) !== JSON.stringify(item)),
  };
}
