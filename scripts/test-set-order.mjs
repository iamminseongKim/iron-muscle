import assert from 'node:assert/strict';
import { build } from 'esbuild';

const built = await build({
  stdin: { contents: "export * from './src/utils/setOrder';", resolveDir: process.cwd() },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});
const api = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);

const mk = (id, setNumber, extra = {}) => ({ id, setNumber, weight: 60, reps: 10, completed: false, ...extra });

// Fresh exercise: warmup can be inserted at index 0
const fresh = [mk('a', 1), mk('b', 2)];
assert.equal(api.firstEditableSetIndex(fresh), 0);
assert.equal(api.canInsertSetAt(fresh, 0), true);
const withWarmup = api.insertSetsAt(fresh, 0, [mk('w', 1, { setType: 'WARMUP', weight: 35 })]);
assert.deepEqual(withWarmup.map(s => [s.id, s.setNumber]), [['w', 1], ['a', 2], ['b', 3]]);

// Completed + active: cannot insert before completed or active, can insert after
const mid = [
  mk('d', 1, { completed: true }),
  mk('act', 2, { startedAt: '2027-01-01T10:00:00Z' }),
  mk('p1', 3),
  mk('p2', 4),
];
assert.equal(api.firstEditableSetIndex(mid), 2);
assert.equal(api.canInsertSetAt(mid, 0), false);
assert.equal(api.canInsertSetAt(mid, 1), false);
assert.equal(api.canInsertSetAt(mid, 2), true);
assert.throws(() => api.insertSetsAt(mid, 1, [mk('bad', 1)]));

// Move pending sets only
assert.equal(api.canMoveSet(mid, 1, 1), false, 'cannot move active set');
assert.equal(api.canMoveSet(mid, 2, -1), false, 'cannot swap with active set');
assert.equal(api.canMoveSet(mid, 2, 1), true);
const moved = api.moveSet(mid, 2, 1);
assert.deepEqual(moved.map(s => [s.id, s.setNumber]), [['d', 1], ['act', 2], ['p2', 3], ['p1', 4]]);

// reorderSetsSafe
assert.throws(() => api.reorderSetsSafe(mid, ['act', 'd', 'p1', 'p2']), 'reject moving locked sets');
const reordered = api.reorderSetsSafe(mid, ['d', 'act', 'p2', 'p1']);
assert.deepEqual(reordered.map(s => [s.id, s.setNumber]), [['d', 1], ['act', 2], ['p2', 3], ['p1', 4]]);

// suggestWarmupWeight
assert.equal(api.suggestWarmupWeight(100, 'kg'), 60);
assert.equal(api.suggestWarmupWeight(55, 'kg'), 32.5);
assert.equal(api.suggestWarmupWeight(135, 'lbs'), 80);

console.log('test-set-order: all assertions passed');
