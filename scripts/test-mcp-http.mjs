import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { build } from 'esbuild';

globalThis.crypto ??= webcrypto;

const built = await build({
  stdin: {
    contents: [
      "export { handleMcpHttpRequest, safeTokenEqual } from './src/mcp/http';",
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

const { handleMcpHttpRequest, safeTokenEqual, MCP_PROTOCOL_VERSION, AI_ROUTINE_EXAMPLE } = await import(
  `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`
);

const sampleBackup = {
  format: 'iron-muscle-backup',
  version: 1,
  exportedAt: '2026-12-28T00:00:00.000Z',
  sessions: [],
  customExercises: [],
  activeSession: null,
  gymProfile: null,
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
  },
};

const options = {
  bearerToken: 'secret-token-123',
  allowedOrigins: ['https://app.example.com'],
  getContext: async () => context,
};

// Constant-time token comparison
assert.equal(safeTokenEqual('abc', 'abc'), true);
assert.equal(safeTokenEqual('abc', 'abd'), false);
assert.equal(safeTokenEqual('abc', 'ab'), false);

// GET metadata endpoint
const getRes = await handleMcpHttpRequest({ method: 'GET', headers: {}, body: null }, options);
assert.equal(getRes.status, 200);
assert.equal(getRes.body.protocolVersion, MCP_PROTOCOL_VERSION);
assert.equal(getRes.body.transport, 'streamable-http');
assert.equal(getRes.body.authRequired, true);

// OPTIONS preflight
const optRes = await handleMcpHttpRequest(
  { method: 'OPTIONS', headers: { origin: 'https://app.example.com' }, body: null },
  options
);
assert.equal(optRes.status, 204);
assert.equal(optRes.headers['Access-Control-Allow-Origin'], 'https://app.example.com');

// Forbidden origin
const badOrigin = await handleMcpHttpRequest(
  { method: 'POST', headers: { origin: 'https://evil.example.com' }, body: { jsonrpc: '2.0', id: 1, method: 'ping' } },
  options
);
assert.equal(badOrigin.status, 403);

// Wrong HTTP method
const badMethod = await handleMcpHttpRequest({ method: 'DELETE', headers: {}, body: null }, options);
assert.equal(badMethod.status, 405);

// Missing / wrong bearer token
const unauth1 = await handleMcpHttpRequest(
  { method: 'POST', headers: {}, body: { jsonrpc: '2.0', id: 1, method: 'ping' } },
  options
);
assert.equal(unauth1.status, 401);

const unauth2 = await handleMcpHttpRequest(
  { method: 'POST', headers: { Authorization: 'Bearer wrong' }, body: { jsonrpc: '2.0', id: 1, method: 'ping' } },
  options
);
assert.equal(unauth2.status, 401);

// Invalid JSON body
const badJson = await handleMcpHttpRequest(
  { method: 'POST', headers: { Authorization: 'Bearer secret-token-123' }, body: '{bad' },
  options
);
assert.equal(badJson.status, 400);

// Notification returns 202 with empty body
const notifRes = await handleMcpHttpRequest(
  { method: 'POST', headers: { Authorization: 'Bearer secret-token-123' }, body: { jsonrpc: '2.0', method: 'notifications/initialized' } },
  options
);
assert.equal(notifRes.status, 202);
assert.equal(notifRes.body, undefined);

// Authorized tools/call queue_workout_draft
const callRes = await handleMcpHttpRequest(
  {
    method: 'POST',
    headers: { Authorization: 'Bearer secret-token-123' },
    body: {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'queue_workout_draft', arguments: { raw: AI_ROUTINE_EXAMPLE, source: 'muse' } },
    },
  },
  options
);
assert.equal(callRes.status, 200);
assert.equal(callRes.body.id, 7);
const queued = JSON.parse(callRes.body.result.content[0].text);
assert.equal(queued.queued, true);
assert.equal(drafts.length, 1);
assert.equal(drafts[0].source, 'muse');

// Batch JSON-RPC requests
const batchRes = await handleMcpHttpRequest(
  {
    method: 'POST',
    headers: { Authorization: 'Bearer secret-token-123' },
    body: [
      { jsonrpc: '2.0', id: 1, method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    ],
  },
  options
);
assert.equal(batchRes.status, 200);
assert.equal(batchRes.body.length, 2);
assert.equal(batchRes.body[0].id, 1);
assert.equal(batchRes.body[1].id, 2);
assert.equal(batchRes.body[1].result.tools.length, 8);

console.log('MCP HTTP Streamable transport, auth, CORS, and batch tests passed');
