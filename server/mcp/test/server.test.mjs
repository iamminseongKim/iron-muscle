import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createLink, findUserByName, redeemLink, revokeAccess } from '../src/accounts.mjs';
import { createApp } from '../src/app.mjs';
import { schemaProblem } from '../../../scripts/schema-check.mjs';
import { openDatabase, saveBackup } from '../src/db.mjs';
import { firstRun } from '../src/setup.mjs';
import { createWebhooks, isPublicAddress } from '../src/webhooks.mjs';

const REDIRECT = 'https://assistant.example/callback';
const PASSWORD = 'correct horse battery';
const ALL_SCOPES = 'workouts:read profile:read routines:write app:control offline_access';
let directory, databasePath, db, server, webhooks, issuer;

const backupFor = name => JSON.stringify({
  format: 'iron-muscle-backup', version: 1, exportedAt: '2026-12-28T00:00:00.000Z', customExercises: [], activeSession: null, gymProfile: null, routines: [],
  sessions: [{
    id: `session-${name}`, title: `${name} workout`, date: '2026-12-20', startTime: '09:00', durationSeconds: 60, completed: true, exercises: [],
  }],
});

async function listen(port = 0) {
  // The issuer must be known before the app exists, so reserve the port first.
  const { createServer } = await import('node:net');
  const probe = createServer();
  await new Promise(resolve => probe.listen(port, '127.0.0.1', resolve));
  const chosen = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  issuer = `http://127.0.0.1:${chosen}`;
  ({ server, webhooks } = createApp({ db, issuer, maxUsers: 2, answerMs: 1500, webhookOptions: { allowPrivate: true, retryMs: [0, 0, 0] } }));
  await new Promise(resolve => server.listen(chosen, '127.0.0.1', resolve));
}

/** Minimal browser: keeps cookies by path and does not follow redirects by itself. */
function browser() {
  const jar = new Map();
  return async (url, { form, headers = {} } = {}) => {
    const target = new URL(url, issuer);
    const cookie = [...jar.values()].filter(item => target.pathname.startsWith(item.path)).map(item => item.pair).join('; ');
    const response = await fetch(target, {
      method: form ? 'POST' : 'GET', redirect: 'manual',
      headers: { ...(cookie ? { cookie } : {}), ...headers },
      body: form ? new URLSearchParams(form) : undefined,
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split('; ');
      const path = attributes.find(item => /^path=/i.test(item))?.slice(5) || '/';
      jar.set(`${pair.split('=')[0]} ${path}`, { pair, path });
    }
    return response;
  };
}

/** Each sign-in comes from its own address, so the login limits only apply where a test wants them. */
let visitors = 0;
const visitor = () => ({ 'x-real-ip': `192.0.2.${++visitors}` });

const post = (path, form) => fetch(`${issuer}${path}`, { method: 'POST', body: new URLSearchParams(form) });

async function startLogin(visit, overrides = {}) {
  const verifier = randomBytes(32).toString('base64url');
  const query = new URLSearchParams({
    client_id: 'assistant', response_type: 'code', redirect_uri: REDIRECT, state: 'xyz', scope: ALL_SCOPES, resource: `${issuer}/mcp`,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', ...overrides,
  });
  for (const [key, value] of [...query]) if (value === 'undefined') query.delete(key);
  const response = await visit(`/auth?${query}`);
  return { verifier, response, location: response.headers.get('location') };
}

async function signIn(username, overrides) {
  const visit = browser();
  const { verifier, location } = await startLogin(visit, overrides);
  assert.match(location, /^\/interaction\//);
  let step = await visit(`${location}/login`, { form: { username, password: PASSWORD }, headers: visitor() });
  assert.equal(step.status, 303);
  step = await visit(step.headers.get('location'));
  const consent = step.headers.get('location');
  const page = await (await visit(consent)).text();
  assert.ok(page.includes(username) && page.includes('assistant.example'));
  step = await visit(`${consent}/confirm`, { form: {} });
  step = await visit(step.headers.get('location'));
  const callback = new URL(step.headers.get('location'));
  assert.equal(`${callback.origin}${callback.pathname}`, REDIRECT);
  assert.equal(callback.searchParams.get('state'), 'xyz');
  const code = callback.searchParams.get('code');
  const response = await post('/token', { grant_type: 'authorization_code', client_id: overrides?.client_id || 'assistant', code, redirect_uri: REDIRECT, code_verifier: verifier });
  const tokens = await response.json();
  assert.equal(response.status, 200, JSON.stringify(tokens));
  return { ...tokens, code };
}

const mcp = (token, method, params) => fetch(`${issuer}/mcp`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
});
let schemas;
async function tool(token, name, args = {}) {
  const { result, error } = await (await mcp(token, 'tools/call', { name, arguments: args })).json();
  if (!error && !result.isError) {
    schemas ||= new Map((await (await mcp(token, 'tools/list')).json()).result.tools.map(item => [item.name, item.outputSchema]));
    assert.equal(schemaProblem(result.structuredContent, schemas.get(name)), null, name);
  }
  return error ? { error } : { isError: result.isError, ...JSON.parse(result.content[0].text) };
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'iron-mcp-server-'));
  databasePath = join(directory, 'test.sqlite');
  db = openDatabase(databasePath);
  db.prepare('insert into clients (id, metadata, created_at) values (?, ?, ?)').run('assistant', JSON.stringify({
    client_id: 'assistant', client_name: 'Test <Assistant>', redirect_uris: [REDIRECT], grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'], token_endpoint_auth_method: 'none',
  }), Date.now());
  await listen();
  for (const username of ['alice', 'bob']) {
    const response = await post(`/link/${createLink(db, 'invite')}`, { username, password: PASSWORD });
    assert.equal(response.status, 200);
    saveBackup(db, findUserByName(db, username).id, backupFor(username));
  }
});

after(async () => {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  db.close();
  await rm(directory, { recursive: true, force: true });
});

test('clients can discover the authorization server', async () => {
  const challenge = await mcp(null, 'ping');
  assert.equal(challenge.status, 401);
  const metadataUrl = challenge.headers.get('www-authenticate').match(/resource_metadata="([^"]+)"/)[1];
  const resource = await (await fetch(metadataUrl)).json();
  assert.equal(resource.resource, `${issuer}/mcp`);
  for (const path of ['oauth-authorization-server', 'openid-configuration']) {
    const metadata = await (await fetch(`${resource.authorization_servers[0]}/.well-known/${path}`)).json();
    assert.equal(metadata.issuer, issuer);
    assert.deepEqual(metadata.code_challenge_methods_supported, ['S256']);
    assert.ok(metadata.token_endpoint_auth_methods_supported.includes('none'));
  }
  assert.equal((await fetch(`${issuer}/mcp`)).status, 405);
});

test('each user reads and writes only their own data', async () => {
  const [alice, bob] = await Promise.all([signIn('alice'), signIn('bob')]);
  assert.deepEqual((await tool(alice.access_token, 'list_workouts')).workouts.map(item => item.id), ['session-alice']);
  assert.deepEqual((await tool(bob.access_token, 'list_workouts')).workouts.map(item => item.id), ['session-bob']);
  assert.equal((await tool(alice.access_token, 'get_workout_detail', { sessionId: 'session-bob' })).isError, true);

  const recent = await (await mcp(alice.access_token, 'resources/read', { uri: 'iron://workouts/recent' })).text();
  assert.ok(recent.includes('alice workout') && !recent.includes('bob workout'));

  const raw = JSON.stringify({ title: 'Plan', exercises: [{ name: 'Unknown lift', sets: 3, reps: 10 }] });
  const first = await tool(alice.access_token, 'queue_workout_draft', { raw });
  const repeated = await tool(alice.access_token, 'queue_workout_draft', { raw });
  const other = await tool(bob.access_token, 'queue_workout_draft', { raw });
  assert.equal(repeated.draftId, first.draftId, 'a retry returns the same draft');
  assert.notEqual(other.draftId, first.draftId);
  const owners = db.prepare('select username, count(*) as total from drafts join users on users.id = user_id group by username order by username').all();
  assert.deepEqual(owners.map(row => [row.username, row.total]), [['alice', 1], ['bob', 1]]);
});

test('granted scopes are enforced', async () => {
  const { access_token: token } = await signIn('alice', { scope: 'workouts:read' });
  assert.equal((await tool(token, 'list_workouts')).count, 1);
  assert.equal((await tool(token, 'get_gym_profile')).error.code, -32003);
  assert.equal((await tool(token, 'queue_workout_draft', { raw: '{}' })).error.code, -32003);
});

test('refresh tokens rotate, and reuse ends the connection', async () => {
  const first = await signIn('alice');
  const refresh = token => post('/token', { grant_type: 'refresh_token', client_id: 'assistant', refresh_token: token });
  const second = await (await refresh(first.refresh_token)).json();
  assert.notEqual(second.refresh_token, first.refresh_token);
  assert.equal((await mcp(second.access_token, 'ping')).status, 200);
  const reused = await refresh(first.refresh_token);
  assert.equal((await reused.json()).error, 'invalid_grant');
  assert.equal((await mcp(second.access_token, 'ping')).status, 401);
});

test('unsafe authorization requests are rejected', async () => {
  const badRedirect = await startLogin(browser(), { redirect_uri: 'https://evil.example/callback' });
  assert.equal(badRedirect.response.status, 400);
  assert.equal(badRedirect.location, null);
  const noPkce = await startLogin(browser(), { code_challenge: 'undefined', code_challenge_method: 'undefined' });
  assert.match(noPkce.location, /error=invalid_request/);
  const otherResource = await startLogin(browser(), { resource: 'https://other.example/mcp' });
  assert.match(otherResource.location, /error=invalid_target/);
});

test('an interaction belongs to the browser that started it', async () => {
  const { location } = await startLogin(browser());
  assert.equal((await browser()(`${location}/login`, { form: { username: 'alice', password: PASSWORD } })).status, 400);
  const visit = browser();
  const own = await startLogin(visit);
  const crossSite = await visit(`${own.location}/login`, { form: { username: 'alice', password: PASSWORD }, headers: { origin: 'https://evil.example' } });
  assert.equal(crossSite.status, 403);
});

test('repeated wrong passwords are blocked, even with a correct one afterwards', async () => {
  const visit = browser();
  const { location } = await startLogin(visit);
  const attempt = (password, address = '203.0.113.9') => visit(`${location}/login`, { form: { username: 'bob', password }, headers: { 'x-real-ip': address } });
  const guesses = await Promise.all(Array.from({ length: 5 }, () => attempt('wrong password')));
  assert.ok(guesses.every(response => response.status === 401));
  assert.equal((await attempt(PASSWORD)).status, 429);
  assert.equal((await attempt(PASSWORD, '203.0.113.10')).status, 303, 'another address is unaffected');
});

test('invitation links are single use and respect the account limit', async () => {
  const token = createLink(db, 'invite');
  assert.equal((await fetch(`${issuer}/link/${token}`)).status, 200, 'opening a link does not use it');
  assert.equal((await post(`/link/${token}`, { username: 'carol', password: 'short' })).status, 400);
  const full = await post(`/link/${token}`, { username: 'carol', password: PASSWORD });
  assert.equal(full.status, 400, 'maxUsers is 2');
  assert.equal(findUserByName(db, 'carol'), undefined);
  assert.equal((await fetch(`${issuer}/link/unknown`)).status, 404);
});

test('a password reset or revocation disconnects only that user', async () => {
  const [alice, bob] = await Promise.all([signIn('alice'), signIn('bob')]);
  const link = `/link/${createLink(db, 'reset', findUserByName(db, 'alice').id)}`;
  const results = await Promise.all([post(link, { password: PASSWORD }), post(link, { password: PASSWORD })]);
  assert.equal(results.filter(response => response.status === 200).length, 1, 'only one request can use a link');
  assert.equal((await mcp(alice.access_token, 'ping')).status, 401);
  assert.equal((await mcp(bob.access_token, 'ping')).status, 200);
  revokeAccess(db, findUserByName(db, 'bob').id);
  assert.equal((await mcp(bob.access_token, 'ping')).status, 401);
});

test('connections survive a restart, and secrets are not stored in plain text', async () => {
  const tokens = await signIn('alice');
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await listen(Number(new URL(issuer).port));
  // Discards the client's pooled socket to the stopped server.
  await fetch(`${issuer}/healthz`).catch(() => {});
  assert.equal((await mcp(tokens.access_token, 'ping')).status, 200);

  const stored = readdirSync(directory).map(name => readFileSync(join(directory, name), 'latin1')).join('');
  for (const secret of [tokens.access_token, tokens.refresh_token, tokens.code, PASSWORD]) assert.ok(!stored.includes(secret));
});

const api = async (method, path, { token, body, headers } = {}) => {
  const response = await fetch(`${issuer}/api/${path}`, {
    method, headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body),
  });
  return { status: response.status, ...(await response.json()) };
};
const appLogin = username => api('POST', 'login', { body: { username, password: PASSWORD }, headers: visitor() });

test('an app installation syncs only its own account', async () => {
  assert.equal((await api('GET', 'info')).api, 1);
  assert.equal((await api('POST', 'login', { body: { username: 'alice', password: 'wrong' } })).status, 401);
  const phone = await appLogin('alice');
  const other = await appLogin('bob');
  assert.equal(phone.backup.sessions, 1);

  // A first upload over an unknown copy needs the user's decision; afterwards the device owns the copy.
  const backup = JSON.parse(backupFor('phone'));
  const conflict = await api('PUT', 'backup', { token: phone.token, body: { baseRevision: null, backup } });
  assert.equal(conflict.status, 409);
  const saved = await api('PUT', 'backup', { token: phone.token, body: { baseRevision: conflict.backup.revision, backup } });
  assert.equal(saved.revision, conflict.backup.revision + 1);
  assert.equal((await api('PUT', 'backup', { token: phone.token, body: { baseRevision: conflict.backup.revision, backup } })).status, 200, 'a lost response is not a conflict');

  const tablet = await appLogin('alice');
  assert.equal((await api('PUT', 'backup', { token: tablet.token, body: { baseRevision: saved.revision, backup } })).status, 409);
  assert.equal((await api('PUT', 'backup', { token: phone.token, body: { backup: { sessions: 'bad' } } })).status, 400);
  assert.equal((await api('GET', 'status', { token: other.token })).backup.revision, 1, 'bob is untouched');
});

test('app and AI tokens are not interchangeable', async () => {
  const [phone, ai] = await Promise.all([appLogin('alice'), signIn('alice')]);
  assert.equal((await mcp(phone.token, 'ping')).status, 401);
  assert.equal((await api('GET', 'status', { token: ai.access_token })).status, 401);
  assert.equal((await api('PUT', 'backup', { token: ai.access_token, body: {} })).status, 401);
});

test('drafts reach the app and can be resolved only by their owner', async () => {
  const [phone, other, ai] = await Promise.all([appLogin('alice'), appLogin('bob'), signIn('alice')]);
  const { draftId } = await tool(ai.access_token, 'queue_workout_draft', { source: 'Claude', raw: JSON.stringify({ title: 'Inbox plan', exercises: [{ name: 'Lift', sets: 1, reps: 5 }] }) });
  const pending = async who => (await api('GET', 'drafts', { token: who.token })).drafts.map(item => item.id);
  assert.ok((await pending(phone)).includes(draftId) && !(await pending(other)).includes(draftId));
  await api('POST', `drafts/${draftId}`, { token: other.token, body: { status: 'dismissed' } });
  assert.ok((await pending(phone)).includes(draftId));
  await api('POST', `drafts/${draftId}`, { token: phone.token, body: { status: 'accepted' } });
  assert.ok(!(await pending(phone)).includes(draftId));
});

test('commands reach only the owner’s phone and return its answer', async () => {
  const [phone, other, ai, readOnly] = await Promise.all([appLogin('alice'), appLogin('bob'), signIn('alice'), signIn('alice', { scope: 'workouts:read offline_access' })]);
  const own = await api('GET', 'status', { token: phone.token });
  await api('PUT', 'backup', { token: phone.token, body: { baseRevision: own.backup.revision, backup: JSON.parse(backupFor('phone')) } });
  const listen = who => api('GET', 'commands?wait=5', { token: who.token });

  const [received, foreign, answered] = await Promise.all([
    listen(phone).then(async ({ commands }) => {
      await api('POST', `commands/${commands[0].id}`, { token: other.token, body: { ok: true, result: { forged: true } } });
      await api('POST', `commands/${commands[0].id}`, { token: phone.token, body: { ok: true, result: { workout: { id: 'started' } } } });
      return commands;
    }),
    api('GET', 'commands?wait=1', { token: other.token }),
    new Promise(resolve => setTimeout(resolve, 200)).then(() => tool(ai.access_token, 'start_workout', { routineId: 'r1' })),
  ]);
  assert.equal(received.length, 1);
  assert.deepEqual([received[0].action, received[0].args, received[0].source], ['start_workout', { routineId: 'r1' }, 'Test <Assistant>']);
  assert.deepEqual(foreign.commands, []);
  assert.equal(answered.workout.id, 'started');
  assert.equal(db.prepare('select count(*) as count from commands').get().count, 0, 'a delivered answer is not kept');
  assert.deepEqual((await api('GET', 'commands', { token: phone.token })).commands, [], 'answered commands are not repeated');

  // A second device of the same account does not run commands meant for the phone.
  const tablet = await appLogin('alice');
  const waiting = await tool(ai.access_token, 'finish_workout');
  assert.equal(waiting.status, 'pending');
  assert.deepEqual((await api('GET', 'commands', { token: tablet.token })).commands, []);
  assert.equal((await api('GET', 'commands', { token: phone.token })).commands.length, 1, 'kept until the phone returns');
  assert.equal((await tool(ai.access_token, 'cancel_command', { commandId: waiting.commandId })).status, 'canceled');
  assert.deepEqual((await api('GET', 'commands', { token: phone.token })).commands, []);

  const failed = tool(ai.access_token, 'pause_workout');
  const { commands: [command] } = await listen(phone);
  await api('POST', `commands/${command.id}`, { token: phone.token, body: { ok: false, error: 'No workout is in progress.' } });
  assert.deepEqual([(await failed).isError, (await failed).error], [true, 'No workout is in progress.']);

  assert.equal((await tool(readOnly.access_token, 'start_workout')).error.code, -32003);
  const names = (await (await mcp(readOnly.access_token, 'tools/list')).json()).result.tools.map(item => item.name);
  assert.ok(names.includes('list_workouts') && !names.includes('delete_workouts'));
});

test('commands expire, and end with the connection', async () => {
  const [phone, ai] = await Promise.all([appLogin('bob'), signIn('bob')]);
  const old = await tool(ai.access_token, 'start_workout');
  db.prepare('update commands set created_at = created_at - ? where id = ?').run(3 * 60 * 60 * 1000, old.commandId);
  assert.equal((await tool(ai.access_token, 'get_command_status', { commandId: old.commandId })).status, 'expired');
  await tool(ai.access_token, 'cancel_workout');
  await api('DELETE', 'connections/assistant', { token: phone.token });
  assert.deepEqual((await api('GET', 'commands', { token: phone.token })).commands, [], 'a disconnected AI app cannot act later');
  revokeAccess(db, findUserByName(db, 'bob').id);
  assert.match((await tool((await signIn('bob')).access_token, 'start_workout')).error.message, /No phone is connected/);
});

test('users can disconnect an AI app, sign out, and delete their data', async () => {
  const [phone, ai, bobAi] = await Promise.all([appLogin('alice'), signIn('alice'), signIn('bob')]);
  const before = await api('GET', 'status', { token: phone.token });
  assert.equal(before.connections[0].name, 'Test <Assistant>');
  assert.deepEqual((await api('DELETE', 'connections/assistant', { token: phone.token })).connections, []);
  assert.equal((await mcp(ai.access_token, 'ping')).status, 401);
  assert.equal((await mcp(bobAi.access_token, 'ping')).status, 200);

  const second = await appLogin('alice');
  await api('POST', 'logout', { token: second.token });
  assert.equal((await api('GET', 'status', { token: second.token })).status, 401);

  await api('DELETE', 'data', { token: phone.token });
  assert.equal((await api('GET', 'status', { token: phone.token })).status, 401);
  const again = await appLogin('alice');
  assert.equal(again.backup, null);
  assert.equal((await tool(bobAi.access_token, 'list_workouts')).count, 1);
});

test('the first run prepares an AI app and a sign-up link once', () => {
  const fresh = openDatabase(':memory:');
  const link = firstRun(fresh, 'https://demo.example');
  assert.match(link, /^https:\/\/demo\.example\/link\//);
  assert.notEqual(firstRun(fresh, 'https://demo.example'), link);
  assert.equal(fresh.prepare('select count(*) as total from links').get().total, 1);
  assert.equal(fresh.prepare('select count(*) as total from clients').get().total, 1);
  fresh.close();
  assert.equal(firstRun(db, issuer), null, 'existing accounts need no link');
});

test('pages are translated and escape client names', async () => {
  const visit = browser();
  const { location } = await startLogin(visit);
  const german = await visit(location, { headers: { 'accept-language': 'de-DE,de;q=0.9' } });
  assert.match(german.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  // no-referrer would make browsers submit the form with "Origin: null", which is rejected.
  assert.equal(german.headers.get('referrer-policy'), 'same-origin');
  const html = await german.text();
  assert.ok(html.includes('Benutzername') && html.includes('Test &lt;Assistant&gt;') && !html.includes('<Assistant>'));
  assert.ok((await (await visit(location, { headers: { 'accept-language': 'ko-KR' } })).text()).includes('사용자 이름'));
});

test('oversized requests are rejected', async () => {
  const response = await fetch(`${issuer}/mcp`, { method: 'POST', body: 'x'.repeat(1024 * 1024 + 1) }).catch(error => error);
  assert.ok(response instanceof Error || response.status === 413);
  assert.equal((await fetch(`${issuer}/healthz`)).status, 200);
});

/** Receives webhooks. `answer` decides each status. */
async function receiver(answer) {
  const { createServer } = await import('node:http');
  const received = [];
  const target = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({ headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
    res.writeHead(answer(received.length), { Location: '/elsewhere' }).end();
  });
  await new Promise(resolve => target.listen(0, '127.0.0.1', resolve));
  return { received, url: `http://127.0.0.1:${target.address().port}/hook`, close: () => new Promise(resolve => { target.closeAllConnections(); target.close(resolve); }) };
}
const ended = (id, type = 'workout.finished') => ({ id, type, workout: { sessionId: 's1', title: 'Push', date: '2026-12-28', durationSeconds: 3600, completedSets: 12, totalVolumeKg: 4200, averageRpe: 8.1, notes: 'private' } });

test('records belong to their owner and end with their data', async () => {
  const [phone, alice, bob] = await Promise.all([appLogin('alice'), signIn('alice'), signIn('bob')]);
  assert.equal((await tool(alice.access_token, 'save_body_composition', { date: '2026-12-01', weightKg: 80 })).saved, true);
  await tool(alice.access_token, 'save_daily_condition', { date: '2026-12-01', fatigue: 4 });
  assert.equal((await tool(alice.access_token, 'list_body_composition')).count, 1);
  assert.equal((await tool(bob.access_token, 'list_body_composition')).count, 0);
  assert.equal((await tool(bob.access_token, 'get_daily_condition', { date: '2026-12-01' })).condition, null);

  await api('PUT', 'backup', { token: phone.token, body: { baseRevision: null, backup: JSON.parse(backupFor('fb')) } });
  assert.equal((await tool(alice.access_token, 'save_session_feedback', { sessionId: 'session-fb', note: 'solid' })).saved, true);
  assert.equal((await tool(alice.access_token, 'get_workout_detail', { sessionId: 'session-fb' })).feedback.note, 'solid');

  await api('DELETE', 'data', { token: phone.token });
  assert.equal(db.prepare('select count(*) as total from records').get().total, 0);
});

test('a draft can be followed until the app resolves it', async () => {
  const [phone, ai, bob] = await Promise.all([appLogin('alice'), signIn('alice'), signIn('bob')]);
  const { draftId } = await tool(ai.access_token, 'queue_workout_draft', { raw: JSON.stringify({ title: 'Follow me', exercises: [{ name: 'Lift', sets: 1, reps: 5 }] }) });
  const read = id => tool(ai.access_token, 'get_draft_status', { draftId: id });
  const status = async () => { const { status: decision, delivery } = await read(draftId); return `${decision} ${delivery}`; };
  assert.equal(await status(), 'pending queued');
  const decided = new Date(Date.now()).toISOString();
  await api('GET', 'drafts', { token: phone.token });
  assert.equal(await status(), 'pending delivered');
  await api('POST', `drafts/${draftId}`, { token: phone.token, body: { status: 'accepted', sessionId: 'started-1', at: decided } });
  assert.equal(await status(), 'applied accepted');
  const applied = await read(draftId);
  assert.deepEqual([applied.appliedAt, applied.sessionId, applied.routineId, applied.expiresAt], [decided, 'started-1', null, null]);
  await api('POST', `drafts/${draftId}`, { token: phone.token, body: { status: 'dismissed' } });
  assert.equal(await status(), 'applied accepted', 'the first decision stays');

  // An older app sends no session, a rejected draft has none, and an unanswered one expires.
  const queue = async title => (await tool(ai.access_token, 'queue_workout_draft', { raw: JSON.stringify({ title, exercises: [{ name: 'Lift', sets: 1, reps: 5 }] }) })).draftId;
  const [plain, refused, stale] = [await queue('Plain'), await queue('Refused'), await queue('Stale')];
  await api('POST', `drafts/${plain}`, { token: phone.token, body: { status: 'accepted' } });
  assert.deepEqual([(await read(plain)).status, (await read(plain)).sessionId], ['applied', null]);
  await api('POST', `drafts/${refused}`, { token: phone.token, body: { status: 'dismissed', sessionId: 'x', at: '2999-01-01T00:00:00.000Z' } });
  const rejected = await read(refused);
  assert.deepEqual([rejected.status, rejected.appliedAt, rejected.sessionId, Date.parse(rejected.resolvedAt) <= Date.now()], ['rejected', null, null, true]);
  db.prepare('update drafts set created_at = ? where id = ?').run(new Date(Date.now() - 15 * 86400_000).toISOString(), stale);
  assert.equal((await read(stale)).status, 'expired');
  assert.ok(!(await api('GET', 'drafts', { token: phone.token })).drafts.some(item => item.id === stale));
  db.prepare("delete from drafts where id in (?, ?, ?)").run(plain, refused, stale);
  assert.equal((await tool(ai.access_token, 'get_draft_status')).drafts[0].title, 'Follow me');
  assert.equal((await tool(bob.access_token, 'get_draft_status', { draftId })).isError, true);
});

test('webhooks are signed, retried, and sent once', async () => {
  const [phone, ai, bob] = await Promise.all([appLogin('alice'), signIn('alice'), signIn('bob')]);
  const target = await receiver(count => (count === 1 ? 500 : count === 2 ? 302 : 204));
  const until = async check => { for (let i = 0; i < 100 && !check(); i++) { await webhooks.flush(); await new Promise(resolve => setTimeout(resolve, 20)); } assert.ok(check()); };
  try {
    const hook = await tool(ai.access_token, 'register_webhook', { url: target.url, events: ['workout.finished'] });
    assert.match(hook.secret, /^whsec_/);
    assert.equal((await api('POST', 'events', { token: phone.token, body: ended('e1') })).ok, true);
    await until(() => target.received.length === 3);
    await api('POST', 'events', { token: phone.token, body: ended('e1') });
    await api('POST', 'events', { token: phone.token, body: ended('e2', 'workout.canceled') });
    await webhooks.flush();
    assert.equal(target.received.length, 3, 'a repeated event and an event nobody asked for are not sent');

    const { headers, body } = target.received[2];
    assert.equal(headers['webhook-id'], 'e1');
    const expected = createHmac('sha256', Buffer.from(hook.secret.slice(6), 'base64')).update(`e1.${headers['webhook-timestamp']}.${body}`).digest('base64');
    assert.equal(headers['webhook-signature'], `v1,${expected}`);
    const { type, data } = JSON.parse(body);
    assert.deepEqual([type, data.sessionId, data.completedSets, data.totalVolumeKg, data.averageRpe, data.notes], ['workout.finished', 's1', 12, 4200, 8.1, undefined]);

    const { webhooks: [listed] } = await tool(ai.access_token, 'list_webhooks');
    assert.deepEqual([listed.lastDelivery.status, listed.lastDelivery.error, listed.secret], [204, null, undefined]);
    assert.equal((await tool(bob.access_token, 'list_webhooks')).count, 0);
    assert.equal((await tool(bob.access_token, 'delete_webhook', { webhookId: hook.webhookId })).isError, true);
    assert.equal((await tool(ai.access_token, 'delete_webhook', { webhookId: hook.webhookId })).deleted, hook.webhookId);

    await tool(ai.access_token, 'register_webhook', { url: target.url });
    await api('DELETE', 'connections/assistant', { token: phone.token });
    assert.equal(db.prepare('select count(*) as total from webhooks').get().total, 0, 'a disconnected AI app is no longer notified');
    assert.equal((await api('POST', 'events', { token: phone.token, body: { id: 'x', type: 'other', workout: {} } })).status, 400);
    assert.equal((await api('POST', 'events', { body: ended('e3') })).status, 401);
  } finally { await target.close(); }
});

test('webhooks cannot reach private addresses', async () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '100.64.0.1', '169.254.169.254', '172.16.0.1', '192.168.0.1', '0.0.0.0', '224.0.0.1', '::1', '::ffff:10.0.0.1', '::ffff:7f00:1', 'fe80::1', 'fd00::1', '64:ff9b::a00:1', '2002:a00:1::', 'name']) assert.equal(isPublicAddress(address), false, address);
  for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) assert.equal(isPublicAddress(address), true, address);
  const strict = createWebhooks(db, { retryMs: [] });
  const owner = findUserByName(db, 'alice').id;
  for (const url of ['http://example.com/', 'https://127.0.0.1/', 'https://2130706433/', 'https://[::1]/', 'https://[::ffff:169.254.169.254]/', 'https://localhost/', 'https://db.internal/', 'https://example.com:8443/', 'https://user:pass@example.com/', 'file:///etc/passwd', 'nope']) {
    assert.throws(() => strict.register(owner, 'assistant', url, ['workout.finished']), url);
  }
  // A public-looking name that resolves to this host is stopped when connecting.
  const id = strict.register(owner, 'assistant', 'https://localtest.example/', ['workout.finished']).webhookId;
  db.prepare("update webhooks set url = 'https://localhost/' where id = ?").run(id);
  strict.publish(owner, { id: 'private', type: 'workout.finished', workout: {} });
  await strict.flush();
  assert.match(strict.list(owner)[0].lastDelivery.error, /not public/);
  strict.remove(owner, id);
  await strict.close();
});

test('AI apps can register themselves', async () => {
  const metadata = await (await fetch(`${issuer}/.well-known/oauth-authorization-server`)).json();
  assert.equal(metadata.registration_endpoint, `${issuer}/reg`);
  const register = (body, address = '198.51.100.1') => fetch(metadata.registration_endpoint, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': address }, body: JSON.stringify(body) });
  const response = await register({ client_name: 'New\nApp', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', scope: 'workouts:read whatever', logo_uri: 'https://x.example/a.png', jwks_uri: 'http://169.254.169.254/', contacts: ['a'] });
  const client = await response.json();
  assert.equal(response.status, 201, JSON.stringify(client));
  assert.deepEqual([client.client_name, client.client_secret, client.jwks_uri, client.registration_access_token], ['New App', undefined, undefined, undefined]);
  const tokens = await signIn('bob', { client_id: client.client_id });
  assert.equal((await tool(tokens.access_token, 'list_workouts')).count, 1);
  assert.ok(tokens.refresh_token);

  const confidential = await (await register({ redirect_uris: [REDIRECT] })).json();
  assert.ok(confidential.client_secret && confidential.token_endpoint_auth_method === 'client_secret_basic');
  const local = await (await register({ redirect_uris: ['http://localhost:3000/callback'], token_endpoint_auth_method: 'none' })).json();
  assert.equal((await startLogin(browser(), { client_id: local.client_id, redirect_uri: 'http://localhost:51234/callback' })).response.status, 303, 'a local app may use another port');
  assert.equal((await register({ redirect_uris: ['cursor://app/callback'], token_endpoint_auth_method: 'none' })).status, 201);

  for (const redirect_uris of [undefined, [], ['http://evil.example/cb'], ['javascript:alert(1)'], ['not a url'], ['https://ok.example/#x']]) assert.equal((await register({ redirect_uris })).status, 400, String(redirect_uris));
  assert.equal((await register({ redirect_uris: [REDIRECT], token_endpoint_auth_method: 'private_key_jwt' })).status, 400);

  // Self-registered apps are not offered to everyone, and unused ones are removed when stale.
  const phone = await appLogin('bob');
  const status = await api('GET', 'status', { token: phone.token });
  assert.ok(status.clients.some(item => item.id === 'assistant') && !status.clients.some(item => item.id === client.client_id));
  assert.ok(status.connections.some(item => item.name === 'New App'));
  db.prepare('update clients set created_at = 0 where dynamic = 1').run();
  await register({ redirect_uris: [REDIRECT] });
  const left = db.prepare('select id from clients where dynamic = 1').all().map(row => row.id);
  assert.ok(left.length === 2 && left.includes(client.client_id));
  for (let i = 0; i < 20; i++) await register({}, '198.51.100.2');
  assert.equal((await register({ redirect_uris: [REDIRECT] }, '198.51.100.2')).status, 429);
});

test('only the administrator can create invitation links in a browser', async () => {
  const { createServer } = await import('node:net');
  const probe = createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const store = openDatabase(':memory:');
  const app = createApp({ db: store, issuer: base, maxUsers: 3, adminUser: 'owner' });
  await new Promise(resolve => app.server.listen(port, '127.0.0.1', resolve));
  try {
    for (const username of ['owner', 'guest']) await redeemLink(store, createLink(store, 'invite'), { username, password: PASSWORD }, 3);
    const visit = browser();
    const go = (path, form, headers) => visit(`${base}${path}`, { form, headers });
    const links = () => store.prepare('select count(*) as count from links').get().count;
    const login = (username, password = PASSWORD) => go('/invite/login', { username, password });

    assert.equal((await go('/')).headers.get('location'), '/invite');
    assert.ok((await (await go('/invite')).text()).includes('action="/invite/login"'));
    assert.equal((await go('/invite', {})).status, 303, 'creating a link needs a sign-in');
    assert.equal((await login('guest')).status, 403);
    assert.equal((await login('owner', 'wrong password')).status, 401);
    assert.equal(links(), 0);

    const signedIn = await login('Owner');
    assert.equal(signedIn.status, 303);
    assert.match(signedIn.headers.get('set-cookie'), /Path=\/invite; HttpOnly; SameSite=Strict/);
    assert.ok((await (await go('/invite')).text()).includes('2/3'));
    assert.ok((await (await go('/invite', undefined, { 'accept-language': 'en' })).text()).includes('Create invitation link'));
    assert.equal((await go('/invite', {}, { origin: 'https://evil.example' })).status, 403);
    assert.equal(links(), 0);
    const created = await go('/invite', {});
    const html = await created.text();
    const script = /<script>([\s\S]*)<\/script>/.exec(html)[1];
    assert.ok(created.headers.get('content-security-policy').includes(createHash('sha256').update(script).digest('base64')));
    const path = new URL(/value="([^"]+\/link\/[^"]+)"/.exec(html)[1]).pathname;
    assert.equal((await go(path, { username: 'friend', password: PASSWORD })).status, 200);
    assert.equal((await go('/invite', {})).status, 409, 'the account limit applies');
    assert.equal(links(), 0);

    // Signing out, revoking, and expiry all end the session on the server.
    const signedOut = async () => (await (await go('/invite')).text()).includes('action="/invite/login"');
    await go('/invite/logout', {});
    assert.equal(store.prepare('select count(*) as count from admin_sessions').get().count, 0);
    await login('owner');
    assert.equal(await signedOut(), false);
    revokeAccess(store, findUserByName(store, 'owner').id);
    assert.equal(await signedOut(), true);
    await login('owner');
    store.prepare('update admin_sessions set expires_at = 1').run();
    assert.equal(await signedOut(), true);
  } finally {
    app.server.closeAllConnections();
    await new Promise(resolve => app.server.close(resolve));
    await app.webhooks.close();
    store.close();
  }
  assert.equal((await fetch(`${issuer}/invite`)).status, 404, 'no page without an administrator');
});

test('a database from the first release is upgraded in place', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const path = join(directory, 'old.sqlite');
  const old = new DatabaseSync(path);
  old.exec(`create table clients (id text primary key, metadata text not null, created_at integer not null) strict;
    create table drafts (id text primary key, user_id text not null, created_at text not null, source text not null, status text not null, payload_hash text not null, workout text not null) strict;
    insert into clients values ('kept', '{}', 1);`);
  old.close();
  openDatabase(path).close();
  const upgraded = openDatabase(path);
  assert.deepEqual({ ...upgraded.prepare('select id, dynamic from clients').get() }, { id: 'kept', dynamic: 0 });
  assert.equal(upgraded.prepare('select delivered_at from drafts').get(), undefined);
  upgraded.close();
});
