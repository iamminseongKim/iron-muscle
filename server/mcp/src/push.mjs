import { randomUUID } from 'node:crypto';
import webpush from 'web-push';

const MAX_SUBSCRIPTIONS_PER_USER = 10;

function readOrCreateVapidKeys(db) {
  const envPublic = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPrivate = process.env.VAPID_PRIVATE_KEY?.trim();
  if (envPublic && envPrivate) {
    return { publicKey: envPublic, privateKey: envPrivate };
  }
  const existing = db.prepare('select value from settings where key = ?').get('vapid_keys');
  if (existing) {
    try {
      const parsed = JSON.parse(existing.value);
      if (typeof parsed?.publicKey === 'string' && typeof parsed?.privateKey === 'string') return parsed;
    } catch { /* Regenerate below if corrupted. */ }
  }
  const generated = webpush.generateVAPIDKeys();
  db.prepare('insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value')
    .run('vapid_keys', JSON.stringify(generated));
  return generated;
}

export function validatePushSubscription(input) {
  if (!input || typeof input !== 'object') return null;
  const endpoint = typeof input.endpoint === 'string' ? input.endpoint.trim() : '';
  const p256dh = typeof input.keys?.p256dh === 'string' ? input.keys.p256dh.trim() : '';
  const auth = typeof input.keys?.auth === 'string' ? input.keys.auth.trim() : '';
  if (!endpoint || !p256dh || !auth || endpoint.length > 2048 || p256dh.length > 512 || auth.length > 256) return null;
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh, auth };
}

/**
 * Per-user Web Push subscription store and dispatcher.
 * Only users who explicitly enable push in MY > AI Connection have subscriptions stored.
 */
export function createPushService(db, { issuer, sendNotification = webpush.sendNotification.bind(webpush) }) {
  const keys = readOrCreateVapidKeys(db);
  const subject = (process.env.VAPID_SUBJECT || issuer || 'https://localhost').trim();
  const safeSubject = subject.startsWith('mailto:') || subject.startsWith('https://') ? subject : 'mailto:admin@localhost';
  const configured = Boolean(keys.publicKey && keys.privateKey);
  if (configured) {
    try {
      webpush.setVapidDetails(safeSubject, keys.publicKey, keys.privateKey);
    } catch {
      // Tests using http://localhost issuers may use a custom sendNotification mock.
    }
  }

  return {
    publicKey: keys.publicKey,
    configured,

    hasDeviceSubscription(userId, deviceId) {
      return Boolean(db.prepare('select 1 from push_subscriptions where user_id = ? and device_id = ? limit 1').get(userId, deviceId));
    },

    save(userId, deviceId, raw) {
      const sub = validatePushSubscription(raw);
      if (!sub) return false;
      const existing = db.prepare('select id from push_subscriptions where endpoint = ?').get(sub.endpoint);
      if (!existing) {
        const { total } = db.prepare('select count(*) as total from push_subscriptions where user_id = ?').get(userId);
        if (total >= MAX_SUBSCRIPTIONS_PER_USER) {
          db.prepare('delete from push_subscriptions where id in (select id from push_subscriptions where user_id = ? order by created_at asc limit ?)')
            .run(userId, total - MAX_SUBSCRIPTIONS_PER_USER + 1);
        }
      }
      db.prepare(`insert into push_subscriptions (id, user_id, device_id, endpoint, p256dh, auth, created_at)
        values (?, ?, ?, ?, ?, ?, ?)
        on conflict (endpoint) do update set user_id = excluded.user_id, device_id = excluded.device_id,
          p256dh = excluded.p256dh, auth = excluded.auth, created_at = excluded.created_at`)
        .run(existing?.id || randomUUID(), userId, deviceId, sub.endpoint, sub.p256dh, sub.auth, Date.now());
      return true;
    },

    remove(userId, deviceId, endpoint) {
      if (typeof endpoint === 'string' && endpoint.trim()) {
        db.prepare('delete from push_subscriptions where user_id = ? and endpoint = ?').run(userId, endpoint.trim());
      } else {
        db.prepare('delete from push_subscriptions where user_id = ? and device_id = ?').run(userId, deviceId);
      }
    },

    async sendToUser(userId, payload) {
      const rows = db.prepare('select id, endpoint, p256dh, auth from push_subscriptions where user_id = ?').all(userId);
      if (!rows.length) return 0;
      const body = JSON.stringify({
        title: String(payload.title || 'Iron Muscle').slice(0, 120),
        body: String(payload.body || '').slice(0, 240),
        tag: String(payload.tag || 'iron-ai-event').slice(0, 120),
      });
      let sent = 0;
      await Promise.all(rows.map(async row => {
        try {
          await sendNotification(
            { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
            body,
            { TTL: 3600 },
          );
          sent += 1;
        } catch (error) {
          const status = error?.statusCode;
          if (status === 404 || status === 410) {
            db.prepare('delete from push_subscriptions where id = ?').run(row.id);
          }
        }
      }));
      return sent;
    },
  };
}
