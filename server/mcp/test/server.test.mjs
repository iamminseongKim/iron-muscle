import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createLink, findUserByName, revokeAccess } from '../src/accounts.mjs';
import { createApp } from '../src/app.mjs';
import { openDatabase, saveBackup } from '../src/db.mjs';

const REDIRECT = 'https://assistant.example/callback';
const PASSWORD = 'correct horse battery';
const ALL_SCOPES = 'workouts:read profile:read routines:write offline_access';
let directory, databasePath, db, server, issuer;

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
  ({ server } = createApp({ db, issuer, maxUsers: 2 }));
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
  let step = await visit(`${location}/login`, { form: { username, password: PASSWORD } });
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
  const response = await post('/token', { grant_type: 'authorization_code', client_id: 'assistant', code, redirect_uri: REDIRECT, code_verifier: verifier });
  const tokens = await response.json();
  assert.equal(response.status, 200, JSON.stringify(tokens));
  return { ...tokens, code };
}

const mcp = (token, method, params) => fetch(`${issuer}/mcp`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
});
async function tool(token, name, args = {}) {
  const { result, error } = await (await mcp(token, 'tools/call', { name, arguments: args })).json();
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
