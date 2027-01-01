import assert from 'node:assert/strict';
import test from 'node:test';
import { createDevice, createLink, redeemLink } from '../src/accounts.mjs';
import { createUserStore, openDatabase } from '../src/db.mjs';
import { createPushService, validatePushSubscription } from '../src/push.mjs';

test('validatePushSubscription requires https endpoint and keys', () => {
  assert.equal(validatePushSubscription({ endpoint: 'http://example.com/p', keys: { p256dh: 'a', auth: 'b' } }), null);
  assert.equal(validatePushSubscription({ endpoint: 'https://example.com/p', keys: { p256dh: '', auth: 'b' } }), null);
  assert.deepEqual(
    validatePushSubscription({ endpoint: 'https://push.example/sub/1', keys: { p256dh: 'key1', auth: 'auth1' } }),
    { endpoint: 'https://push.example/sub/1', p256dh: 'key1', auth: 'auth1' },
  );
});

test('push service persists VAPID keys, isolates users, notifies on new drafts, and prunes 410 endpoints', async () => {
  const db = openDatabase(':memory:');
  const sent = [];
  const push = createPushService(db, {
    issuer: 'https://mcp.example',
    sendNotification: async (sub, body) => {
      if (sub.endpoint.endsWith('/expired')) {
        const err = new Error('Gone');
        err.statusCode = 410;
        throw err;
      }
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(body) });
    },
  });
  assert.ok(push.publicKey);

  // User A & User B
  await redeemLink(db, createLink(db, 'invite'), { username: 'alice', password: 'password1234' }, 10);
  await redeemLink(db, createLink(db, 'invite'), { username: 'bob', password: 'password1234' }, 10);
  const userA = db.prepare('select id from users where username = ?').get('alice');
  const userB = db.prepare('select id from users where username = ?').get('bob');
  const devA = createDevice(db, userA.id);
  const devARow = db.prepare('select id from devices where user_id = ?').get(userA.id);
  const devB = createDevice(db, userB.id);
  const devBRow = db.prepare('select id from devices where user_id = ?').get(userB.id);
  assert.ok(devA && devB);

  assert.equal(push.save(userA.id, devARow.id, { endpoint: 'https://push.example/alice', keys: { p256dh: 'p1', auth: 'a1' } }), true);
  assert.equal(push.save(userA.id, devARow.id, { endpoint: 'https://push.example/expired', keys: { p256dh: 'p2', auth: 'a2' } }), true);
  assert.equal(push.save(userB.id, devBRow.id, { endpoint: 'https://push.example/bob', keys: { p256dh: 'p3', auth: 'a3' } }), true);

  assert.equal(push.hasDeviceSubscription(userA.id, devARow.id), true);

  const storeA = createUserStore(db, userA.id, { push });
  const draft = {
    id: 'd-1',
    createdAt: new Date().toISOString(),
    source: 'Claude',
    status: 'pending',
    workout: { title: 'Push Day', exercises: [{ sourceName: 'Bench Press', sets: [{ weight: 60, reps: 10 }] }] },
  };
  await storeA.queueDraft(draft);
  // Allow fire-and-forget sendToUser to settle.
  await new Promise(resolve => setTimeout(resolve, 20));

  assert.equal(sent.length, 1, 'only alice active subscription notified');
  assert.equal(sent[0].endpoint, 'https://push.example/alice');
  assert.equal(sent[0].payload.title, 'AI 운동 초안 도착');
  assert.match(sent[0].payload.body, /Push Day/);

  // 410 endpoint should have been pruned
  const remaining = db.prepare('select endpoint from push_subscriptions where user_id = ?').all(userA.id).map(r => r.endpoint);
  assert.deepEqual(remaining, ['https://push.example/alice']);

  // Duplicate draft must not trigger another push
  await storeA.queueDraft({ ...draft, id: 'd-2' });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(sent.length, 1);

  push.remove(userA.id, devARow.id);
  assert.equal(push.hasDeviceSubscription(userA.id, devARow.id), false);
});
