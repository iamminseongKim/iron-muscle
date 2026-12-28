import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { build } from 'esbuild';

globalThis.crypto ??= webcrypto;
const data = new Map();
globalThis.localStorage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key) };
globalThis.window = new EventTarget();
globalThis.document = Object.assign(new EventTarget(), { hidden: false, documentElement: {} });
globalThis.CustomEvent ??= class extends Event { constructor(type, options) { super(type); this.detail = options?.detail; } };

const built = await build({ entryPoints: ['src/services/sync/serverSync.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
const sync = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);

const session = (id, extra = {}) => ({ id, title: id, date: '2026-12-20', startTime: '2026-12-20T09:00:00Z', durationSeconds: 60, completed: true, exercises: [], ...extra });
const setSessions = (...items) => localStorage.setItem('iron_workout_sessions_v1', JSON.stringify(items));

// A small stand-in for the server.
const server = { online: true, copy: null, tokens: new Set(), requests: [], drafts: [], gate: null, info: { name: 'iron-muscle-mcp', api: 1 } };
globalThis.fetch = async (url, options) => {
  const { origin, pathname } = new URL(url);
  const token = options.headers.Authorization?.slice(7);
  const body = options.body && JSON.parse(options.body);
  const name = `${options.method} ${pathname.replace('/api/', '')}`;
  server.requests.push({ origin, name, body, token });
  if (!server.online) throw new TypeError('offline');
  const reply = (status, value) => ({ ok: status < 400, status, json: async () => value });
  if (name === 'GET info') return reply(200, server.info);
  if (name === 'POST login') {
    if (body.password !== 'right password') return reply(401, { error: 'invalid_credentials' });
    const next = `token-${server.requests.length}`;
    server.tokens.add(next);
    return reply(200, { token: next, username: body.username, mcpUrl: `${origin}/mcp`, clients: [], connections: [], backup: server.copy });
  }
  if (!server.tokens.has(token)) return reply(401, { error: 'unauthorized' });
  if (name === 'PUT backup') {
    if (server.gate) await server.gate;
    if (server.copy && body.baseRevision !== server.copy.revision) return reply(409, { error: 'conflict', backup: server.copy });
    server.copy = { revision: (server.copy?.revision ?? 0) + 1, updatedAt: '2026-12-28T00:00:00.000Z', sessions: body.backup.sessions.length };
    return reply(200, server.copy);
  }
  if (name === 'GET drafts') return reply(200, { drafts: server.drafts });
  if (name === 'POST logout') server.tokens.delete(token);
  return reply(200, {});
};
const uploads = () => server.requests.filter(item => item.name === 'PUT backup');
const code = expected => error => error.code === expected;

// Addresses
assert.equal(sync.normalizeAddress(' Demo.Example/mcp '), 'https://demo.example');
assert.equal(sync.normalizeAddress('http://localhost:8787'), 'http://localhost:8787');
assert.throws(() => sync.normalizeAddress('http://demo.example'), code('https_required'));
assert.throws(() => sync.normalizeAddress('javascript:alert(1)'), code('invalid_address'));
assert.throws(() => sync.normalizeAddress('https://user:pass@demo.example'), code('invalid_address'));
assert.throws(() => sync.normalizeAddress(''), code('invalid_address'));

// Nothing is sent until a server is linked
setSessions(session('one', { bodyWeight: 81.5 }));
localStorage.setItem('iron_active_session_v1', JSON.stringify(session('live', { completed: false })));
await sync.syncNow();
assert.deepEqual(await sync.loadDrafts(), []);
assert.equal(server.requests.length, 0);

// Server checks
server.info = { name: 'other' };
await assert.rejects(sync.checkServer('demo.example'), code('not_iron_muscle'));
server.info = { name: 'iron-muscle-mcp', api: 99 };
await assert.rejects(sync.checkServer('demo.example'), code('unsupported_version'));
server.info = { name: 'iron-muscle-mcp', api: 1 };
assert.equal(await sync.checkServer('demo.example'), 'https://demo.example');
await assert.rejects(sync.signIn('https://demo.example', 'alice', 'wrong'), code('invalid_credentials'));
assert.equal(sync.loadServerLink(), null);

// Sign-in uploads a copy without body weight or the workout in progress, and never stores the password
await sync.signIn('https://demo.example', 'alice', 'right password');
await sync.syncNow();
assert.equal(uploads().length, 1);
const sent = uploads()[0].body.backup;
assert.equal(sent.sessions.length, 1);
assert.ok(!JSON.stringify(sent).includes('bodyWeight'));
assert.equal(sent.activeSession, null);
assert.ok(![...data.values()].some(value => value.includes('right password')));
assert.equal(JSON.parse(localStorage.getItem('iron_workout_sessions_v1'))[0].bodyWeight, 81.5, 'the original keeps its body weight');

// Unchanged records are not uploaded again
await sync.syncNow();
assert.equal(uploads().length, 1);

// A change made during an upload is sent afterwards, one request at a time
let open;
server.gate = new Promise(resolve => { open = resolve; });
setSessions(session('one'), session('two'));
const first = sync.syncNow();
await new Promise(resolve => setTimeout(resolve, 5));
setSessions(session('one'), session('two'), session('three'));
const second = sync.syncNow();
assert.equal(uploads().length, 2);
open(); server.gate = null;
await Promise.all([first, second]);
assert.equal(uploads().length, 3);
assert.equal(server.copy.sessions, 3);

// Offline: the problem is recorded, draft decisions are kept, and both recover
server.online = false;
setSessions(session('one'));
sync.resolveDraft('draft-1', 'accepted');
await sync.syncNow();
assert.equal(sync.loadServerLink().problem, 'unreachable');
assert.equal(sync.loadServerLink().resolved.length, 1);
server.online = true;
const draft = id => ({ id, createdAt: '2026-12-28T00:00:00Z', source: 'Claude', workout: { title: 'Plan', exercises: [{ sourceName: 'Lift', sets: [{}] }] } });
server.drafts = [draft('draft-1'), draft('draft-2'), { id: 'broken', workout: { title: 'x', exercises: [] } }];
assert.deepEqual((await sync.loadDrafts()).map(item => item.id), ['draft-2'], 'resolved and malformed drafts are hidden');
await sync.syncNow();
assert.equal(sync.loadServerLink().problem, undefined);
assert.deepEqual(sync.loadServerLink().resolved, []);
assert.ok(server.requests.some(item => item.name === 'POST drafts/draft-1' && item.body.status === 'accepted'));

// Another device's copy is replaced only after the user agrees
server.copy = { revision: 40, updatedAt: '2026-12-29T00:00:00.000Z', sessions: 9 };
setSessions(session('one'), session('mine'));
await sync.syncNow();
assert.equal(sync.loadServerLink().problem, 'conflict');
assert.equal(sync.loadServerLink().conflict.sessions, 9);
const before = uploads().length;
await sync.syncNow();
assert.equal(uploads().length, before, 'no automatic retry while the decision is open');
await sync.syncNow({ replaceServerCopy: true });
assert.equal(server.copy.revision, 41);
assert.equal(sync.loadServerLink().problem, undefined);

// An expired sign-in stops requests; signing in again resumes without a false conflict
server.tokens.clear();
setSessions(session('one'), session('later'));
await sync.syncNow();
assert.equal(sync.loadServerLink().problem, 'signed_out');
const stopped = server.requests.length;
await sync.syncNow();
assert.equal(server.requests.length, stopped);
await sync.signIn('https://demo.example', 'alice', 'right password');
await sync.syncNow();
assert.equal(sync.loadServerLink().problem, undefined);
assert.equal(server.copy.revision, 42);

// A late response must not restore a link that was removed
server.gate = new Promise(resolve => { open = resolve; });
setSessions(session('final'));
const late = sync.syncNow();
await new Promise(resolve => setTimeout(resolve, 5));
await sync.unlinkServer();
open(); server.gate = null;
await late;
assert.equal(sync.loadServerLink(), null);

// The end of a workout is reported after the upload, survives being offline, and is reported once
server.copy = null;
await sync.signIn('https://demo.example', 'alice', 'right password');
await sync.syncNow();
{
  const stop = sync.startServerSync();
  const events = () => server.requests.filter(item => item.name === 'POST events').map(item => item.body);
  const done = session('done', { exercises: [{ id: 'x', exerciseId: 'bench-press', equipmentType: 'barbell', weightUnit: 'kg', sets: [{ id: 's', setNumber: 1, weight: 50, reps: 10, completed: true, rpe: 8, provenance: 'recorded' }] }] });
  setSessions(session('one'), done);
  server.requests.length = 0;
  window.dispatchEvent(new CustomEvent('iron_workout_finished', { detail: { session: done } }));
  await sync.syncNow();
  assert.deepEqual(server.requests.map(item => item.name), ['PUT backup', 'POST events']);
  assert.equal(events()[0].type, 'workout.finished');
  assert.deepEqual(events()[0].workout, { sessionId: 'done', title: 'done', date: '2026-12-20', durationSeconds: 60, completedSets: 1, totalVolumeKg: 500, averageRpe: 8 });

  server.online = false;
  window.dispatchEvent(new CustomEvent('iron_workout_canceled', { detail: session('stopped') }));
  await sync.syncNow();
  assert.equal(sync.loadServerLink().events.length, 1);
  server.online = true;
  server.requests.length = 0;
  await sync.syncNow();
  await sync.syncNow();
  assert.deepEqual(events().map(item => [item.type, item.workout.sessionId]), [['workout.canceled', 'stopped']]);
  assert.deepEqual(sync.loadServerLink().events, []);
  stop();
}

// Deleting server data keeps the link when it fails
await sync.signIn('https://demo.example', 'alice', 'right password');
await sync.syncNow();
server.online = false;
await assert.rejects(sync.deleteServerData(), code('unreachable'));
assert.ok(sync.loadServerLink());
server.online = true;
await sync.deleteServerData();
assert.equal(sync.loadServerLink(), null);
assert.ok(localStorage.getItem('iron_workout_sessions_v1'), 'records on this device stay');

// The copied setup guide has what an AI app needs and no secrets, in every language
const guideBuild = await build({ stdin: { contents: "export { connectionGuide } from './src/utils/connectionGuide'; export { setLanguage } from './src/i18n';", resolveDir: process.cwd() }, bundle: true, write: false, platform: 'node', format: 'esm', define: { 'import.meta.env': '{}' } });
const { connectionGuide, setLanguage } = await import(`data:text/javascript;base64,${Buffer.from(guideBuild.outputFiles[0].text).toString('base64')}`);
const guideLink = { mcpUrl: 'https://demo.example/mcp', clients: [{ id: 'client-1', name: 'Claude' }], token: 'secret-token', username: 'alice' };
for (const language of ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es', 'fr', 'de']) {
  setLanguage(language);
  const guide = connectionGuide(guideLink);
  assert.ok(guide.includes('https://demo.example/mcp') && guide.includes('(Claude): client-1'), language);
  assert.ok(!/secret-token|alice/.test(guide), language);
  if (language !== 'ko') assert.doesNotMatch(guide, /[가-힣]/, language);
}

console.log('Server link, upload, conflict, offline, and draft tests passed');
