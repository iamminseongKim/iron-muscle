import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { transaction } from './db.mjs';

const LIFETIME_MS = 2 * 60 * 60 * 1000;
const KEEP_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING = 50;
const MAX_WAIT_MS = 25_000;
/** How long an AI app waits for the phone's answer before it is told to check later. */
const ANSWER_MS = 20_000;
const OFFLINE_ANSWER_MS = 1_500;
const ONLINE_GRACE_MS = 5_000;

/**
 * Relays commands from AI apps to the user's phone. Rows survive a restart; waiting is in memory,
 * which is enough because the server is a single process.
 */
export function createCommands(db, { answerMs = ANSWER_MS, onQueued } = {}) {
  const events = new EventEmitter().setMaxListeners(0);
  const listening = new Map();
  const lastSeen = new Map();

  const online = userId => listening.get(userId) > 0 || Date.now() - (lastSeen.get(userId) ?? 0) < ONLINE_GRACE_MS;

  /** Resolves true on the event, false on timeout or when the caller goes away. */
  const waitFor = (name, ms, onStop) => new Promise(resolve => {
    const done = value => { clearTimeout(timer); events.off(name, hit); resolve(value); };
    const hit = () => done(true);
    const timer = setTimeout(done, ms, false);
    events.on(name, hit);
    onStop?.(() => done(false));
  });

  const removeOld = () => db.prepare('delete from commands where created_at < ?').run(Date.now() - KEEP_MS);

  const read = (userId, id) => {
    const row = db.prepare('select * from commands where id = ? and user_id = ?').get(id, userId);
    if (!row) return null;
    const status = row.status === 'pending' && row.created_at < Date.now() - LIFETIME_MS ? 'expired' : row.status;
    return { commandId: row.id, action: row.action, status, appOnline: online(userId), ...(row.result ? JSON.parse(row.result) : {}) };
  };

  return {
    async run(userId, { clientId, source, action, args }) {
      const id = randomUUID();
      transaction(db, () => {
        removeOld();
        if (!db.prepare('select 1 from devices where user_id = ? limit 1').get(userId)) {
          throw new Error('No phone is connected. The user must open Iron Muscle > MY > AI connection and sign in to this server.');
        }
        const { pending } = db.prepare("select count(*) as pending from commands where user_id = ? and status = 'pending' and created_at >= ?").get(userId, Date.now() - LIFETIME_MS);
        if (pending >= MAX_PENDING) throw new Error('Too many commands are waiting for the phone. Ask the user to open Iron Muscle.');
        db.prepare("insert into commands (id, user_id, client_id, source, action, args, status, created_at) values (?, ?, ?, ?, ?, ?, 'pending', ?)")
          .run(id, userId, clientId, source.slice(0, 60), action, JSON.stringify(args), Date.now());
      });
      const isOnline = online(userId);
      const answered = waitFor(`answer ${id}`, isOnline ? answerMs : Math.min(answerMs, OFFLINE_ANSWER_MS));
      events.emit(`command ${userId}`);
      if (!isOnline && onQueued) {
        void onQueued({ userId, id, source, action });
      }
      await answered;
      const command = read(userId, id);
      // Once the AI app has the answer there is no reason to keep it. Late answers wait for get_command_status.
      if (command?.status === 'done' || command?.status === 'failed') db.prepare('delete from commands where id = ?').run(id);
      return command ?? { commandId: id, action, status: 'canceled', appOnline: false };
    },

    get: read,

    cancel(userId, id) {
      db.prepare("update commands set status = 'canceled', args = '{}' where id = ? and user_id = ? and status = 'pending'").run(id, userId);
      return read(userId, id);
    },

    cancelFrom(userId, clientId) {
      db.prepare("update commands set status = 'canceled', args = '{}' where user_id = ? and client_id = ? and status = 'pending'").run(userId, clientId);
    },

    /** Long poll. Only the phone whose copy is stored gets commands, so two devices never run the same one. */
    async take(device, waitMs, onClose) {
      const { user_id: userId, id: deviceId } = device;
      removeOld();
      const owns = () => {
        const owner = db.prepare('select device_id from backups where user_id = ?').get(userId)?.device_id;
        return !owner || owner === deviceId;
      };
      const pending = () => {
        if (!owns()) return [];
        return db.prepare("select id, action, args, source, created_at from commands where user_id = ? and status = 'pending' and created_at >= ? order by created_at, rowid")
          .all(userId, Date.now() - LIFETIME_MS)
          .map(row => ({ id: row.id, action: row.action, args: JSON.parse(row.args), source: row.source, ageMs: Date.now() - row.created_at }));
      };
      const counted = owns();
      if (counted) listening.set(userId, (listening.get(userId) ?? 0) + 1);
      try {
        const now = pending();
        if (now.length) return now;
        const deadline = Math.min(Math.max(0, waitMs || 0), MAX_WAIT_MS);
        if (deadline) await waitFor(`command ${userId}`, deadline, onClose);
        return pending();
      } finally {
        if (counted) {
          listening.set(userId, listening.get(userId) - 1);
          if (!listening.get(userId)) listening.delete(userId);
          lastSeen.set(userId, Date.now());
        }
      }
    },

    answer(userId, id, { ok, result, error }) {
      const value = ok === true ? { result: result ?? null } : { error: typeof error === 'string' ? error.slice(0, 1000) : 'The app could not run this.' };
      // The first answer wins. Arguments are no longer needed.
      const { changes } = db.prepare("update commands set status = ?, result = ?, args = '{}' where id = ? and user_id = ? and status = 'pending'")
        .run(ok === true ? 'done' : 'failed', JSON.stringify(value), id, userId);
      if (changes) events.emit(`answer ${id}`);
    },
  };
}
