import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { build } from 'esbuild';
import { schemaProblem } from './schema-check.mjs';

// Node 18 has no global crypto
globalThis.crypto ??= webcrypto;
const data = new Map();
globalThis.localStorage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key) };
globalThis.window = new EventTarget();
globalThis.document = Object.assign(new EventTarget(), { hidden: false, documentElement: {} });
globalThis.CustomEvent ??= class extends Event { constructor(type, options) { super(type); this.detail = options?.detail; } };

const built = await build({
  stdin: { contents: "export * from './src/services/sync/commands'; export { CONTROL_TOOLS } from './src/mcp/control'; export { OUTPUT_SCHEMAS } from './src/mcp/outputs'; export { handleRemoteCommand } from './src/services/sync/remoteControl'; export { createBackup } from './src/utils/backup';", resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm', jsx: 'automatic', define: { 'import.meta.env': '{}' },
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(process.cwd() + '/');" },
});
const app = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);
const run = (action, args = {}, at) => {
  const { result } = app.runCommand(action, args, at);
  assert.equal(schemaProblem(JSON.parse(JSON.stringify(result)), app.OUTPUT_SCHEMAS[action]), null, `${action} breaks its output schema`);
  return result;
};
const refused = (action, args, pattern) => {
  const before = JSON.stringify([...data]);
  assert.throws(() => run(action, args), error => pattern.test(error.message), `${action} ${JSON.stringify(args)}`);
  assert.equal(JSON.stringify([...data]), before, `${action} changed data although it was refused`);
};
const active = () => JSON.parse(localStorage.getItem('iron_active_session_v1'));
const history = () => JSON.parse(localStorage.getItem('iron_workout_sessions_v1') || '[]');
const events = [];
for (const name of ['iron_rest_timer_request', 'iron_app_preferences_request', 'iron_workout_finished']) window.addEventListener(name, event => events.push([name, event.detail]));

// Every advertised tool is implemented, and nothing else is reachable
assert.deepEqual([...app.CONTROL_TOOLS.map(tool => tool.name), 'get_active_workout'].sort(), [...app.commandNames].sort());
refused('constructor', {}, /does not support/);

// No workout yet
assert.deepEqual(run('get_active_workout'), { activeSession: null });
for (const action of ['finish_workout', 'cancel_workout', 'pause_workout']) refused(action, {}, /No workout is in progress/);

// Start
const plan = { title: 'Push', exercises: [{ exerciseId: 'bench-press', name: 'bench-press', sets: 2, reps: 8, weight: 60, restSeconds: 120 }, { exerciseId: 'lat-pulldown', name: 'lat-pulldown', sets: 1, reps: 10, weight: 40 }] };
refused('start_workout', { plan: { exercises: [{ name: 'No such movement', sets: 1, reps: 1 }] } }, /Unknown exercises: No such movement/);
refused('start_workout', { plan, routineId: 'x' }, /only one/);
localStorage.setItem('iron_health_preferences_v1', JSON.stringify({ weight: { kg: 80, source: 'manual', measuredAt: '2026-01-01T00:00:00Z' } }));
const started = run('start_workout', { plan, conditionEmoji: '🔥', targetPartIds: ['chest'] }, new Date(Date.now() - 60_000)).workout;
assert.equal(active().durationSeconds, 60, 'counts from when the AI asked');
assert.equal(active().bodyWeight, 80);
assert.ok(!JSON.stringify(started).includes('bodyWeight'), 'body weight is never returned');
assert.deepEqual([active().title, active().conditionEmoji, active().targetCategories], ['Push', '🔥', ['chest']]);
refused('start_workout', {}, /진행 중인 운동/);

// Sets
const [bench, pulldown] = active().exercises;
refused('complete_set', { setId: bench.sets[1].id }, /earlier set/);
refused('complete_set', { setId: bench.sets[0].id, rpe: 7.3 }, /0\.5 steps/);
refused('complete_set', { setId: bench.sets[0].id, reps: -1 }, /reps/);
run('start_set', { setId: bench.sets[0].id });
refused('start_set', { setId: pulldown.sets[0].id }, /Another set/);
run('complete_set', { setId: bench.sets[0].id, weight: 62.5, reps: 7, rpe: 8.5, comment: 'good' });
let set = active().exercises[0].sets[0];
assert.deepEqual([set.completed, set.weight, set.reps, set.rpe, set.comment, set.plannedWeight], [true, 62.5, 7, 8.5, 'good', 60]);
assert.deepEqual([events.at(-1)[0], events.at(-1)[1].setId, events.at(-1)[1].initialSeconds], ['iron_rest_timer_request', set.id, 120]);
refused('complete_set', { setId: set.id }, /already completed/);
run('undo_set', { setId: set.id });
assert.equal(active().exercises[0].sets[0].completed, false);
run('complete_set', { setId: set.id, startRestTimer: false });
run('start_rest_timer', { seconds: 45 });
assert.equal(events.at(-1)[1].initialSeconds, 45);
run('stop_rest_timer');
assert.equal(events.at(-1)[1], null);

// Pause blocks sets
run('pause_workout');
refused('complete_set', { setId: bench.sets[1].id }, /paused/);
run('resume_workout');
assert.equal(active().pausedAt, undefined);

// Editing the current workout
run('update_workout', { notes: 'shoulder ok', checkIn: { energy: 4 } });
refused('update_workout', { checkIn: { energy: 9 } }, /out of range/);
refused('update_workout', { date: '2026-01-01' }, /after the workout is finished/);
run('add_exercises', { exercises: [{ exerciseId: 'barbell-squat', name: 'barbell-squat', sets: 1, reps: 5, weight: 100 }] });
const squat = active().exercises[2];
run('update_exercise', { exerciseItemId: squat.id, weightUnit: 'lbs', machineSetting: 'pin 4', feedback: { stimulus: 4 } });
assert.deepEqual([active().exercises[2].weightUnit, active().exercises[2].sets[0].weight, active().exercises[2].feedback.stimulus], ['lbs', 220.5, 4]);
refused('update_exercise', { exerciseItemId: squat.id, executionMode: 'sideways' }, /out of range/);
run('reorder_exercise', { exerciseItemId: squat.id, targetExerciseItemId: bench.id });
assert.equal(active().exercises[0].id, squat.id);
run('group_exercises', { exerciseItemIds: [bench.id, pulldown.id], groupType: 'superset' });
assert.equal(active().exercises.filter(item => item.groupId).length, 2);
// Within a round the partner is next, without a rest timer
const groupedBench = active().exercises.find(item => item.id === bench.id).sets.find(item => !item.completed);
const partnerDue = run('complete_set', { setId: groupedBench.id });
assert.equal(events.at(-1)[1], null);
assert.equal(partnerDue.nextInRound.exerciseItemId, pulldown.id);
run('undo_set', { setId: groupedBench.id });
run('ungroup_exercise', { exerciseItemId: bench.id });
assert.equal(active().exercises.filter(item => item.groupId).length, 0, 'a group of one is dissolved');
run('add_sets', { exerciseItemId: pulldown.id, sets: [{ reps: 12 }, {}] });
assert.deepEqual(active().exercises[2].sets.map(item => [item.setNumber, item.weight, item.reps, item.completed]), [[1, 40, 10, false], [2, 40, 12, false], [3, 40, 12, false]]);
run('remove_set', { setId: active().exercises[2].sets[1].id });
assert.deepEqual(active().exercises[2].sets.map(item => item.setNumber), [1, 2]);
run('update_set', { setId: active().exercises[2].sets[1].id, weight: 45, targetRpe: 8 });
refused('update_set', { setId: active().exercises[2].sets[1].id, side: 'up' }, /out of range/);
run('replace_exercise', { exerciseItemId: squat.id, exerciseId: 'romanian-deadlift', reason: 'busy' });
assert.deepEqual([active().exercises[0].exerciseId, active().exercises[0].sets[0].weight], ['romanian-deadlift', 0]);
refused('complete_set', { setId: active().exercises[0].sets[0].id }, /중량/);
run('remove_exercise', { exerciseItemId: active().exercises[0].id });
assert.equal(active().exercises.length, 2);

// Finish
const finished = run('finish_workout', { notes: 'done' });
assert.deepEqual([finished.completedSets, finished.incompleteSets, active(), history().length, history()[0].notes], [1, 3, null, 1, 'done']);
assert.equal(events.at(-1)[0], 'iron_workout_finished');

// History
const today = history()[0].date;
refused('log_workout', { plan, date: '2999-01-01' }, /future/);
refused('log_workout', { plan, date: '2026-02-30' }, /YYYY-MM-DD/);
const logged = run('log_workout', { plan: { ...plan, exercises: [{ ...plan.exercises[0], targetRpe: 8 }] }, date: today, startTime: '07:30', durationMinutes: 40 }).workout;
assert.deepEqual([logged.completed, logged.durationSeconds, logged.exercises[0].sets.every(item => item.completed && item.rpe === 8)], [true, 2400, true]);
run('update_workout', { workoutId: logged.id, title: 'Morning', durationMinutes: 50 });
run('update_set', { workoutId: logged.id, setId: logged.exercises[0].sets[0].id, reps: 9 });
const past = run('log_workout', { plan, date: '2020-01-02' }).workout;
assert.equal(history().at(-1).id, past.id, 'an older workout does not become the latest one');
run('delete_workouts', { workoutIds: [past.id] });
let saved = history().find(item => item.id === logged.id);
assert.deepEqual([saved.title, saved.durationSeconds, saved.exercises[0].sets[0].reps, saved.exercises[0].sets[0].revisions.length], ['Morning', 3000, 9, 1]);
refused('delete_workouts', { workoutIds: [logged.id, 'missing'] }, /Nothing was deleted/);
run('delete_workouts', { workoutIds: [logged.id] });
assert.equal(history().length, 1);
const trash = run('list_trash').items;
run('restore_trash', { ids: [trash.find(item => item.kind === 'session' && item.from === 'history').id] });
assert.equal(history().length, 2);
run('merge_workouts', { workoutIds: history().map(item => item.id) });
assert.equal(history().length, 1);
run('start_workout', { repeatWorkoutId: history()[0].id });
run('cancel_workout');
assert.equal(active(), null);
assert.ok(run('list_trash').items.some(item => item.from === 'active' && item.kind === 'session'));
run('empty_trash', { all: true });
assert.deepEqual(run('list_trash').items, []);

// A damaged history is never replaced
const good = localStorage.getItem('iron_workout_sessions_v1');
localStorage.setItem('iron_workout_sessions_v1', '{broken');
const quiet = console.error; console.error = () => {};
refused('log_workout', { plan, date: today }, /could not be read/);
console.error = quiet;
localStorage.setItem('iron_workout_sessions_v1', good);

// Exercises, routines, gyms
refused('save_custom_exercise', { name: 'Zercher Hold X', category: 'legs', equipment: 'barbell', primaryMuscles: ['wings'] }, /primaryMuscles/);
const custom = run('save_custom_exercise', { name: 'Zercher Hold X', category: 'legs', equipment: 'barbell', primaryMuscles: ['quads'], secondaryMuscles: ['abs', 'quads'] }).exercise;
assert.deepEqual(custom.secondaryMuscles, ['abs']);
refused('save_custom_exercise', { name: 'zercher hold x', category: 'legs', equipment: 'barbell', primaryMuscles: ['quads'] }, /already exists/);
assert.equal(run('save_custom_exercise', { exerciseId: custom.id, name: 'Zercher Hold Y' }).exercise.id, custom.id);
const routine = run('save_routine', { name: 'Push day', plan }).routine;
assert.equal(run('save_routine', { name: 'Push day 2', workoutId: history()[0].id, routineId: routine.id }).routine.id, routine.id);
{
  const current = run('save_routine', { name: 'Pair', plan }).routine;
  const edited = current.exercises.map(({ exerciseId, sets }) => ({ exerciseId, sets: sets.map(set => ({ ...set, reps: 6 })) }));
  const updated = run('update_routine', { routineId: current.id, exercises: [...edited, { exerciseId: 'lat-pulldown', sets: [{ reps: 12 }] }] }).routine;
  assert.deepEqual([updated.id, updated.name, updated.exercises.length], [current.id, 'Pair', current.exercises.length + 1]);
  assert.deepEqual([updated.exercises[0].sets[0].reps, updated.exercises.at(-1).sets[0].rest, updated.exercises.at(-1).equipment], [6, 90, 'cable']);
  const renamed = run('update_routine', { routineId: current.id, name: 'Pair 2' }).routine;
  assert.deepEqual([renamed.name, renamed.exercises.length], ['Pair 2', updated.exercises.length]);
  refused('update_routine', { routineId: current.id }, /name or exercises/);
  refused('update_routine', { routineId: 'x', name: 'y' }, /not found/);
  refused('update_routine', { routineId: current.id, exercises: [{ exerciseId: 'made-up', sets: [{ reps: 5 }] }] }, /Unknown exerciseId/);
  refused('update_routine', { routineId: current.id, exercises: [{ exerciseId: 'lat-pulldown', sets: [{ reps: 5000 }] }] }, /out of range/);
  run('delete_routine', { routineId: current.id });
}
run('start_workout', { routineId: routine.id });
run('cancel_workout');
run('delete_routine', { routineId: routine.id });
refused('delete_routine', { routineId: routine.id }, /not found/);
const gyms = run('save_gym', { name: 'Second' }).gymProfile;
assert.deepEqual([gyms.gyms.length, gyms.activeGymId], [2, 'gym-1'], 'adding a gym does not switch to it');
const second = gyms.gyms[1].id;
run('set_gym_equipment', { gymId: second, exerciseId: 'lat-pulldown', configs: [{ loadType: 'pin-loaded', machineSetting: 'seat 3' }] });
assert.equal(run('save_gym', { gymId: second, activate: true }).gymProfile.gyms[1].machines['lat-pulldown'].length, 1);
refused('set_gym_equipment', { exerciseId: 'nope', configs: [] }, /Unknown exerciseId/);
run('delete_gym', { gymId: second });
refused('delete_gym', { gymId: 'gym-1' }, /last gym/);
run('delete_custom_exercise', { exerciseId: custom.id });

// Settings
refused('update_settings', { sound: false, theme: 'neon' }, /theme/);
assert.deepEqual([run('update_settings', { sound: false, theme: 'dark', bodyWeightKg: 79 }).theme, run('get_settings').sound], ['dark', false]);
assert.ok(!('bodyWeightKg' in run('get_settings')));
assert.equal(run('open_screen', { screen: 'history' }).screen, 'history');
run('delete_workouts', { all: true });
assert.equal(history().length, 0);
app.createBackup();

// A command whose answer was lost is reported again, not repeated
const calls = [];
let offline = true;
globalThis.fetch = async (url, options) => {
  calls.push([new URL(url).pathname, JSON.parse(options.body)]);
  if (offline) throw new TypeError('offline');
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};
const link = { address: 'https://demo.example', token: 't', resolved: [] };
const command = { id: 'c1', action: 'log_workout', args: { plan, date: today }, source: 'Claude', ageMs: 0 };
await assert.rejects(app.handleRemoteCommand(link, command));
offline = false;
await app.handleRemoteCommand(link, command);
assert.equal(history().length, 1);
assert.deepEqual(calls.at(-1), ['/api/commands/c1', { ok: true, result: { alreadyApplied: true } }]);
await app.handleRemoteCommand(link, { id: 'c2', action: 'pause_workout', args: {}, source: 'Claude', ageMs: 0 });
assert.deepEqual(calls.at(-1)[1], { ok: false, error: 'No workout is in progress.' });

// Groups and machines arrive through every way of adding exercises
{
  const work = extra => ({ sets: 2, reps: 10, weight: 20, ...extra });
  const groups = [{ id: 'g', type: 'superset', restSeconds: 75 }];
  const pair = [work({ exerciseId: 'bench-press', groupId: 'g' }), work({ exerciseId: 'lat-pulldown', groupId: 'g', machineBrand: 'cybex', weightUnit: 'lbs' })];
  run('set_gym_equipment', { exerciseId: 'lat-pulldown', configs: [{ id: 'nt', brand: 'NewTech (뉴텍)', weightUnit: 'kg', loadType: 'pin-loaded' }, { id: 'cy', brand: 'Cybex (싸이벡스)', weightUnit: 'lbs', loadType: 'pin-loaded', machineSetting: 'Seat 4' }] });
  const started = run('start_workout', { plan: { groups, exercises: pair } });
  assert.equal(started.unresolvedMachines, undefined);
  const machine = started.workout.exercises[1];
  assert.deepEqual([machine.machineConfigId.endsWith(':cy'), machine.machineBrand, machine.machineSetting, machine.weightUnit], [true, 'Cybex (싸이벡스)', 'Seat 4', 'lbs']);
  assert.deepEqual([started.workout.groups.length, started.workout.groups[0].type, started.workout.groups[0].restSeconds], [1, 'superset', 75]);
  const more = run('add_exercises', { groups, exercises: [pair[0], work({ exerciseId: 'barbell-squat' }), work({ exerciseId: 'lat-pulldown', groupId: 'g', machineBrand: 'Matrix' })] });
  assert.deepEqual(more.workout.groups.map(item => item.label?.at(-1)), ['A', 'B']);
  assert.deepEqual(more.workout.exercises.slice(2).map(item => item.exerciseId), ['bench-press', 'lat-pulldown', 'barbell-squat']);
  assert.deepEqual([more.unresolvedMachines[0].reason, more.unresolvedMachines[0].machines.length], ['brand_not_registered', 2]);
  run('cancel_workout');

  const saved = run('save_routine', { name: 'Linked', plan: { groups, exercises: pair } }).routine;
  assert.deepEqual([saved.groups, saved.exercises.map(item => item.groupId)], [[{ id: 'group-0', type: 'superset', restSeconds: 75 }], ['group-0', 'group-0']]);
  assert.equal(run('update_routine', { routineId: saved.id, exercises: saved.exercises }).routine.groups.length, 1, 'what get_routine returns can be sent back');
  const regrouped = run('update_routine', { routineId: saved.id, exercises: saved.exercises, groups: [{ id: 'group-0', type: 'giant', restSeconds: 30 }] }).routine;
  assert.deepEqual(regrouped.groups, [{ id: 'group-0', type: 'giant', restSeconds: 30 }]);
  assert.deepEqual(run('update_routine', { routineId: saved.id, exercises: saved.exercises.map(({ groupId, ...item }) => item), groups: [] }).routine.groups, []);
  refused('update_routine', { routineId: saved.id, exercises: saved.exercises, groups: [{ id: 'other', type: 'giant' }] }, /groups needs/);
  run('delete_routine', { routineId: saved.id });
  run('set_gym_equipment', { exerciseId: 'lat-pulldown', configs: [] });
}
// Targets are stored where drafts keep them, and short answers leave out the rest of the workout
{
  const fast = { eccentric: 3, pause: 1, concentric: 1 }, slow = { eccentric: 4, pause: 0, concentric: 1 };
  run('start_workout', { plan: { title: 'T', exercises: [
    { exerciseId: 'bench-press', sets: [{ reps: 8, weight: 60, targetRpe: 8, tempo: fast, restSeconds: 90 }, { reps: 8, weight: 60, restSeconds: 90 }] },
    { exerciseId: 'lat-pulldown', sets: 2, reps: 10, weight: 40 },
  ] } });
  const at = index => active().exercises[index], targets = item => [item.plannedTempo, item.targetRpe, item.plannedRestSeconds, item.tempo, item.tempoSource];
  const [first, second] = at(0).sets;
  const drafted = at(0).sets[0];
  const added = run('add_sets', { exerciseItemId: at(0).id, afterSetId: first.id, sets: [{ reps: 8, tempo: fast, targetRpe: 8, plannedRestSeconds: 90, setType: 'WORKING' }], changedOnly: true });
  const inserted = at(0).sets[1];
  assert.deepEqual(targets(inserted), targets(drafted), 'an inserted set matches a drafted one');
  assert.deepEqual([inserted.plannedWeight, inserted.plannedReps, inserted.plannedSetType], [60, 8, 'WORKING']);
  assert.deepEqual([added.workout, added.workoutId, added.changedExercises.map(item => item.id), added.changedExercises[0].sets.length], [undefined, active().id, [at(0).id], 3]);
  run('update_set', { setId: second.id, tempo: slow, targetRpe: 9 });
  assert.deepEqual(targets(at(0).sets[2]), [slow, 9, 90, undefined, undefined]);
  run('update_set', { setId: second.id, tempo: null, targetRpe: null });
  assert.deepEqual(targets(at(0).sets[2]), [undefined, undefined, 90, undefined, undefined]);
  refused('update_set', { setId: second.id, tempo: { eccentric: 99, pause: 0, concentric: 0 } }, /out of range/);
  const more = run('add_exercises', { exercises: [{ exerciseId: 'barbell-squat', sets: [{ reps: 5, weight: 100, tempo: slow, targetRpe: 7.5 }, { reps: 5, weight: 100, plannedTempo: fast }] }], changedOnly: true });
  assert.deepEqual(more.changedExercises.map(item => item.exerciseId), ['barbell-squat']);
  assert.deepEqual(at(2).sets.map(item => [item.plannedTempo, item.targetRpe]), [[slow, 7.5], [fast, undefined]]);

  // A set an earlier version stored with only `tempo` is repaired by the next edit
  const session = active();
  Object.assign(session.exercises[0].sets[1], { plannedTempo: undefined, tempo: fast, tempoSource: 'recorded' });
  localStorage.setItem('iron_active_session_v1', JSON.stringify(session));
  run('update_set', { setId: inserted.id, tempo: slow });
  assert.deepEqual(targets(at(0).sets[1]).slice(3), [undefined, undefined]);

  // Performed tempo stays apart from the target
  const completed = run('complete_set', { setId: first.id, tempo: slow, rpe: 8, changedOnly: true });
  assert.deepEqual(completed.changedExercises.map(item => item.id), [at(0).id]);
  assert.deepEqual([at(0).sets[0].tempo, at(0).sets[0].tempoSource, at(0).sets[0].plannedTempo], [slow, 'recorded', fast]);
  run('update_set', { setId: first.id, tempo: fast, plannedTempo: slow });
  assert.deepEqual([at(0).sets[0].tempo, at(0).sets[0].plannedTempo], [fast, slow]);
  run('complete_set', { setId: inserted.id });
  assert.deepEqual([at(0).sets[1].tempo, at(0).sets[1].tempoSource], [slow, 'prescribed']);

  const reordered = run('reorder_sets', { exerciseItemId: at(1).id, setIds: at(1).sets.map(item => item.id).reverse(), changedOnly: true });
  assert.deepEqual(reordered.changedExercises[0].sets.map(item => item.id), at(1).sets.map(item => item.id));
  assert.equal(run('remove_set', { setId: at(1).sets[1].id, changedOnly: true }).changedExercises[0].sets.length, 1);
  assert.equal(run('update_set', { setId: at(1).sets[0].id, reps: 9 }).workout.exercises.length, 3, 'the whole workout stays the default');

  const full = run('get_active_workout').activeSession, short = run('get_active_workout', { summary: true }).activeSession;
  assert.equal(full.exercises.every(item => item.sets), true);
  assert.equal(short.currentExerciseItemId, at(0).id);
  assert.deepEqual(short.exercises.map(item => [item.setCount, item.completedSetCount, item.done, Boolean(item.sets)]), [[3, 2, false, true], [1, 0, false, false], [2, 0, false, false]]);
  assert.ok(short.exercises.every(item => item.displayName));
  run('group_exercises', { exerciseItemIds: [at(1).id, at(2).id], groupType: 'superset' });
  run('complete_set', { setId: at(0).sets[2].id });
  assert.equal(run('get_active_workout', { summary: true }).activeSession.currentExerciseItemId, at(1).id, 'a finished exercise hands over to the next one');
  run('complete_set', { setId: at(1).sets[0].id });
  assert.equal(run('get_active_workout', { summary: true }).activeSession.currentExerciseItemId, at(2).id, 'the partner of the round is current');
  run('cancel_workout');
}
console.log(`AI command tests passed (${app.commandNames.length} commands)`);
