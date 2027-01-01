import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { parseBackup } from '../_generated/core.mjs';

const SCHEMA = `
create table if not exists settings (key text primary key, value text not null) strict;
create table if not exists users (
  id text primary key,
  username text not null unique,
  password_hash text not null,
  created_at integer not null
) strict;
create table if not exists links (
  token_hash text primary key,
  kind text not null check (kind in ('invite', 'reset')),
  user_id text references users(id) on delete cascade,
  expires_at integer not null
) strict;
create table if not exists admin_sessions (
  token_hash text primary key,
  user_id text not null references users(id) on delete cascade,
  expires_at integer not null
) strict;
create table if not exists clients (
  id text primary key,
  metadata text not null,
  created_at integer not null
) strict;
create table if not exists devices (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  token_hash text not null unique,
  created_at integer not null
) strict;
create table if not exists backups (
  user_id text primary key references users(id) on delete cascade,
  payload text not null,
  revision integer not null default 1,
  device_id text references devices(id) on delete set null,
  updated_at integer not null
) strict;
create table if not exists drafts (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  created_at text not null,
  source text not null,
  status text not null check (status in ('pending', 'accepted', 'dismissed')),
  payload_hash text not null,
  workout text not null
) strict;
create table if not exists commands (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  client_id text not null,
  source text not null,
  action text not null,
  args text not null,
  status text not null check (status in ('pending', 'done', 'failed', 'canceled')),
  result text,
  created_at integer not null
) strict;
create table if not exists records (
  user_id text not null references users(id) on delete cascade,
  kind text not null check (kind in ('body', 'condition', 'feedback')),
  key text not null,
  value text not null,
  updated_at integer not null,
  primary key (user_id, kind, key)
) strict;
create table if not exists webhooks (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  client_id text not null,
  url text not null,
  secret text not null,
  events text not null,
  created_at integer not null,
  last_at integer,
  last_status integer,
  last_error text
) strict;
create table if not exists deliveries (
  event_id text not null,
  webhook_id text not null references webhooks(id) on delete cascade,
  payload text not null,
  attempts integer not null,
  next_at integer not null,
  primary key (event_id, webhook_id)
) strict;
create table if not exists events (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  created_at integer not null
) strict;
create table if not exists push_subscriptions (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  device_id text references devices(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at integer not null
) strict;
create index if not exists push_by_user on push_subscriptions (user_id);
create index if not exists commands_by_user on commands (user_id, status, created_at);
create index if not exists drafts_by_user on drafts (user_id, created_at desc);
create table if not exists oidc (
  model text not null,
  id text not null,
  payload text not null,
  account_id text,
  grant_id text,
  uid text,
  expires_at integer,
  primary key (model, id)
) strict;
create index if not exists oidc_by_grant on oidc (grant_id);
create index if not exists oidc_by_account on oidc (account_id);
`;

/** Columns added after the first release. */
const ADDED_COLUMNS = [
  ['drafts', 'delivered_at', 'integer'],
  ['drafts', 'resolved_at', 'integer'],
  ['drafts', 'session_id', 'text'],
  ['clients', 'dynamic', 'integer not null default 0'],
];

const DUPLICATE_WINDOW_MS = 5 * 60 * 1000;
const MAX_PENDING_DRAFTS = 50;
const DRAFT_LIFETIME_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_RECORDS = 5000;

/** Drafts created before this are expired unless the user already decided. */
export const draftCutoff = () => new Date(Date.now() - DRAFT_LIFETIME_MS).toISOString();

export const sha256 = value => createHash('sha256').update(value).digest('hex');

const EMPTY_BACKUP = {
  format: 'iron-muscle-backup',
  version: 1,
  exportedAt: new Date(0).toISOString(),
  sessions: [],
  customExercises: [],
  activeSession: null,
  gymProfile: null,
  routines: [],
};

export function openDatabase(path) {
  const db = new DatabaseSync(path);
  db.exec('pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 5000; pragma secure_delete = on;');
  db.exec(SCHEMA);
  for (const [table, column, type] of ADDED_COLUMNS) {
    if (!db.prepare(`select 1 from pragma_table_info('${table}') where name = ?`).get(column)) db.exec(`alter table ${table} add column ${column} ${type}`);
  }
  return db;
}

export function transaction(db, work) {
  db.exec('begin immediate');
  try {
    const result = work();
    db.exec('commit');
    return result;
  } catch (error) {
    db.exec('rollback');
    throw error;
  }
}

/** Signing keys are created once and kept in the database, so restarts do not end sessions. */
export function loadSecrets(db) {
  const read = db.prepare('select value from settings where key = ?');
  const once = (key, create) => {
    db.prepare('insert into settings (key, value) values (?, ?) on conflict do nothing').run(key, read.get(key)?.value ?? create());
    return read.get(key).value;
  };
  return {
    cookieKey: once('cookie_key', () => randomBytes(32).toString('base64url')),
    jwk: JSON.parse(once('jwk', () => JSON.stringify({
      ...generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'jwk' }),
      use: 'sig',
      alg: 'RS256',
      kid: randomUUID(),
    }))),
  };
}

/** McpStore bound to one user. Every statement filters by that user's id. */
export function createUserStore(db, userId, { commands, webhooks, push, clientId, source } = {}) {
  const toDraft = row => ({
    id: row.id,
    createdAt: row.created_at,
    source: row.source,
    status: row.status,
    workout: JSON.parse(row.workout),
  });

  return {
    async loadBackup() {
      const row = db.prepare('select payload from backups where user_id = ?').get(userId);
      return row ? parseBackup(row.payload) : structuredClone(EMPTY_BACKUP);
    },

    async queueDraft(draft) {
      const workout = JSON.stringify(draft.workout);
      const hash = sha256(workout);
      return transaction(db, () => {
        const since = new Date(Date.now() - DUPLICATE_WINDOW_MS).toISOString();
        const duplicate = db.prepare(
          "select * from drafts where user_id = ? and payload_hash = ? and status = 'pending' and created_at >= ? limit 1"
        ).get(userId, hash, since);
        if (duplicate) return toDraft(duplicate);

        const { pending } = db.prepare("select count(*) as pending from drafts where user_id = ? and status = 'pending' and created_at >= ?").get(userId, draftCutoff());
        if (pending >= MAX_PENDING_DRAFTS) throw new Error('Draft inbox is full. Review pending drafts in Iron Muscle first.');

        db.prepare('insert into drafts (id, user_id, created_at, source, status, payload_hash, workout) values (?, ?, ?, ?, ?, ?, ?)')
          .run(draft.id, userId, draft.createdAt, draft.source.slice(0, 60), draft.status, hash, workout);
        if (push) {
          void push.sendToUser(userId, {
            title: 'AI 운동 초안 도착',
            body: `${draft.source.slice(0, 40)} · ${String(draft.workout?.title || '').slice(0, 80)}`,
            tag: `iron-ai-draft-${draft.id}`,
          });
        }
        return draft;
      });
    },

    ...(commands ? {
      runCommand: (action, args) => commands.run(userId, { clientId, source, action, args }),
      getCommand: async id => commands.get(userId, id),
      cancelCommand: async id => commands.cancel(userId, id),
    } : {}),

    async draftStatus(id) {
      const iso = value => (value ? new Date(value).toISOString() : null);
      return db.prepare(`select id, created_at, source, status, delivered_at, resolved_at, session_id, json_extract(workout, '$.title') as title
        from drafts where user_id = ? and (? is null or id = ?) order by created_at desc limit 20`).all(userId, id ?? null, id ?? null)
        .map(row => {
          const open = row.status === 'pending';
          const expired = open && row.created_at < draftCutoff();
          const applied = row.status === 'accepted';
          return {
            draftId: row.id, title: row.title, source: row.source, createdAt: row.created_at,
            status: expired ? 'expired' : open ? 'pending' : applied ? 'applied' : 'rejected',
            delivery: expired ? 'expired' : !open ? row.status : row.delivered_at ? 'delivered' : 'queued',
            deliveredAt: iso(row.delivered_at), resolvedAt: iso(row.resolved_at), appliedAt: applied ? iso(row.resolved_at) : null,
            expiresAt: open ? iso(Date.parse(row.created_at) + DRAFT_LIFETIME_MS) : null,
            // A draft starts a workout. Nothing in the app saves it as a routine.
            sessionId: row.session_id, routineId: null,
          };
        });
    },

    records: {
      async get(kind, key) {
        const row = db.prepare('select value from records where user_id = ? and kind = ? and key = ?').get(userId, kind, key);
        return row ? JSON.parse(row.value) : null;
      },
      async put(kind, key, value) {
        const { total } = db.prepare('select count(*) as total from records where user_id = ? and kind = ? and key <> ?').get(userId, kind, key);
        if (total >= MAX_RECORDS) throw new Error('Too many records are stored.');
        db.prepare(`insert into records (user_id, kind, key, value, updated_at) values (?, ?, ?, ?, ?)
          on conflict (user_id, kind, key) do update set value = excluded.value, updated_at = excluded.updated_at`)
          .run(userId, kind, key, JSON.stringify(value), Date.now());
      },
      async list(kind, { from = '', to = '9999', limit }) {
        return db.prepare('select value from records where user_id = ? and kind = ? and key >= ? and key <= ? order by key desc limit ?')
          .all(userId, kind, from, to, limit).map(row => JSON.parse(row.value));
      },
    },

    ...(webhooks ? {
      webhooks: {
        register: async (url, events) => webhooks.register(userId, clientId, url, events),
        list: async () => webhooks.list(userId),
        remove: async id => webhooks.remove(userId, id),
      },
    } : {}),

    async listDrafts() {
      return db.prepare('select * from drafts where user_id = ? order by created_at desc limit 50').all(userId).map(toDraft);
    },
  };
}

/**
 * Replaces a user's copy. With a device, the copy must be the one that device last saw, unless the same
 * device wrote it: a lost response must not look like a conflict with itself.
 */
export function saveBackup(db, userId, raw, { deviceId = null, baseRevision = null } = {}) {
  const payload = JSON.stringify(parseBackup(raw));
  return transaction(db, () => {
    const stored = db.prepare('select revision, device_id from backups where user_id = ?').get(userId);
    if (deviceId && stored && stored.device_id !== deviceId && stored.revision !== baseRevision) return { saved: false };
    db.prepare(`insert into backups (user_id, payload, device_id, updated_at) values (?, ?, ?, ?)
      on conflict (user_id) do update set payload = excluded.payload, revision = revision + 1,
        device_id = excluded.device_id, updated_at = excluded.updated_at`)
      .run(userId, payload, deviceId, Date.now());
    return { saved: true };
  });
}
