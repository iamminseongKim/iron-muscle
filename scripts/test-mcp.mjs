import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { build } from 'esbuild';

globalThis.crypto ??= webcrypto;

const built = await build({
  stdin: {
    contents: [
      "export * from './src/mcp/core';",
      "export { MCP_PROTOCOL_VERSION } from './src/mcp/types';",
      "export { AI_ROUTINE_EXAMPLE } from './src/utils/aiRoutineImport';",
    ].join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});

const { handleMcpRequest, MCP_PROTOCOL_VERSION, AI_ROUTINE_EXAMPLE } = await import(
  `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`
);

const sampleBackup = {
  format: 'iron-muscle-backup',
  version: 1,
  exportedAt: '2026-12-28T00:00:00.000Z',
  sessions: [
    {
      id: 'sess-w4d1',
      title: 'W4D1 Upper Body',
      date: '2026-12-20',
      startTime: '2026-12-20T09:00:00.000Z',
      endTime: '2026-12-20T10:00:00.000Z',
      durationSeconds: 3600,
      completed: true,
      weightUnit: 'kg',
      programId: 'prog-5w',
      programWeek: 4,
      targetCategories: ['chest', 'back'],
      exercises: [
        {
          id: 'we-1',
          exerciseId: 'bench-press',
          exerciseName: '바벨 벤치프레스',
          equipmentType: 'barbell',
          weightUnit: 'kg',
          sets: [
            { id: 's-1', setNumber: 1, weight: 80, reps: 8, completed: true, rpe: 8, rpeSource: 'recorded', setType: 'WORKING', provenance: 'recorded' },
            { id: 's-2', setNumber: 2, weight: 80, reps: 8, completed: true, rpe: 8.5, rpeSource: 'recorded', setType: 'WORKING', provenance: 'recorded' },
          ],
        },
      ],
    },
    {
      id: 'sess-w3d1',
      title: 'W3D1 Upper Body',
      date: '2026-12-13',
      startTime: '2026-12-13T09:00:00.000Z',
      durationSeconds: 3300,
      completed: true,
      weightUnit: 'kg',
      programId: 'prog-5w',
      programWeek: 3,
      targetCategories: ['chest'],
      exercises: [
        {
          id: 'we-2',
          exerciseId: 'bench-press',
          exerciseName: '바벨 벤치프레스',
          equipmentType: 'barbell',
          weightUnit: 'kg',
          sets: [
            { id: 's-3', setNumber: 1, weight: 75, reps: 8, completed: true, rpe: 8, rpeSource: 'recorded', setType: 'WORKING', provenance: 'recorded' },
          ],
        },
      ],
    },
  ],
  customExercises: [
    {
      id: 'custom-belt-squat',
      name: '벨트 스쿼트',
      nameEn: 'Belt Squat',
      category: 'legs',
      categories: ['legs'],
      equipment: 'machine',
      primaryMuscles: ['quads'],
      secondaryMuscles: ['glutes'],
      description: 'Custom test exercise',
      instructions: [],
      tips: [],
    },
  ],
  activeSession: null,
  gymProfile: { id: 'gym-1', name: 'Test Gym', machines: [] },
  routines: [],
};

const drafts = [];
const context = {
  defaultLocale: 'ko',
  store: {
    async loadBackup() {
      return structuredClone(sampleBackup);
    },
    async queueDraft(draft) {
      drafts.push(draft);
      return draft;
    },
    async listDrafts() {
      return drafts;
    },
  },
};

const call = (method, params, id = 1) => handleMcpRequest({ jsonrpc: '2.0', id, method, params }, context);
const parseText = res => JSON.parse(res.result.content[0].text);

// Protocol lifecycle
const init = await call('initialize', { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'test', version: '1.0' } });
assert.equal(init.result.protocolVersion, MCP_PROTOCOL_VERSION);
assert.equal(init.result.serverInfo.name, 'iron-muscle-mcp');
assert.ok(init.result.capabilities.tools);
assert.ok(init.result.capabilities.resources);
assert.ok(init.result.capabilities.prompts);

assert.equal(await handleMcpRequest({ jsonrpc: '2.0', method: 'notifications/initialized' }, context), null);
assert.deepEqual((await call('ping')).result, {});

const unknownMethod = await call('unknown/method');
assert.equal(unknownMethod.error.code, -32601);

// Discovery lists
const tools = (await call('tools/list')).result.tools;
assert.equal(tools.length, 11);
const resources = (await call('resources/list')).result.resources;
assert.equal(resources.length, 4);
const prompts = (await call('prompts/list')).result.prompts;
assert.equal(prompts.length, 2);

// search_exercises (ko + en + custom)
const searchKo = parseText(await call('tools/call', { name: 'search_exercises', arguments: { query: '벤치프레스', locale: 'ko' } }));
assert.ok(searchKo.count >= 1);
assert.ok(searchKo.exercises.some(e => e.id === 'bench-press'));

const searchEn = parseText(await call('tools/call', { name: 'search_exercises', arguments: { query: 'Barbell Bench Press', locale: 'en' } }));
assert.ok(searchEn.exercises.some(e => e.id === 'bench-press'));

const searchCustom = parseText(await call('tools/call', { name: 'search_exercises', arguments: { query: 'Belt Squat', locale: 'en' } }));
assert.ok(searchCustom.exercises.some(e => e.id === 'custom-belt-squat'));

// list_workouts
const listed = parseText(await call('tools/call', { name: 'list_workouts', arguments: { query: 'W4D1' } }));
assert.equal(listed.count, 1);
assert.equal(listed.workouts[0].id, 'sess-w4d1');
assert.equal(listed.dataAsOf, sampleBackup.exportedAt);

// App control exists only when the store can reach an app, and needs its own scope
const names = async ctx => (await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)).result.tools.map(tool => tool.name);
assert.ok(!(await names(context)).includes('start_workout'));
const sent = [];
const live = { ...context, store: { ...context.store, runCommand: async (action, args) => { sent.push([action, args]); return { commandId: 'c1', action, status: action === 'finish_workout' ? 'pending' : 'done', appOnline: false, result: { live: true } }; } } };
const control = async (name, args, ctx = live) => handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args || {} } }, ctx);
assert.ok((await names(live)).includes('start_workout'));
assert.equal(new Set(await names(live)).size, (await names(live)).length, 'tool names are unique');
assert.ok(!(await names({ ...live, scopes: ['workouts:read'] })).includes('start_workout'));
assert.equal((await control('start_workout', {}, { ...live, scopes: ['workouts:read'] })).error.code, -32003);
assert.equal(sent.length, 0);
assert.equal(JSON.parse((await control('get_active_workout')).result.content[0].text).live, true);
assert.match((await control('finish_workout')).result.content[0].text, /not open on the phone/);
assert.deepEqual(sent.map(item => item[0]), ['get_active_workout', 'finish_workout']);
assert.equal((await control('start_workout', {}, context)).error.code, -32601);

// get_workout_detail
const detail = parseText(await call('tools/call', { name: 'get_workout_detail', arguments: { sessionId: 'sess-w4d1' } }));
assert.equal(detail.title, 'W4D1 Upper Body');
assert.equal(detail.summary.totalSets, 2);
assert.equal(detail.summary.totalVolumeKg ?? detail.summary.totalVolume, 1280);

// Missing workout returns isError
const missing = await call('tools/call', { name: 'get_workout_detail', arguments: { sessionId: 'does-not-exist' } });
assert.equal(missing.result.isError, true);

// get_progress_summary
const progress = parseText(await call('tools/call', { name: 'get_progress_summary', arguments: { exerciseId: 'bench-press' } }));
assert.equal(progress.sessions.length, 2);
assert.ok(progress.sessions[0].estimated1RmKg > progress.sessions[1].estimated1RmKg);

// get_active_workout, get_gym_profile, list_routines
assert.equal(parseText(await call('tools/call', { name: 'get_active_workout', arguments: {} })).activeSession, null);
assert.equal(parseText(await call('tools/call', { name: 'get_gym_profile', arguments: {} })).gymProfile.name, 'Test Gym');
assert.equal(parseText(await call('tools/call', { name: 'list_routines', arguments: {} })).count, 0);

// queue_workout_draft: valid payload queued without mutating sampleBackup or adding brand
const queued = parseText(await call('tools/call', { name: 'queue_workout_draft', arguments: { raw: AI_ROUTINE_EXAMPLE, source: 'pickle' } }));
assert.equal(queued.queued, true);
assert.equal(queued.status, 'pending');
assert.equal(drafts.length, 1);
assert.equal(drafts[0].source, 'pickle');
assert.equal(drafts[0].workout.exercises[0].machineBrand, undefined);
assert.equal(sampleBackup.sessions.length, 2, 'existing sessions must remain untouched');

// queue_workout_draft: invalid payload rejected
const invalidDraft = await call('tools/call', { name: 'queue_workout_draft', arguments: { raw: '{"broken": true}' } });
assert.equal(invalidDraft.result.isError, true);
assert.equal(drafts.length, 1);

// The import format is reachable through tools alone, for clients without resource support
const guide = (await call('tools/call', { name: 'get_workout_import_guide', arguments: {} })).result.content[0].text;
assert.ok(guide.includes('restSeconds') && guide.includes('primaryMuscles') && guide.includes(AI_ROUTINE_EXAMPLE));

// Scopes limit discovery, tools, and resources
const scoped = (scopes, method, params) => handleMcpRequest({ jsonrpc: '2.0', id: 1, method, params }, { ...context, scopes });
const readOnly = ['workouts:read'];
const readOnlyTools = (await scoped(readOnly, 'tools/list')).result.tools.map(tool => tool.name);
assert.ok(readOnlyTools.includes('list_workouts') && readOnlyTools.includes('get_workout_import_guide'));
assert.ok(!readOnlyTools.includes('queue_workout_draft') && !readOnlyTools.includes('get_gym_profile'));
assert.equal((await scoped(readOnly, 'tools/call', { name: 'queue_workout_draft', arguments: { raw: AI_ROUTINE_EXAMPLE } })).error.code, -32003);
assert.equal(drafts.length, 1, 'a read-only token must not queue drafts');
assert.equal((await scoped(readOnly, 'resources/read', { uri: 'iron://profile/gym' })).error.code, -32003);
assert.ok((await scoped(readOnly, 'tools/call', { name: 'list_workouts', arguments: {} })).result);
assert.equal((await scoped([], 'tools/call', { name: 'list_workouts', arguments: {} })).error.code, -32003);
assert.deepEqual((await scoped([], 'resources/list')).result.resources.map(item => item.uri), ['iron://schema/workout-import']);

// Every published tool and resource has an explicit scope decision
assert.deepEqual((await scoped([], 'tools/list')).result.tools.map(tool => tool.name), ['get_workout_import_guide']);

// Resources
for (const resource of resources) {
  const res = await call('resources/read', { uri: resource.uri });
  assert.equal(res.result.contents[0].uri, resource.uri);
  assert.ok(res.result.contents[0].text.length > 0);
}

// Prompts
const planPrompt = await call('prompts/get', { name: 'plan_today_workout', arguments: { focus: 'W4D2 Lower', locale: 'ko' } });
assert.ok(planPrompt.result.messages[0].content.text.includes('W4D2 Lower'));
assert.ok(planPrompt.result.messages[0].content.text.includes('queue_workout_draft'));

const reviewPrompt = await call('prompts/get', { name: 'review_training_block', arguments: { days: '14', locale: 'ko' } });
assert.ok(reviewPrompt.result.messages[0].content.text.includes('14'));

console.log('MCP core protocol, tools, resources, and prompts tests passed');

// Routine detail and exercise history
{
  const backup = structuredClone(sampleBackup);
  backup.routines = [{ id: 'r1', name: 'Push', exercises: [] }];
  const work = (id, date, unit, sets, exerciseId = 'bench-press') => ({
    id, title: id, date, startTime: `${date}T09:00:00.000Z`, durationSeconds: 60, completed: true, weightUnit: 'kg',
    exercises: [{ id: `${id}-x`, exerciseId, equipmentType: 'barbell', weightUnit: unit, sets: sets.map(([weight, reps, rpe, setType = 'WORKING'], index) => ({ id: `${id}-${index}`, setNumber: index + 1, weight, reps, rpe, setType, completed: true, provenance: 'recorded' })) }],
  });
  backup.sessions = [
    work('old', '2026-11-01', 'kg', [[90, 3, 10], [150, 5, null, 'WARMUP']]),
    work('mid', '2026-11-08', 'lbs', [[198.416, 3, 10], [176.37, 8, 9]]),
    work('new', '2026-11-15', 'kg', [[80, 10, 9]]),
    work('assist', '2026-11-15', 'kg', [[-30, 8, 8], [-20, 6, 9]], 'assisted-pull-up'),
  ];
  const own = { ...context, store: { ...context.store, loadBackup: async () => structuredClone(backup) } };
  const run = async (name, args = {}, target = own) => {
    const response = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, target);
    return response.error ? response : { isError: response.result.isError, ...JSON.parse(response.result.content[0].text) };
  };
  assert.equal((await run('get_routine', { routineId: 'r1' })).routine.name, 'Push');
  assert.equal((await run('get_routine', { routineId: 'nope' })).isError, true);
  assert.match((await run('get_routine')).error, /routineId is required/);

  const history = await run('get_exercise_history', { exerciseId: 'bench-press', limit: 2 });
  assert.deepEqual(history.sessions.map(item => item.sessionId), ['new', 'mid']);
  assert.equal(history.totalSessions, 3);
  assert.deepEqual([history.personalRecords.heaviestSet.sessionId, history.personalRecords.heaviestSet.weightKg], ['old', 90], 'an equal later lift is not a new record, and warm-ups do not count');
  assert.equal(history.personalRecords.bestEstimated1Rm.sessionId, 'new');
  assert.deepEqual(history.estimated1RmTrend.points.map(item => item.date), ['2026-11-08', '2026-11-15']);
  assert.deepEqual([history.sessions[1].exercises[0].sets[1].weight, history.sessions[1].exercises[0].sets[1].rpe], [176.37, 9]);
  const assisted = await run('get_exercise_history', { exerciseId: 'assisted-pull-up' });
  assert.equal(assisted.personalRecords.heaviestSet.weightKg, -20);
  assert.equal(assisted.personalRecords.bestEstimated1Rm, null);
  assert.equal((await run('get_exercise_history', { exerciseId: 'no-such' })).isError, true);

  // Records exist only where the store can keep them
  const names = async target => (await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, target)).result.tools.map(item => item.name);
  assert.ok(!(await names(own)).some(name => /body_composition|webhook|draft_status|feedback/.test(name)));

  const saved = new Map();
  const at = (kind, key) => `${kind} ${key}`;
  const full = { ...own, store: { ...own.store, records: {
    get: async (kind, key) => structuredClone(saved.get(at(kind, key)) ?? null),
    put: async (kind, key, value) => void saved.set(at(kind, key), structuredClone(value)),
    list: async (kind, { from = '', to = '9999', limit }) => [...saved].filter(([name]) => name.startsWith(`${kind} `) && name.slice(kind.length + 1) >= from && name.slice(kind.length + 1) <= to).sort(([a], [b]) => b.localeCompare(a)).slice(0, limit).map(([, value]) => structuredClone(value)),
  } } };
  const go = (name, args) => run(name, args, full);

  const inbody = { date: '2026-12-01', weightKg: 80, skeletalMuscleKg: 36.2, bodyFatKg: 16, bodyFatPercent: 20, segmentalMuscleKg: { leftArm: 3.4, trunk: 28 } };
  const first = await go('save_body_composition', inbody);
  assert.deepEqual([first.saved, first.warnings], [true, []]);
  const again = await go('save_body_composition', { date: '2026-12-01', weightKg: 79 });
  assert.equal(again.isError, true);
  assert.equal(again.existing.weightKg, 80, 'the earlier record is shown and kept');
  const replaced = await go('save_body_composition', { date: '2026-12-01', weightKg: 79, bodyFatKg: 16, bodyFatPercent: 30, overwrite: true });
  assert.equal(replaced.replaced, true);
  assert.equal(replaced.warnings.length, 1, 'numbers that disagree are reported');
  assert.equal(replaced.record.skeletalMuscleKg, undefined);
  for (const bad of [{ date: '2026-02-30', weightKg: 80 }, { date: '2999-01-01', weightKg: 80 }, { date: '2026-12-02' }, { date: '2026-12-02', weightKg: '80' }, { date: '2026-12-02', weightkg: 80 }, { date: '2026-12-02', segmentalFatKg: { arm: 1 } }]) {
    assert.equal((await go('save_body_composition', bad)).isError, true, JSON.stringify(bad));
  }
  await go('save_body_composition', { date: '2026-12-08', weightKg: 78.5, skeletalMuscleKg: 36 });
  await go('save_body_composition', { date: '2026-12-15', weightKg: 78.1, skeletalMuscleKg: 36.4 });
  assert.deepEqual((await go('list_body_composition', { to: '2026-12-08' })).records.map(item => item.date), ['2026-12-08', '2026-12-01']);
  const trend = await go('get_body_composition_trend', { count: 3 });
  assert.deepEqual([trend.changes.weightKg.change, trend.changes.weightKg.changeSincePrevious, trend.changes.skeletalMuscleKg.change, trend.changes.bodyFatKg], [-0.9, -0.4, 0.4, null]);

  const today = new Date().toISOString().slice(0, 10);
  await go('save_daily_condition', { date: today, sleepHours: 6.5, fatigue: 7, jointPain: [{ area: 'left knee', intensity: 3 }] });
  const condition = (await go('save_daily_condition', { date: today, headache: true, jointPain: [] })).condition;
  assert.deepEqual([condition.sleepHours, condition.headache, condition.jointPain], [6.5, true, []]);
  assert.equal((await go('save_daily_condition', { date: today, note: 'x', mode: 'replace' })).condition.sleepHours, undefined);
  assert.equal((await go('save_daily_condition', { date: today })).isError, true);
  assert.equal((await go('get_daily_condition', { days: 1 })).count, 1);
  assert.equal((await go('get_daily_condition', { date: '2026-01-01' })).condition, null);

  await go('save_session_feedback', { sessionId: 'new', note: 'good', exercises: [{ exerciseItemId: 'new-x', stimulus: 4, failureTypes: ['STRENGTH', 'BREATHING'] }] });
  await go('save_session_feedback', { sessionId: 'new', conditionNote: 'slept badly', exercises: [{ exerciseItemId: 'new-x', note: 'wrist', pain: [{ area: 'wrist', intensity: 2 }] }] });
  const { feedback } = await go('get_workout_detail', { sessionId: 'new' });
  assert.deepEqual([feedback.note, feedback.conditionNote, feedback.exercises.length, feedback.exercises[0].stimulus, feedback.exercises[0].note], ['good', 'slept badly', 1, 4, 'wrist']);
  assert.equal((await go('get_workout_detail', { sessionId: 'old' })).feedback, null);
  const fresh = (await go('save_session_feedback', { sessionId: 'new', stimulus: 2, mode: 'replace' })).feedback;
  assert.deepEqual([fresh.note, fresh.exercises, fresh.stimulus], [undefined, undefined, 2]);
  assert.equal((await go('save_session_feedback', { sessionId: 'gone', note: 'x' })).isError, true);
  assert.equal((await go('save_session_feedback', { sessionId: 'new', exercises: [{ exerciseItemId: 'old-x', note: 'x' }] })).isError, true);

  // Reading and writing need different permissions, and every tool says which it does
  const reader = { ...full, scopes: ['profile:read'] };
  assert.equal((await run('list_body_composition', {}, reader)).count, 3);
  assert.equal((await run('save_daily_condition', { date: today, note: 'x' }, reader)).error.code, -32003);
  const { tools } = (await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, full)).result;
  for (const item of tools) assert.ok(typeof item.annotations?.readOnlyHint === 'boolean' && item.inputSchema.type === 'object', item.name);
}

console.log('MCP record, routine, and exercise history tests passed');

// Groups, machines, brand history, and structured output
{
  const { schemaProblem } = await import('./schema-check.mjs');
  const config = (id, brand, weightUnit, extra) => ({ id, exerciseId: 'lat-pulldown', brand, weightUnit, loadType: 'pin-loaded', ...extra });
  const gym = { id: 'gym-2', name: 'Main', includeFreeWeights: true, updatedAt: '', machines: { 'lat-pulldown': [config('nt', 'NewTech (뉴텍)', 'kg'), config('cy', 'Cybex (싸이벡스)', 'lbs'), config('cy2', 'Cybex (싸이벡스)', 'lbs', { loadType: 'plate-loaded' })] } };
  const done = (id, date, machineBrand, weightUnit, weight) => ({ id, title: id, date, startTime: `${date}T09:00:00.000Z`, durationSeconds: 60, completed: true, weightUnit: 'kg', exercises: [
    { id: `${id}-x`, exerciseId: 'lat-pulldown', equipmentType: 'machine', weightUnit, machineBrand, groupId: 'g1', groupType: 'superset', groupLabel: '슈퍼세트 A-1', sets: [{ id: `${id}-1`, setNumber: 1, weight, reps: 10, completed: true, rpe: 8, plannedRestSeconds: 90, provenance: 'recorded' }] },
  ] });
  const routine = { format: 'iron-muscle-routine', version: 1, id: 'r', name: 'R', exercises: ['bench-press', 'lat-pulldown'].map(exerciseId => ({ exerciseId, name: exerciseId, equipment: 'machine', mode: 'bilateral', group: 3, groupType: 'giant', sets: [{ reps: 8, rest: 45, side: 'both' }] })) };
  const backup = { ...structuredClone(sampleBackup), gymProfile: { activeGymId: 'gym-2', gyms: [{ ...gym, id: 'gym-1', machines: {} }, gym] }, routines: [routine], sessions: [done('s3', '2026-12-03', 'Cybex (싸이벡스)', 'lbs', 110), done('s2', '2026-12-02', 'NewTech (뉴텍)', 'kg', 55), done('s1', '2026-12-01', undefined, 'kg', 40)] };
  const queued = [];
  const own = { ...context, store: { loadBackup: async () => structuredClone(backup), queueDraft: async draft => { queued.push(draft); return draft; } } };
  const { tools } = (await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, own)).result;
  const run = async (name, args = {}) => {
    const { result } = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, own);
    const text = result.content[0].text;
    if (result.isError) return { isError: true, ...JSON.parse(text) };
    const value = JSON.parse(JSON.stringify(result.structuredContent));
    assert.equal(schemaProblem(value, tools.find(item => item.name === name).outputSchema), null, name);
    if (name !== 'get_workout_import_guide') assert.deepEqual(value, JSON.parse(text), 'both forms of the result agree');
    return value;
  };
  const lat = extra => ({ name: 'Lat Pulldown', exerciseId: 'lat-pulldown', sets: 2, reps: 10, ...extra });
  const queue = (exercises, groups) => run('queue_workout_draft', { raw: JSON.stringify({ title: 'T', groups, exercises }) });

  const good = await queue([lat({ machineBrand: '뉴텍', weightUnit: 'kg', loadType: 'pin-loaded', groupId: 'a' }), { name: 'Barbell Bench Press', groupId: 'a' }], [{ id: 'a', type: 'compound', restSeconds: 120 }]);
  assert.deepEqual([good.groupCount, good.unresolvedExercises, good.unresolvedDetails, good.ignoredFields], [1, [], [], []]);
  assert.deepEqual([queued[0].workout.exercises[0].machineConfigId, queued[0].workout.exercises[0].machineBrand, queued[0].workout.groups[0].restSeconds], ['gym-2:nt', 'NewTech (뉴텍)', 120]);
  const reasonOf = async extra => (await queue([lat(extra)])).unresolvedDetails[0]?.reason;
  assert.equal(await reasonOf({}), undefined, 'a brand is never required or assigned');
  assert.equal(queued.at(-1).workout.exercises[0].machineBrand, undefined);
  assert.equal(await reasonOf({ machineBrand: 'Matrix' }), 'brand_not_registered');
  assert.equal(queued.at(-1).workout.exercises[0].machineBrand, 'Matrix', 'the brand text is kept');
  assert.equal(await reasonOf({ machineBrand: 'Cybex' }), 'unit_mismatch', 'the unit defaults to kg');
  assert.equal(await reasonOf({ machineBrand: 'Cybex', weightUnit: 'lbs' }), 'ambiguous_machine');
  assert.equal(await reasonOf({ machineBrand: 'NewTech', loadType: 'plate-loaded' }), 'load_type_mismatch');
  assert.equal(await reasonOf({ machineBrand: 'Cybex', weightUnit: 'lbs', loadType: 'plate-loaded' }), undefined);
  assert.equal(queued.at(-1).workout.exercises[0].machineConfigId, 'gym-2:cy2');
  assert.equal(await reasonOf({ machineConfigId: 'gym-2:cy', weightUnit: 'lbs' }), undefined);
  const mixed = await queue([{ name: 'No such thing' }, { name: 'Barbell Bench Press', machineBrand: 'Cybex' }]);
  assert.deepEqual(mixed.unresolvedDetails.map(item => item.reason), ['exercise_not_found', 'no_machine_registered']);
  assert.equal(mixed.unresolvedExercises[0], 'No such thing');
  assert.match(mixed.unresolvedExercises[1], /^Barbell Bench Press: no machine/);
  assert.equal((await queue([lat({ groupId: 'z' })], [{ id: 'a', type: 'compound' }])).isError, true);

  const all = await run('get_exercise_history', { exerciseId: 'lat-pulldown' });
  assert.deepEqual(all.sessions.map(item => [item.exercises[0].machineBrand, item.exercises[0].weightUnit]), [['Cybex (싸이벡스)', 'lbs'], ['NewTech (뉴텍)', 'kg'], [null, 'kg']]);
  assert.equal(all.machines.length, 3);
  assert.equal(all.personalRecords.heaviestSet.machineBrand, 'NewTech (뉴텍)');
  const cybex = await run('get_exercise_history', { exerciseId: 'lat-pulldown', machineBrand: '싸이벡스' });
  assert.deepEqual([cybex.totalSessions, cybex.sessions[0].sessionId, cybex.personalRecords.heaviestSet.weightUnit, cybex.machines.length], [1, 's3', 'lbs', 3]);
  const none = await run('get_exercise_history', { exerciseId: 'lat-pulldown', machineBrand: 'Prime' });
  assert.deepEqual([none.totalSessions, none.personalRecords.heaviestSet], [0, null]);
  backup.sessions[0].exercises[0].machineConfigId = 'gym-2:cy';
  backup.sessions.push({ ...done('s0', '2026-11-30', 'Cybex (싸이벡스)', 'lbs', 90) });
  backup.sessions.at(-1).exercises[0].machineConfigId = 'gym-2:cy2';
  const exact = await run('get_exercise_history', { exerciseId: 'lat-pulldown', machineConfigId: 'gym-2:cy2' });
  assert.deepEqual([exact.totalSessions, exact.sessions[0].sessionId, exact.personalRecords.heaviestSet.sessionId, exact.machineConfigId], [1, 's0', 's0', 'gym-2:cy2']);
  assert.deepEqual(exact.machines.map(item => [item.sessions, item.machineConfigIds]), [[2, ['gym-2:cy', 'gym-2:cy2']], [1, []], [1, []]]);
  assert.equal((await run('get_exercise_history', { exerciseId: 'lat-pulldown', machineBrand: 'Cybex' })).totalSessions, 2);
  assert.equal((await run('get_exercise_history', { exerciseId: 'lat-pulldown', machineBrand: 'NewTech', machineConfigId: 'gym-2:cy' })).totalSessions, 0, 'both filters apply');
  backup.activeSession = { ...done('now', '2026-12-04', undefined, 'kg', 40), completed: false };
  const brief = (await run('get_active_workout', { summary: true })).activeSession;
  assert.deepEqual([brief.currentExerciseItemId, brief.exercises[0].done, brief.exercises[0].sets], [null, true, undefined]);
  assert.equal((await run('get_active_workout')).activeSession.exercises[0].sets.length, 1);
  backup.activeSession = null;

  const { routine: shown } = await run('get_routine', { routineId: 'r' });
  assert.deepEqual([shown.groups, shown.exercises[0].groupId], [[{ id: 'group-3', type: 'giant', restSeconds: 45 }], 'group-3']);
  const detail = await run('get_workout_detail', { sessionId: 's3' });
  assert.deepEqual(detail.groups, [{ id: 'g1', type: 'superset', label: '슈퍼세트 A', restSeconds: 90, exerciseItemIds: ['s3-x'] }]);
  for (const [name, args] of [['search_exercises', { query: 'lat' }], ['list_workouts'], ['get_progress_summary'], ['get_progress_summary', { exerciseId: 'lat-pulldown' }], ['get_active_workout'], ['get_gym_profile'], ['list_routines'], ['get_workout_import_guide']]) await run(name, args);
  assert.match((await run('get_workout_import_guide')).guide, /"groups"[\s\S]*machineBrand/);

  // Every tool that can appear has both schemas and annotations
  const everything = { ...own, store: { ...own.store, draftStatus: async () => [], records: {}, webhooks: {}, runCommand: async () => null } };
  const offered = (await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, everything)).result.tools;
  assert.ok(offered.length > 50);
  for (const item of offered) assert.ok(item.outputSchema?.type === 'object' && item.inputSchema.type === 'object' && ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'].every(key => typeof item.annotations[key] === 'boolean'), item.name);

  const version = async protocolVersion => (await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion } }, own)).result.protocolVersion;
  assert.deepEqual([await version('2024-11-05'), await version('2025-03-26'), await version('2025-06-18'), await version('2025-11-25'), await version(undefined)], ['2025-03-26', '2025-03-26', '2025-06-18', '2025-06-18', '2025-03-26']);
}
console.log('MCP groups, machine matching, brand history, and structured output tests passed');
