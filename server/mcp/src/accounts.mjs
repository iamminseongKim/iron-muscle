import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { sha256, transaction } from './db.mjs';

const scrypt = promisify(scryptCallback);
const SCRYPT = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const LINK_TTL_MS = 72 * 60 * 60 * 1000;
export const ADMIN_SESSION_MS = 30 * 60 * 1000;

export const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 200;
const USERNAME = /^[a-z0-9_-]{3,32}$/;

/** Error whose message is a UI string key and safe to show. */
export class AccountError extends Error {}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, 32, SCRYPT);
  return `${salt.toString('base64url')}.${key.toString('base64url')}`;
}

async function passwordMatches(password, stored) {
  const [salt, expected] = stored.split('.').map(part => Buffer.from(part, 'base64url'));
  return timingSafeEqual(await scrypt(password.normalize('NFKC'), salt, 32, SCRYPT), expected);
}

const decoyHash = hashPassword(randomUUID());

export const findUser = (db, id) => db.prepare('select id, username from users where id = ?').get(id);
export const findUserByName = (db, username) => db.prepare('select id, username from users where username = ?').get(username);

export async function authenticate(db, username, password) {
  const user = db.prepare('select * from users where username = ?').get(username.trim().toLowerCase());
  // Unknown names cost the same time as wrong passwords.
  const matches = password.length <= MAX_PASSWORD_LENGTH && await passwordMatches(password, user?.password_hash ?? await decoyHash);
  return user && matches ? { id: user.id, username: user.username } : null;
}

/** Creates a single-use link token. Only its hash is stored. */
export function createLink(db, kind, userId = null) {
  const token = randomBytes(32).toString('base64url');
  db.prepare('delete from links where expires_at < ?').run(Date.now());
  db.prepare('insert into links (token_hash, kind, user_id, expires_at) values (?, ?, ?, ?)')
    .run(sha256(token), kind, userId, Date.now() + LINK_TTL_MS);
  return token;
}

export const findLink = (db, token) =>
  db.prepare('select * from links where token_hash = ? and expires_at >= ?').get(sha256(token), Date.now());

export const countUsers = db => db.prepare('select count(*) as total from users').get().total;

/** Signs the administrator in to the invitation page. Only the hash of the token is stored. */
export function createAdminSession(db, userId) {
  const token = randomBytes(32).toString('base64url');
  db.prepare('delete from admin_sessions where expires_at < ?').run(Date.now());
  db.prepare('insert into admin_sessions (token_hash, user_id, expires_at) values (?, ?, ?)').run(sha256(token), userId, Date.now() + ADMIN_SESSION_MS);
  return token;
}

export const findAdminSession = (db, token) => token && db.prepare(
  'select users.id, username from admin_sessions join users on users.id = user_id where token_hash = ? and expires_at >= ?'
).get(sha256(token), Date.now());

export const endAdminSession = (db, token) => db.prepare('delete from admin_sessions where token_hash = ?').run(sha256(token));

/** Signs in one app installation. Only the hash of its token is stored. */
export function createDevice(db, userId) {
  const token = randomBytes(32).toString('base64url');
  db.prepare('insert into devices (id, user_id, token_hash, created_at) values (?, ?, ?, ?)').run(randomUUID(), userId, sha256(token), Date.now());
  return token;
}

export const findDevice = (db, token) => token && db.prepare(
  'select devices.id, user_id, username from devices join users on users.id = user_id where token_hash = ?'
).get(sha256(token));

/** Ends every AI connection, app sign-in, and login session of a user. */
export function revokeAccess(db, userId) {
  db.prepare('delete from oidc where account_id = ?').run(userId);
  db.prepare('delete from admin_sessions where user_id = ?').run(userId);
  db.prepare('delete from devices where user_id = ?').run(userId);
  db.prepare('delete from commands where user_id = ?').run(userId);
  db.prepare('delete from webhooks where user_id = ?').run(userId);
}

export async function redeemLink(db, token, { username, password }, maxUsers) {
  if (!findLink(db, token)) throw new AccountError('링크가 만료되었거나 이미 사용되었습니다.');
  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new AccountError('비밀번호는 12자 이상이어야 합니다.');
  }
  const passwordHash = await hashPassword(password);

  transaction(db, () => {
    // Checked again: another request may have used the link while the password was hashed.
    const link = findLink(db, token);
    if (!link) throw new AccountError('링크가 만료되었거나 이미 사용되었습니다.');

    if (link.kind === 'reset') {
      db.prepare('update users set password_hash = ? where id = ?').run(passwordHash, link.user_id);
      revokeAccess(db, link.user_id);
    } else {
      const name = username.trim().toLowerCase();
      if (!USERNAME.test(name)) throw new AccountError('이름은 영문 소문자, 숫자, -, _로 3~32자여야 합니다.');
      if (findUserByName(db, name)) throw new AccountError('이미 사용 중인 이름입니다.');
      if (countUsers(db) >= maxUsers) {
        throw new AccountError('더 이상 계정을 만들 수 없습니다. 관리자에게 문의하세요.');
      }
      db.prepare('insert into users (id, username, password_hash, created_at) values (?, ?, ?, ?)')
        .run(randomUUID(), name, passwordHash, Date.now());
    }
    db.prepare('delete from links where token_hash = ?').run(link.token_hash);
  });
}

/** Counts attempts per key in a fixed window. Attempts are counted before the password is checked. */
export function createLimiter({ limit, windowMs }) {
  const entries = new Map();
  return {
    take(key) {
      const now = Date.now();
      if (entries.size > 10_000) {
        for (const [name, entry] of entries) if (entry.resetAt <= now) entries.delete(name);
      }
      let entry = entries.get(key);
      if (!entry || entry.resetAt <= now) entries.set(key, entry = { count: 0, resetAt: now + windowMs });
      entry.count += 1;
      return entry.count <= limit;
    },
    clear(key) {
      entries.delete(key);
    },
  };
}
