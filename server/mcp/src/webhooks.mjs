import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { transaction } from './db.mjs';

export const EVENTS = ['workout.finished', 'workout.canceled'];
const MAX_WEBHOOKS = 5;
const TIMEOUT_MS = 10_000;
const MINUTE = 60_000;
/** Waits before each new attempt. After the last one the delivery is dropped. */
const RETRY_MS = [MINUTE, 5 * MINUTE, 30 * MINUTE, 120 * MINUTE, 360 * MINUTE];
const CHECK_MS = 30_000;

const reserved = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) reserved.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) reserved.addSubnet(address, prefix, 'ipv6');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

/** A webhook must not reach this host, its private network, or the cloud metadata service. */
export function isPublicAddress(address) {
  const family = isIP(address);
  if (family === 4) return !reserved.check(address, 'ipv4');
  return family === 6 && globalV6.check(address, 'ipv6') && !reserved.check(address, 'ipv6');
}

/** Used for the connection itself, so a name cannot change its address between a check and the request. */
function publicLookup(hostname, options, callback) {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error);
    if (!addresses.length || !addresses.every(item => isPublicAddress(item.address))) return callback(new Error('The address is not public.'));
    if (options.all) callback(null, addresses); else callback(null, addresses[0].address, addresses[0].family);
  });
}

/** Standard Webhooks signature: base64 HMAC-SHA256 of "id.timestamp.body". */
export const sign = (secret, id, timestamp, body) =>
  `v1,${createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${timestamp}.${body}`).digest('base64')}`;

function post(url, headers, body, allowPrivate) {
  return new Promise((resolve, reject) => {
    const send = url.startsWith('https:') ? httpsRequest : httpRequest;
    const request = send(url, { method: 'POST', headers, agent: false, signal: AbortSignal.timeout(TIMEOUT_MS), ...(allowPrivate ? {} : { lookup: publicLookup }) }, response => {
      // Only the status matters. Redirects are not followed.
      resolve(response.statusCode);
      response.destroy();
    });
    request.on('error', reject);
    request.end(body);
  });
}

export function createWebhooks(db, { allowPrivate = false, retryMs = RETRY_MS } = {}) {
  function checkUrl(value) {
    let url;
    try { url = new URL(value); } catch { throw new Error('url is not a valid address.'); }
    if (url.username || url.password) throw new Error('url must not contain a user name or password.');
    url.hash = '';
    if (allowPrivate) return url.href;
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (url.protocol !== 'https:' || url.port) throw new Error('url must be an https address on the default port.');
    if (isIP(host) ? !isPublicAddress(host) : !host.includes('.') || /\.(local|internal|localhost)\.?$/.test(host)) throw new Error('url must be a public address.');
    return url.href;
  }

  async function deliver(row) {
    const timestamp = Math.floor(Date.now() / 1000);
    let status = null, error = null;
    try {
      status = await post(row.url, {
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(row.payload), 'User-Agent': 'IronMuscle-Webhooks/1',
        'webhook-id': row.event_id, 'webhook-timestamp': String(timestamp), 'webhook-signature': sign(row.secret, row.event_id, timestamp, row.payload),
      }, row.payload, allowPrivate);
      if (status < 200 || status > 299) error = `HTTP ${status}`;
    } catch (reason) {
      error = reason.name === 'TimeoutError' ? 'Timed out' : String(reason.message || reason.code || reason).slice(0, 200);
    }
    const wait = retryMs[row.attempts];
    if (!error || wait === undefined) db.prepare('delete from deliveries where event_id = ? and webhook_id = ?').run(row.event_id, row.webhook_id);
    else db.prepare('update deliveries set attempts = attempts + 1, next_at = ? where event_id = ? and webhook_id = ?').run(Date.now() + wait, row.event_id, row.webhook_id);
    db.prepare('update webhooks set last_at = ?, last_status = ?, last_error = ? where id = ?').run(Date.now(), status, error, row.webhook_id);
  }

  let running = null, again = false, closed = false;
  /** Sends everything that is due. One pass at a time, so a delivery is never sent twice at once. */
  function flush() {
    if (closed) return Promise.resolve();
    if (running) { again = true; return running; }
    running = (async () => {
      do {
        again = false;
        const due = db.prepare('select deliveries.*, url, secret from deliveries join webhooks on webhooks.id = webhook_id where next_at <= ? order by next_at limit 20').all(Date.now());
        await Promise.all(due.map(deliver));
        if (due.length === 20) again = true;
      } while (again && !closed);
    })().catch(error => { if (!closed) console.error(error); }).finally(() => { running = null; });
    return running;
  }
  const timer = setInterval(flush, CHECK_MS);
  timer.unref();

  return {
    flush,
    async close() { closed = true; clearInterval(timer); await running; },

    register(userId, clientId, value, events) {
      const url = checkUrl(value);
      const id = randomUUID();
      const secret = `whsec_${randomBytes(32).toString('base64')}`;
      transaction(db, () => {
        const { total } = db.prepare('select count(*) as total from webhooks where user_id = ?').get(userId);
        if (total >= MAX_WEBHOOKS) throw new Error(`Up to ${MAX_WEBHOOKS} webhooks can be registered. Delete one first.`);
        db.prepare('insert into webhooks (id, user_id, client_id, url, secret, events, created_at) values (?, ?, ?, ?, ?, ?, ?)')
          .run(id, userId, clientId, url, secret, JSON.stringify(events), Date.now());
      });
      return {
        webhookId: id, url, events, secret,
        signature: 'Standard Webhooks. webhook-signature is "v1," + base64(HMAC-SHA256(key, `${webhook-id}.${webhook-timestamp}.${body}`)), and key is the base64-decoded secret after whsec_. Compare in constant time and reject old timestamps.',
        note: 'The secret is not shown again. A failed delivery is retried 5 times with the same webhook-id. Disconnecting this AI app deletes the webhook.',
      };
    },
    list: userId => db.prepare('select * from webhooks where user_id = ? order by created_at').all(userId).map(row => ({
      webhookId: row.id, url: row.url, events: JSON.parse(row.events), createdAt: new Date(row.created_at).toISOString(),
      lastDelivery: row.last_at && { at: new Date(row.last_at).toISOString(), status: row.last_status, error: row.last_error },
    })),
    remove: (userId, id) => db.prepare('delete from webhooks where id = ? and user_id = ?').run(id, userId).changes > 0,

    /** The same event may arrive twice when the app did not get our answer. */
    publish(userId, { id, type, workout }) {
      const payload = JSON.stringify({ id, type, timestamp: new Date().toISOString(), data: workout });
      const eventId = `${userId}:${id}`;
      const isNew = transaction(db, () => {
        db.prepare('delete from events where created_at < ?').run(Date.now() - 7 * 24 * 60 * MINUTE);
        if (!db.prepare('insert into events (id, user_id, created_at) values (?, ?, ?) on conflict do nothing').run(eventId, userId, Date.now()).changes) return false;
        for (const hook of db.prepare('select id, events from webhooks where user_id = ?').all(userId)) {
          if (JSON.parse(hook.events).includes(type)) db.prepare('insert into deliveries (event_id, webhook_id, payload, attempts, next_at) values (?, ?, ?, 0, ?)').run(id, hook.id, payload, Date.now());
        }
        return true;
      });
      if (isNew) void flush();
    },
  };
}
