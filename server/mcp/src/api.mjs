import { authenticate, createDevice, findDevice } from './accounts.mjs';
import { draftCutoff, saveBackup, transaction } from './db.mjs';
import { EVENTS } from './webhooks.mjs';

export const API_VERSION = 1;
const LOGIN_LIMIT = 8 * 1024;
const BACKUP_LIMIT = 12 * 1024 * 1024;
const ANSWER_LIMIT = 900 * 1024;

// Requests carry a token instead of cookies, so any app origin (web, Android, iOS) may call.
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
};

/** Only these fields leave the server through a webhook. */
function workoutEvent({ id, type, workout }) {
  const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
  const amount = value => Number.isFinite(value) && value >= 0;
  if (!text(id, 100) || !EVENTS.includes(type) || !workout || typeof workout !== 'object') return null;
  const { sessionId, title, date, durationSeconds, completedSets, totalVolumeKg, averageRpe } = workout;
  if (!text(sessionId, 200) || !text(title, 500) || !text(date, 10) || ![durationSeconds, completedSets, totalVolumeKg].every(amount) || !(averageRpe === null || amount(averageRpe))) return null;
  return { id, type, workout: { sessionId, title, date, durationSeconds, completedSets, totalVolumeKg, averageRpe } };
}

/** API used by the Iron Muscle app. AI tokens are not accepted here, and device tokens are not accepted by /mcp. */
export function createApi({ db, commands, webhooks, push, mcpUrl, serverVersion, readBody, sendJson, mayAttemptLogin }) {
  const summary = row => row && {
    revision: row.revision,
    updatedAt: new Date(row.updated_at).toISOString(),
    sessions: row.sessions,
  };
  const backupOf = userId => summary(db.prepare(
    "select revision, updated_at, json_array_length(payload, '$.sessions') as sessions from backups where user_id = ?"
  ).get(userId));

  function status(user) {
    return {
      username: user.username,
      mcpUrl,
      backup: backupOf(user.id) ?? null,
      clients: db.prepare("select id, json_extract(metadata, '$.client_name') as name from clients where dynamic = 0 order by created_at").all(),
      connections: db.prepare(`select clients.id, json_extract(clients.metadata, '$.client_name') as name,
        max(json_extract(oidc.payload, '$.iat')) as connected
        from oidc join clients on clients.id = json_extract(oidc.payload, '$.clientId')
        where oidc.model = 'Grant' and oidc.account_id = ? group by clients.id order by connected desc`)
        .all(user.id).map(({ id, name, connected }) => ({ id, name, connectedAt: new Date(connected * 1000).toISOString() })),
    };
  }

  return async function handleApi(req, res, path) {
    const reply = (code, value) => sendJson(res, code, value, CORS);
    const fail = (code, error, extra) => reply(code, { error, ...extra });
    const json = async limit => {
      try {
        const value = JSON.parse(await readBody(req, limit));
        return value && typeof value === 'object' ? value : {};
      } catch (error) {
        if (error.status) throw error;
        return {};
      }
    };

    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS);
      return res.end();
    }
    const [resource, id] = path;
    const route = `${req.method} ${resource}${id === undefined ? '' : '/:id'}`;

    if (route === 'GET info') return reply(200, { name: 'iron-muscle-mcp', api: API_VERSION, version: serverVersion });

    if (route === 'POST login') {
      const body = await json(LOGIN_LIMIT);
      const username = typeof body.username === 'string' ? body.username : '';
      const attempt = mayAttemptLogin(req, username);
      if (!attempt.allowed) return fail(429, 'rate_limited');
      const user = await authenticate(db, username, typeof body.password === 'string' ? body.password : '');
      if (!user) return fail(401, 'invalid_credentials');
      attempt.succeeded();
      return reply(200, { token: createDevice(db, user.id), ...status(user) });
    }

    const device = findDevice(db, req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1]);
    if (!device) return fail(401, 'unauthorized');
    const user = { id: device.user_id, username: device.username };

    switch (route) {
      case 'GET status':
        return reply(200, status(user));

      case 'PUT backup': {
        const body = await json(BACKUP_LIMIT);
        let result;
        try {
          result = saveBackup(db, user.id, JSON.stringify(body.backup ?? null), { deviceId: device.id, baseRevision: body.baseRevision });
        } catch {
          return fail(400, 'invalid_backup');
        }
        return result.saved ? reply(200, backupOf(user.id)) : fail(409, 'conflict', { backup: backupOf(user.id) });
      }

      case 'GET drafts':
        db.prepare("update drafts set delivered_at = ? where user_id = ? and status = 'pending' and delivered_at is null and created_at >= ?").run(Date.now(), user.id, draftCutoff());
        return reply(200, {
          drafts: db.prepare("select id, created_at, source, workout from drafts where user_id = ? and status = 'pending' and created_at >= ? order by created_at desc")
            .all(user.id, draftCutoff()).map(row => ({ id: row.id, createdAt: row.created_at, source: row.source, workout: JSON.parse(row.workout) })),
        });

      case 'POST drafts/:id': {
        const { status: next, sessionId, at } = await json(LOGIN_LIMIT);
        if (next !== 'accepted' && next !== 'dismissed') return fail(400, 'invalid_status');
        // The phone may have been offline, so it says when the user decided.
        const now = Date.now();
        const decided = Date.parse(at);
        const session = next === 'accepted' && typeof sessionId === 'string' && sessionId.length <= 200 ? sessionId : null;
        // Repeating a request is harmless: a draft that is already resolved keeps its first result.
        db.prepare("update drafts set status = ?, resolved_at = ?, session_id = ? where id = ? and user_id = ? and status = 'pending'")
          .run(next, decided <= now && decided > now - 90 * 24 * 60 * 60 * 1000 ? decided : now, session, id, user.id);
        return reply(200, { ok: true });
      }

      case 'GET commands': {
        const wait = Number(new URL(req.url, mcpUrl).searchParams.get('wait'));
        return reply(200, { commands: await commands.take(device, wait * 1000, stop => res.once('close', stop)) });
      }

      case 'POST commands/:id':
        commands.answer(user.id, id, await json(ANSWER_LIMIT));
        return reply(200, { ok: true });

      case 'POST events': {
        const event = workoutEvent(await json(LOGIN_LIMIT));
        if (!event) return fail(400, 'invalid_event');
        webhooks.publish(user.id, event);
        return reply(200, { ok: true });
      }

      case 'GET push':
        return reply(200, {
          configured: Boolean(push?.configured),
          publicKey: push?.publicKey || null,
          subscribed: Boolean(push?.hasDeviceSubscription(user.id, device.id)),
        });

      case 'PUT push': {
        const body = await json(LOGIN_LIMIT);
        if (!push?.save(user.id, device.id, body.subscription)) return fail(400, 'invalid_subscription');
        return reply(200, { ok: true, subscribed: true });
      }

      case 'DELETE push': {
        const body = await json(LOGIN_LIMIT);
        push?.remove(user.id, device.id, body.endpoint);
        return reply(200, { ok: true, subscribed: false });
      }

      case 'DELETE connections/:id':
        db.prepare('delete from webhooks where user_id = ? and client_id = ?').run(user.id, id);
        commands.cancelFrom(user.id, id);
        db.prepare("delete from oidc where account_id = ? and json_extract(payload, '$.clientId') = ?").run(user.id, id);
        return reply(200, status(user));

      case 'DELETE data':
        transaction(db, () => {
          db.prepare('delete from backups where user_id = ?').run(user.id);
          db.prepare('delete from drafts where user_id = ?').run(user.id);
          db.prepare('delete from commands where user_id = ?').run(user.id);
          db.prepare('delete from records where user_id = ?').run(user.id);
          db.prepare('delete from webhooks where user_id = ?').run(user.id);
          db.prepare('delete from push_subscriptions where user_id = ?').run(user.id);
          db.prepare('delete from events where user_id = ?').run(user.id);
          db.prepare('delete from devices where user_id = ?').run(user.id);
          db.prepare('delete from oidc where account_id = ?').run(user.id);
        });
        return reply(200, { ok: true });

      case 'POST logout':
        db.prepare('delete from devices where id = ?').run(device.id);
        return reply(200, { ok: true });

      default:
        return fail(404, 'not_found');
    }
  };
}
