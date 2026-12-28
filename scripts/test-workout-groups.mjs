import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { build } from 'esbuild';

globalThis.crypto ??= webcrypto;
const built = await build({ stdin: { contents: "export * from './src/utils/workoutGroups'; export * from './src/utils/workoutFlow';", resolveDir: process.cwd() }, bundle: true, write: false, platform: 'node', format: 'esm', define: { 'import.meta.env': '{}' } });
const api = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);

const T0 = Date.parse('2026-12-28T10:00:00Z');
const at = seconds => new Date(T0 + seconds * 1000);
const exercise = (id, count = 2, extra = {}) => ({ id, exerciseId: id, equipmentType: 'barbell', weightUnit: 'kg', ...extra,
  sets: Array.from({ length: count }, (_, i) => ({ id: `${id}${i + 1}`, setNumber: i + 1, weight: 50, reps: 10, completed: false, rpe: null, provenance: 'recorded' })) });
const session = exercises => ({ id: 's', title: 't', date: '2026-12-28', startTime: at(0).toISOString(), durationSeconds: 0, completed: false, pausedSeconds: 0, exercises });
const complete = (value, ...ids) => ({ ...value, exercises: value.exercises.map(ex => ({ ...ex, sets: ex.sets.map(set => ids.includes(set.id) ? { ...set, completed: true, completedAt: at(10).toISOString(), completionPausedSeconds: 0 } : set) })) });
const link = (exercises, ids, name = 'S') => api.linkWorkoutExercises(exercises, ids, 'superset', name);

// Linking moves members together, in workout order, whatever order they were chosen in
let list = link([exercise('a'), exercise('x'), exercise('b'), exercise('y')], ['b', 'a']);
assert.deepEqual(list.map(ex => [ex.id, ex.groupLabel]), [['a', 'S A-1'], ['b', 'S A-2'], ['x', undefined], ['y', undefined]]);
list = link(list, ['x', 'y']);
assert.deepEqual(list.map(ex => ex.groupLabel), ['S A-1', 'S A-2', 'S B-1', 'S B-2']);
// A freed letter is reused and never given twice
list = link(api.unlinkWorkoutExercise(list, 'a'), ['a', 'b']);
assert.deepEqual(list.map(ex => ex.groupLabel), ['S A-1', 'S A-2', 'S B-1', 'S B-2']);
// Taking one of three out numbers the rest again; one left over is no group
const three = link([exercise('a'), exercise('b'), exercise('c')], ['a', 'b', 'c']);
assert.deepEqual(api.unlinkWorkoutExercise(three, 'a').map(ex => ex.groupLabel), [undefined, 'S A-1', 'S A-2']);
assert.ok(api.removeWorkoutExercise(link([exercise('a'), exercise('b')], ['a', 'b']), 'a').every(ex => !ex.groupId));

// Completing sets one by one: no rest until every member finished the round
const start = session([...link([exercise('a'), exercise('b')], ['a', 'b']), exercise('z')]);
const group = start.exercises[0].groupId;
assert.deepEqual(api.afterSet(start, 'a', 'a1'), { kind: 'none' });
assert.deepEqual(api.afterSet(complete(start, 'a1'), 'a', 'a1'), { kind: 'next', exerciseId: 'b', setId: 'b1' });
assert.deepEqual(api.afterSet(complete(start, 'b1'), 'b', 'b1'), { kind: 'next', exerciseId: 'a', setId: 'a1' });
assert.deepEqual(api.afterSet(complete(start, 'a1', 'b1'), 'b', 'b1'), { kind: 'rest', last: false });
assert.deepEqual(api.afterSet(complete(start, 'a1', 'a2'), 'a', 'a2'), { kind: 'next', exerciseId: 'b', setId: 'b1' }, 'a member that is behind catches up first');
assert.deepEqual(api.afterSet(complete(start, 'a1', 'a2', 'b1', 'b2'), 'b', 'b2'), { kind: 'rest', last: true });
assert.deepEqual(api.afterSet(complete(start, 'z1'), 'z', 'z1'), { kind: 'rest', last: false });
// Different set counts: the last rounds have fewer exercises
const uneven = session(link([exercise('a', 1), exercise('b', 2)], ['a', 'b']));
assert.deepEqual(api.afterSet(complete(uneven, 'a1', 'b1'), 'b', 'b1'), { kind: 'rest', last: false });
assert.deepEqual(api.afterSet(complete(uneven, 'b1', 'b2'), 'b', 'b2'), { kind: 'next', exerciseId: 'a', setId: 'a1' }, 'a skipped shorter exercise is not forgotten');
assert.deepEqual(api.afterSet(complete(uneven, 'a1', 'b1', 'b2'), 'b', 'b2'), { kind: 'rest', last: true });

// Completing a round
const values = { a1: { weight: 60, reps: 8 }, b1: { weight: 20, reps: 12 } };
const survey = { rpe: 8, stimulusFeedback: 4, failureType: 'NONE', comment: ' ok ' };
const first = api.completeRound(start, group, 1, values, survey, at(5), at(40));
const sets = first.session.exercises.map(ex => ex.sets);
assert.deepEqual([first.exerciseId, first.setId], ['b', 'b1']);
assert.deepEqual([sets[0][0].weight, sets[0][0].reps, sets[0][0].rpe, sets[0][0].comment, sets[1][0].weight, sets[1][0].completed], [60, 8, 8, 'ok', 20, true]);
assert.ok(!sets[0][1].completed && !sets[2][0].completed, 'only this round is completed');
assert.equal(api.currentRound(api.groupRounds(first.session.exercises, group)).number, 2);
// The next round records the rest since this one
const second = api.completeRound(first.session, group, 2, {}, null, at(130), at(170));
assert.equal(second.session.exercises[0].sets[1].restSeconds, 90);
assert.equal(second.session.exercises[0].sets[1].restKind, 'round');
assert.equal(api.currentRound(api.groupRounds(second.session.exercises, group)), undefined);
assert.equal(api.completeRound(second.session, group, 2, {}, null, at(171)), null);
// A set already completed on its card keeps its own record
const partial = complete(start, 'a1');
const filled = api.completeRound(partial, group, 1, { ...values }, survey, at(20), at(40)).session;
assert.deepEqual(filled.exercises[0].sets[0], partial.exercises[0].sets[0]);
assert.equal(filled.exercises[1].sets[0].rpe, 8);
// Drop sets keep the entered value
const drop = session(start.exercises.map(ex => ex.id === 'a' ? { ...ex, sets: ex.sets.map(set => ({ ...set, setType: 'DROP_SET', dropSegments: [{ weight: 50, reps: 10 }, { weight: 40, reps: 8 }] })) } : ex));
const dropped = api.completeRound(drop, group, 1, values, null, at(5), at(40)).session.exercises[0].sets[0];
assert.deepEqual([dropped.weight, dropped.dropSegments], [60, [{ weight: 60, reps: 8 }, { weight: 40, reps: 8 }]]);

// Replacing an exercise after round 1 keeps the rounds aligned
const replaced = session(api.replaceWorkoutExercise(complete(start, 'a1', 'b1').exercises, 'a', { exerciseId: 'n', equipmentType: 'machine' }));
assert.deepEqual(api.groupRounds(replaced.exercises, group).map(round => round.items.map(item => item.exercise.exerciseId)), [['a', 'b'], ['n', 'b']]);

console.log('Workout group tests passed');
