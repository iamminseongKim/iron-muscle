import { createServer } from 'node:http';
import { handleMcpHttpRequest } from '../_generated/core.mjs';
import { createApi } from './api.mjs';
import { createCommands } from './commands.mjs';
import {
  AccountError, ADMIN_SESSION_MS, authenticate, countUsers, createAdminSession, createLimiter, createLink, endAdminSession,
  findAdminSession, findLink, findUser, redeemLink,
} from './accounts.mjs';
import { createUserStore } from './db.mjs';
import { createProvider, MCP_SCOPES } from './oidc.mjs';
import { clientMetadata, roomForClient } from './registration.mjs';
import { createWebhooks } from './webhooks.mjs';
import { createPushService } from './push.mjs';
import { adminLoginPage, consentPage, donePage, errorPage, expiredLinkPage, INVITE_HEADERS, invitePage, linkPage, loginPage, PAGE_HEADERS } from './pages.mjs';

const FORM_LIMIT = 8 * 1024;
const MCP_LIMIT = 1024 * 1024;
const LOGIN_WINDOW = 15 * 60 * 1000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Request body is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createApp({ db, issuer, maxUsers = 10, adminUser = '', serverVersion = '0.6.0', answerMs, webhookOptions, pushOptions }) {
  const mcpUrl = `${issuer}/mcp`;
  const metadataUrl = `${issuer}/.well-known/oauth-protected-resource/mcp`;
  const provider = createProvider({ db, issuer, mcpUrl });
  const handleOidc = provider.callback();
  // Per person and address, per account from anywhere, and per address.
  const loginLimits = {
    pair: createLimiter({ limit: 5, windowMs: LOGIN_WINDOW }),
    account: createLimiter({ limit: 30, windowMs: LOGIN_WINDOW }),
    address: createLimiter({ limit: 30, windowMs: LOGIN_WINDOW }),
  };
  const registrations = createLimiter({ limit: 20, windowMs: 60 * 60 * 1000 });

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'Cache-Control': 'no-store', ...headers });
    res.end(body);
  };
  const sendPage = (res, status, html) => send(res, status, html, PAGE_HEADERS);
  const sendJson = (res, status, value, headers = {}) =>
    send(res, status, JSON.stringify(value), { 'Content-Type': 'application/json', ...headers });

  async function readForm(req) {
    if (req.headers.origin && req.headers.origin !== issuer) throw new HttpError(403, 'Forbidden origin');
    if (!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) throw new HttpError(415, 'Unsupported form type');
    const form = new URLSearchParams(await readBody(req, FORM_LIMIT));
    return { username: form.get('username') || '', password: form.get('password') || '' };
  }

  // nginx overwrites X-Real-IP; the app itself is reachable from loopback only.
  const addressOf = req => req.headers['x-real-ip'] || req.socket.remoteAddress;

  function mayAttemptLogin(req, username) {
    const address = addressOf(req);
    const name = username.trim().toLowerCase();
    const pair = `${name} ${address}`;
    // Every limit is counted, so avoid short-circuiting.
    const allowed = [loginLimits.pair.take(pair), loginLimits.account.take(name), loginLimits.address.take(address)];
    return { allowed: allowed.every(Boolean), succeeded: () => loginLimits.pair.clear(pair) };
  }

  const push = createPushService(db, { issuer, ...pushOptions });
  const commands = createCommands(db, {
    answerMs,
    onQueued: ({ userId, source, action }) => push.sendToUser(userId, {
      title: 'AI 에이전트 요청',
      body: `${String(source).slice(0, 40)} · ${action}`,
      tag: 'iron-ai-command',
    }),
  });
  const webhooks = createWebhooks(db, webhookOptions);
  const handleApi = createApi({ db, commands, webhooks, push, mcpUrl, serverVersion, readBody, sendJson, mayAttemptLogin });

  async function handleMcp(req, res) {
    const body = req.method === 'POST' ? await readBody(req, MCP_LIMIT) : undefined;
    const result = await handleMcpHttpRequest({ method: req.method, headers: req.headers, body }, {
      allowedOrigins: [issuer],
      async authenticate(value) {
        const token = value && await provider.AccessToken.find(value);
        if (!token || token.aud !== mcpUrl || !findUser(db, token.accountId)) return null;
        return {
          store: createUserStore(db, token.accountId, { commands, webhooks, push, clientId: token.clientId, source: (await provider.Client.find(token.clientId))?.clientName || 'AI' }),
          scopes: (token.scope || '').split(' '),
          serverVersion,
        };
      },
    });
    const headers = { ...result.headers };
    if (result.status === 401) {
      const reason = req.headers.authorization ? 'error="invalid_token", ' : '';
      headers['WWW-Authenticate'] = `Bearer ${reason}resource_metadata="${metadataUrl}", scope="${MCP_SCOPES.join(' ')}"`;
    }
    send(res, result.status, result.body === undefined ? undefined : JSON.stringify(result.body), headers);
  }

  /** RFC 7591. The provider validates and stores the client; this limits who can ask and what they can set. */
  async function handleRegistration(req, res) {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' };
    if (req.method === 'OPTIONS') return send(res, 204, undefined, headers);
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'invalid_request' }, headers);
    if (!registrations.take(addressOf(req))) return sendJson(res, 429, { error: 'temporarily_unavailable', error_description: 'too many registrations, try again later' }, headers);
    let input;
    try { input = JSON.parse(await readBody(req, FORM_LIMIT)); } catch (error) { if (error.status) throw error; }
    const { metadata, ...problem } = clientMetadata(input);
    if (!metadata) return sendJson(res, 400, problem, headers);
    if (!roomForClient(db)) return sendJson(res, 503, { error: 'temporarily_unavailable' }, headers);
    req.body = metadata;
    req.headers['content-type'] = 'application/json';
    res.setHeader('Access-Control-Allow-Origin', '*');
    return handleOidc(req, res);
  }

  async function handleInteraction(req, res, uid, action) {
    const language = req.headers['accept-language'];
    const details = await provider.interactionDetails(req, res);
    if (details.uid !== uid) throw new HttpError(400, 'Interaction mismatch');
    const { prompt, params, session } = details;
    const client = await provider.Client.find(params.client_id);
    const app = client.clientName || client.clientId;
    const finish = (result, options) => provider.interactionFinished(req, res, result, options);

    if (req.method === 'GET' && !action) {
      if (prompt.name === 'login') return sendPage(res, 200, loginPage(language, { uid, app }));
      return sendPage(res, 200, consentPage(language, {
        uid,
        app,
        username: findUser(db, session.accountId).username,
        host: new URL(params.redirect_uri).host,
        scopes: (params.scope || '').split(' '),
      }));
    }
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
    const form = await readForm(req);

    if (action === 'cancel') return finish({ error: 'access_denied' }, { mergeWithLastSubmission: false });

    if (action === 'login' && prompt.name === 'login') {
      const attempt = mayAttemptLogin(req, form.username);
      if (!attempt.allowed) {
        return sendPage(res, 429, loginPage(language, { uid, app, username: form.username, error: '시도 횟수가 너무 많습니다. 잠시 후 다시 시도하세요.' }));
      }
      const user = await authenticate(db, form.username, form.password);
      if (!user) {
        return sendPage(res, 401, loginPage(language, { uid, app, username: form.username, error: '사용자 이름 또는 비밀번호가 맞지 않습니다.' }));
      }
      attempt.succeeded();
      return finish({ login: { accountId: user.id } }, { mergeWithLastSubmission: false });
    }

    if (action === 'confirm' && prompt.name === 'consent') {
      const grant = (details.grantId && await provider.Grant.find(details.grantId))
        || new provider.Grant({ accountId: session.accountId, clientId: params.client_id });
      const { missingOIDCScope, missingResourceScopes } = prompt.details;
      if (missingOIDCScope) grant.addOIDCScope(missingOIDCScope.join(' '));
      for (const [resource, scopes] of Object.entries(missingResourceScopes || {})) {
        grant.addResourceScope(resource, scopes.join(' '));
      }
      return finish({ consent: { grantId: await grant.save() } }, { mergeWithLastSubmission: true });
    }
    throw new HttpError(400, 'Unexpected interaction step');
  }

  async function handleLink(req, res, token) {
    const language = req.headers['accept-language'];
    const link = findLink(db, token);
    if (!link) return sendPage(res, 404, expiredLinkPage(language));
    if (req.method === 'GET') return sendPage(res, 200, linkPage(language, { kind: link.kind }));
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
    const form = await readForm(req);
    try {
      await redeemLink(db, token, form, maxUsers);
      return sendPage(res, 200, donePage(language));
    } catch (error) {
      if (!(error instanceof AccountError)) throw error;
      return sendPage(res, 400, linkPage(language, { kind: link.kind, username: form.username, error: error.message }));
    }
  }

  /** Lets the configured administrator create sign-up links in a browser. */
  async function handleInvite(req, res, action) {
    const language = req.headers['accept-language'];
    const token = /(?:^|;\s*)iron_admin=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
    const session = findAdminSession(db, token);
    const admin = session?.username === adminUser ? session : null;
    const cookie = (value, seconds) =>
      `iron_admin=${value}; Path=/invite; HttpOnly; SameSite=Strict; Max-Age=${seconds}${issuer.startsWith('https:') ? '; Secure' : ''}`;
    const goBack = headers => send(res, 303, undefined, { Location: '/invite', ...headers });
    const show = (status, extra) =>
      send(res, status, invitePage(language, { username: admin.username, users: countUsers(db), maxUsers, ...extra }), INVITE_HEADERS);

    if (req.method === 'GET' && !action) return admin ? show(200) : sendPage(res, 200, adminLoginPage(language, {}));
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
    const form = await readForm(req);

    if (action === 'login') {
      const { username } = form;
      const attempt = mayAttemptLogin(req, username);
      if (!attempt.allowed) return sendPage(res, 429, adminLoginPage(language, { username, error: '시도 횟수가 너무 많습니다. 잠시 후 다시 시도하세요.' }));
      const user = await authenticate(db, username, form.password);
      if (!user) return sendPage(res, 401, adminLoginPage(language, { username, error: '사용자 이름 또는 비밀번호가 맞지 않습니다.' }));
      if (user.username !== adminUser) return sendPage(res, 403, adminLoginPage(language, { username, error: '이 계정은 초대 링크를 만들 수 없습니다.' }));
      attempt.succeeded();
      return goBack({ 'Set-Cookie': cookie(createAdminSession(db, user.id), ADMIN_SESSION_MS / 1000) });
    }
    if (action === 'logout') {
      if (token) endAdminSession(db, token);
      return goBack({ 'Set-Cookie': cookie('', 0) });
    }
    if (action) throw new HttpError(404, 'Not found');
    if (!admin) return goBack();
    if (countUsers(db) >= maxUsers) return show(409);
    return show(200, { link: `${issuer}/link/${createLink(db, 'invite')}` });
  }

  async function route(req, res) {
    const { pathname } = new URL(req.url, issuer);
    const parts = pathname.split('/').slice(1);

    if (pathname === '/healthz') return sendJson(res, 200, { ok: true });
    if (pathname === '/mcp') return handleMcp(req, res);
    if (parts[0] === 'api' && parts.length <= 3) return handleApi(req, res, parts.slice(1));
    if (pathname === '/.well-known/oauth-protected-resource' || pathname === '/.well-known/oauth-protected-resource/mcp') {
      return sendJson(res, 200, {
        resource: mcpUrl,
        resource_name: 'Iron Muscle',
        authorization_servers: [issuer],
        scopes_supported: MCP_SCOPES,
        bearer_methods_supported: ['header'],
      }, { 'Access-Control-Allow-Origin': '*' });
    }
    if (pathname === '/reg') return handleRegistration(req, res);
    if (parts[0] === 'interaction' && parts.length <= 3) return handleInteraction(req, res, parts[1], parts[2]);
    if (parts[0] === 'link' && parts.length === 2) return handleLink(req, res, parts[1]);
    if (adminUser && pathname === '/') return send(res, 302, undefined, { Location: '/invite' });
    if (adminUser && parts[0] === 'invite' && parts.length <= 2) return handleInvite(req, res, parts[1]);
    // OAuth clients may look for either discovery document.
    if (pathname === '/.well-known/oauth-authorization-server') req.url = '/.well-known/openid-configuration';
    return handleOidc(req, res);
  }

  const server = createServer((req, res) => {
    route(req, res).catch(error => {
      const expired = error?.name === 'SessionNotFound';
      const status = error instanceof HttpError ? error.status : expired ? 400 : 500;
      if (status === 500) console.error(error);
      if (res.headersSent) return res.destroy();
      if (status === 413) res.setHeader('Connection', 'close');
      if (req.url.startsWith('/api/')) return sendJson(res, status, { error: `http_${status}` }, { 'Access-Control-Allow-Origin': '*' });
      if (req.url.startsWith('/mcp')) return sendJson(res, status, { jsonrpc: '2.0', id: null, error: { code: -32000, message: status === 500 ? 'Internal server error' : error.message } });
      return sendPage(res, status, errorPage(req.headers['accept-language'], expired ? 'session_expired' : `http_${status}`));
    });
  });
  server.requestTimeout = 30_000;
  return { server, provider, webhooks };
}
