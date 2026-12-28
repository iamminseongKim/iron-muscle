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

const DUPLICATE_WINDOW_MS = 5 * 60 * 1000;
const MAX_PENDING_DRAFTS = 50;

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
export function createUserStore(db, userId, { commands, clientId, source } = {}) {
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

        const { pending } = db.prepare("select count(*) as pending from drafts where user_id = ? and status = 'pending'").get(userId);
        if (pending >= MAX_PENDING_DRAFTS) throw new Error('Draft inbox is full. Review pending drafts in Iron Muscle first.');

        db.prepare('insert into drafts (id, user_id, created_at, source, status, payload_hash, workout) values (?, ?, ?, ?, ?, ?, ?)')
          .run(draft.id, userId, draft.createdAt, draft.source.slice(0, 60), draft.status, hash, workout);
        return draft;
      });
    },

    ...(commands ? {
      runCommand: (action, args) => commands.run(userId, { clientId, source, action, args }),
      getCommand: async id => commands.get(userId, id),
      cancelCommand: async id => commands.cancel(userId, id),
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
