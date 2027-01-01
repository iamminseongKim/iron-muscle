import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { build } from 'esbuild';

globalThis.crypto ??= webcrypto;
const built = await build({
  stdin: {
    contents: `
      export * from './src/utils/machineMatch';
      export * from './src/utils/aiRoutineImport';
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

const catalog = [
  { id: 'cable-crossover', name: 'Cable Crossover', category: 'chest', equipment: 'cable', primaryMuscles: ['chest'], secondaryMuscles: ['deltoid_front'] },
  { id: 'smith-squat', name: 'Smith Squat', category: 'legs', equipment: 'smith', primaryMuscles: ['quads'], secondaryMuscles: ['glutes'] },
];

const gymOneCable = {
  activeGymId: 'gym-1',
  gyms: [{
    id: 'gym-1',
    name: 'Test Gym',
    machines: {},
    sharedEquipment: {
      cable: [{ id: 'cable-1', exerciseId: '@equipment:cable', brand: 'Matrix', loadType: 'cable', weightUnit: 'kg', machineSetting: 'pin-5' }],
      smith: [{ id: 'smith-1', exerciseId: '@equipment:smith', brand: 'Hammer Strength', loadType: 'plate-loaded', weightUnit: 'kg' }],
    },
  }],
};

// 1. Single shared cable config auto-links machineConfigId/loadType/setting WITHOUT auto-assigning brand
const cableDraft = {
  title: 'Cable Day',
  exercises: [{ sourceName: 'Cable Crossover', exerciseId: 'cable-crossover', weightUnit: 'kg', executionMode: 'bilateral', sets: [{ reps: 12, weight: 15, restSeconds: 60, setType: 'WORKING', side: 'both' }] }],
};
const matchedCable = api.matchMachines(cableDraft, gymOneCable, catalog);
assert.equal(matchedCable.issues.length, 0);
assert.equal(matchedCable.draft.exercises[0].machineConfigId, 'gym-1:cable-1');
assert.equal(matchedCable.draft.exercises[0].loadType, 'cable');
assert.equal(matchedCable.draft.exercises[0].machineSetting, 'pin-5');
assert.equal(matchedCable.draft.exercises[0].machineBrand, undefined, 'brand must never be auto-assigned');

// 2. Single shared smith config behaves the same
const smithDraft = {
  title: 'Smith Day',
  exercises: [{ sourceName: 'Smith Squat', exerciseId: 'smith-squat', weightUnit: 'kg', executionMode: 'bilateral', sets: [{ reps: 10, weight: 60, restSeconds: 90, setType: 'WORKING', side: 'both' }] }],
};
const matchedSmith = api.matchMachines(smithDraft, gymOneCable, catalog);
assert.equal(matchedSmith.draft.exercises[0].machineConfigId, 'gym-1:smith-1');
assert.equal(matchedSmith.draft.exercises[0].loadType, 'plate-loaded');
assert.equal(matchedSmith.draft.exercises[0].machineBrand, undefined, 'brand must never be auto-assigned');

// 3. No gym config registered -> sessionFromImportedWorkout still defaults loadType to 'cable'
const noGymSession = api.sessionFromImportedWorkout(cableDraft, catalog);
assert.equal(noGymSession.exercises[0].loadType, 'cable');
assert.equal(noGymSession.exercises[0].equipmentType, 'cable');

// 4. Unit mismatch does not auto-link
const lbsDraft = {
  title: 'Cable lbs',
  exercises: [{ sourceName: 'Cable Crossover', exerciseId: 'cable-crossover', weightUnit: 'lbs', executionMode: 'bilateral', sets: [{ reps: 12, weight: 30, restSeconds: 60, setType: 'WORKING', side: 'both' }] }],
};
const mismatched = api.matchMachines(lbsDraft, gymOneCable, catalog);
assert.equal(mismatched.draft.exercises[0].machineConfigId, undefined);

// 5. Multiple shared cable configs do not auto-pick
const gymTwoCables = {
  activeGymId: 'gym-1',
  gyms: [{
    id: 'gym-1',
    name: 'Test Gym',
    machines: {},
    sharedEquipment: {
      cable: [
        { id: 'cable-1', exerciseId: '@equipment:cable', loadType: 'cable', weightUnit: 'kg' },
        { id: 'cable-2', exerciseId: '@equipment:cable', loadType: 'cable', weightUnit: 'kg' },
      ],
    },
  }],
};
const ambiguous = api.matchMachines(cableDraft, gymTwoCables, catalog);
assert.equal(ambiguous.draft.exercises[0].machineConfigId, undefined);

console.log('test-shared-draft-machine: all assertions passed');
