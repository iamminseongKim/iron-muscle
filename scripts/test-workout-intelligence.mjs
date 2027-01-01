import assert from 'node:assert/strict';
import { build } from 'esbuild';

const built = await build({
  stdin: {
    contents: `
      export * from './src/utils/exerciseAlternatives';
      export * from './src/utils/autoregulation';
      export * from './src/utils/muscleRecovery';
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
  define: { 'import.meta.env': '{}' },
});

const api = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);

// --- 1. Alternative exercise recommendation ---
const catalog = [
  { id: 'chest-press-machine', name: 'Chest Press Machine', category: 'chest', equipment: 'machine', primaryMuscles: ['chest'], secondaryMuscles: ['triceps', 'deltoid_front'] },
  { id: 'db-bench', name: 'Dumbbell Bench Press', category: 'chest', equipment: 'dumbbell', primaryMuscles: ['chest'], secondaryMuscles: ['triceps', 'deltoid_front'] },
  { id: 'cable-fly', name: 'Cable Fly', category: 'chest', equipment: 'cable', primaryMuscles: ['chest'], secondaryMuscles: ['deltoid_front'] },
  { id: 'barbell-row', name: 'Barbell Row', category: 'back', equipment: 'barbell', primaryMuscles: ['lats'], secondaryMuscles: ['biceps'] },
];

const history = [
  {
    id: 's1',
    title: 'Upper',
    date: '2026-12-30',
    startTime: '2026-12-30T10:00:00Z',
    endTime: '2026-12-30T11:00:00Z',
    durationSeconds: 3600,
    completed: true,
    exercises: [
      {
        id: 'e1',
        exerciseId: 'db-bench',
        equipmentType: 'dumbbell',
        weightUnit: 'kg',
        sets: [
          { id: 'st1', setNumber: 1, weight: 30, reps: 10, completed: true, rpe: 8, rpeSource: 'recorded', setType: 'WORKING' },
        ],
      },
    ],
  },
];

const alts = api.recommendAlternativeExercises(catalog[0], catalog, {
  history,
  gymEquipmentIds: new Set(['db-bench']),
  limit: 3,
});
assert.equal(alts[0].exercise.id, 'db-bench', 'gym-owned + matching muscles + history ranks first');
assert.equal(alts[0].lastWeight, 30);
assert.equal(alts[0].lastReps, 10);
assert.ok(!alts.some(a => a.exercise.id === 'barbell-row'), 'unrelated muscle excluded');

const altsExcluded = api.recommendAlternativeExercises(catalog[0], catalog, {
  excludeIds: new Set(['db-bench']),
});
assert.ok(!altsExcluded.some(a => a.exercise.id === 'db-bench'), 'excluded id omitted');

// --- 2. Autoregulation ---
const workingBase = { id: 's1', setNumber: 1, weight: 100, reps: 8, completed: true, setType: 'WORKING', targetRpe: 8, plannedReps: 8, rpeSource: 'recorded' };
const nextSet = { id: 's2', setNumber: 2, weight: 100, reps: 8, completed: false, setType: 'WORKING', plannedRestSeconds: 90 };

assert.equal(api.computeAutoregulationSuggestion({ ...workingBase, setType: 'WARMUP', rpe: 10 }, nextSet, 'kg'), null, 'skip warmup');
assert.equal(api.computeAutoregulationSuggestion({ ...workingBase, rpe: 8.5 }, nextSet, 'kg'), null, 'ignore small +-0.5 diff');

const dropBig = api.computeAutoregulationSuggestion({ ...workingBase, rpe: 9.5, reps: 6 }, nextSet, 'kg');
assert.equal(dropBig.action, 'decrease');
assert.equal(dropBig.recommendedWeight, 95, 'rounded to 2.5kg step near -6%');
assert.equal(dropBig.restDeltaSeconds, 60);

const applied = api.applyAutoregulationToSet(nextSet, dropBig);
assert.equal(applied.weight, 95);
assert.equal(applied.plannedRestSeconds, 150);

const bump = api.computeAutoregulationSuggestion({ ...workingBase, rpe: 6.5, reps: 10 }, nextSet, 'lbs');
assert.equal(bump.action, 'increase');
assert.equal(bump.recommendedWeight, 105, 'rounded to 5lb step');

// --- 3. Muscle recovery & fractional weekly volume ---
const nowMs = Date.parse('2027-01-01T10:00:00Z');
const recoveryHistory = [
  {
    id: 'r1',
    title: 'Chest',
    date: '2026-12-31',
    startTime: '2026-12-31T10:00:00Z',
    endTime: '2026-12-31T10:00:00Z',
    durationSeconds: 1800,
    completed: true,
    exercises: [
      {
        id: 're1',
        exerciseId: 'chest-press-machine',
        equipmentType: 'machine',
        weightUnit: 'kg',
        sets: Array.from({ length: 6 }, (_, i) => ({
          id: `rs${i}`,
          setNumber: i + 1,
          weight: 60,
          reps: 10,
          completed: true,
          setType: 'WORKING',
          rpe: 9.5,
          rpeSource: 'recorded',
        })),
      },
    ],
  },
];

const stats = api.calculateMuscleRecoveryStats(recoveryHistory, catalog, nowMs);
assert.equal(stats.chest.weeklySets, 6, 'primary muscle counts 1.0 per set');
assert.equal(stats.chest.volumeTier, 'high_efficiency');
assert.equal(stats.triceps.weeklySets, 3, 'secondary muscle counts 0.5 per set (Pelland 2026)');
assert.equal(stats.triceps.volumeTier, 'low');
assert.equal(stats.chest.recoveryWindowHours, 86, '72h * 1.2 rounded for RPE >= 9.5');
assert.equal(stats.chest.recoveryPercent, Math.round((24 / 86) * 100));
assert.equal(stats.lats.recoveryPercent, 100, 'untrained muscle is 100% recovered');

console.log('test-workout-intelligence: all assertions passed');
