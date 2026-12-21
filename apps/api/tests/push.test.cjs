const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes, createECDH } = require('node:crypto');
const {
  PushService,
  makeAlert,
} = require('../dist/modules/notifications/push.service');
const {
  RealtimeEvents,
} = require('../dist/modules/realtime/realtime-events.module');
const {
  subscription,
  fcmMessage,
} = require('../dist/modules/notifications/push-transport');
const { generateRequestDetails, generateVAPIDKeys } = require('web-push');
const row = {
  userId: randomUUID(),
  sessionId: randomUUID(),
  sender: 'Bình',
  id: randomUUID(),
  platform: 'web',
  destination: 'device',
  muted: null,
};
const event = {
  name: 'message:created',
  messageId: randomUUID(),
  conversationId: randomUUID(),
  payload: { body: 'private text' },
};

test('push preserves recipient scope, mute state and message privacy', () => {
  const data = makeAlert(event, row);
  assert.equal(data.id, event.messageId);
  assert.equal(data.recipient, row.userId);
  assert.ok(!JSON.stringify(data).includes(event.payload.body));
  assert.equal(
    makeAlert({ ...event, targetUserIds: [randomUUID()] }, row),
    undefined,
  );
  assert.equal(
    makeAlert(event, { ...row, muted: JSON.stringify([event.conversationId]) }),
    undefined,
  );
});

test('browser subscriptions only accept supported HTTPS push providers and can be encrypted', () => {
  const keys = {
    auth: randomBytes(16).toString('base64url'),
    p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
  };
  const parse = (endpoint) => subscription(JSON.stringify({ endpoint, keys }));
  for (const host of [
    'web.push.apple.com',
    'fcm.googleapis.com',
    'updates.push.services.mozilla.com',
    'wns2-db5p.notify.windows.com',
  ]) {
    const target = parse('https://' + host + '/example');
    const req = generateRequestDetails(
      target,
      JSON.stringify(makeAlert(event, row)),
      {
        vapidDetails: {
          subject: 'https://pingpongapi.id.vn',
          ...generateVAPIDKeys(),
        },
      },
    );
    assert.equal(req.method, 'POST');
  }
  for (const invalid of [
    'https://localhost/',
    'http://fcm.googleapis.com/',
    'https://fcm.googleapis.com.fake.example',
    'https://user@web.push.apple.com/',
    'https://127.0.0.1/',
  ])
    assert.throws(() => parse(invalid));
});

test('a call invite expires and its cancellation shares its Android collapse key', () => {
  const call = {
    name: 'call:incoming',
    conversationId: randomUUID(),
    payload: { call: { id: randomUUID() } },
  };
  const target = {
    ...row,
    deadline: new Date(5000),
    callStatus: 'ringing',
    participant: 'invited',
    video: 'video',
  };
  const alert = makeAlert(call, target, 1000);
  assert.equal(alert.kind, 'call');
  assert.equal(alert.video, '1');
  assert.equal(makeAlert(call, target, 5000), undefined);
  assert.equal(
    makeAlert(call, { ...target, participant: 'rejected' }, 1000),
    undefined,
  );
  const update = { ...call, name: 'call:updated' };
  assert.equal(makeAlert(update, target, 1000), undefined);
  const dismiss = makeAlert(update, { ...target, callStatus: 'active' }, 1000);
  assert.equal(dismiss.kind, 'dismiss');
  const invite = fcmMessage('target', alert, 4).message;
  assert.equal(invite.android.ttl, '4s');
  assert.ok(
    Object.values(invite.data).every((value) => typeof value === 'string'),
  );
  assert.equal(
    invite.android.collapse_key,
    fcmMessage('target', dismiss, 60).message.android.collapse_key,
  );
});

test('foreground tabs suppress only their own session and invalidated devices are removed', async () => {
  const events = new RealtimeEvents();
  const sent = [],
    deleted = [];
  const db = {
    query: async (sql, args) => {
      if (sql.startsWith('DELETE')) {
        deleted.push(args);
        return;
      }
      return [
        { ...row },
        {
          ...row,
          platform: 'android',
          sessionId: 'android',
          destination: 'mobile',
        },
      ];
    },
  };
  const service = new PushService(db, events);
  service.transport = {
    enabled: true,
    send: async (_, device) => {
      sent.push(device);
      return device !== 'mobile';
    },
  };
  service.onModuleInit();
  events.viewingSession('first', row.sessionId);
  events.viewingSession('second', row.sessionId);
  events.viewingSession('first');
  events.publish(event);
  await Promise.all(service.jobs.values());
  assert.deepEqual(sent, ['mobile']);
  assert.deepEqual(deleted, [[row.id, 'android', 'mobile']]);
  events.viewingSession('second');
  events.publish(event);
  await Promise.all(service.jobs.values());
  assert.ok(sent.includes('device'));
  service.onModuleDestroy();
});
