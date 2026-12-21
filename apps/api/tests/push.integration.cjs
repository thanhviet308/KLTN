// Dedicated CI database only. The transport is replaced so no notifications leave the test process.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
require('reflect-metadata');
const { DataSource } = require('typeorm');
const { typeormOptions } = require('../dist/modules/database/typeorm-options');
const { User } = require('../dist/modules/database/entities/user.entity');
const { Session } = require('../dist/modules/database/entities/session.entity');
const {
  Friendship,
} = require('../dist/modules/database/entities/friendship.entity');
const { Call } = require('../dist/modules/database/entities/call.entity');
const {
  CallParticipant,
} = require('../dist/modules/database/entities/call-participant.entity');
const {
  ConversationsService,
} = require('../dist/modules/conversations/conversations.service');
const {
  MessagesService,
} = require('../dist/modules/messages/messages.service');
const { PushService } = require('../dist/modules/notifications/push.service');
const {
  RealtimeEvents,
} = require('../dist/modules/realtime/realtime-events.module');
test(
  'session-bound push registration, recipient visibility, call dismissal and session revocation',
  { skip: !process.env.PUSH_TEST_DATABASE_URL },
  async () => {
    process.env.MESSAGE_ENCRYPTION_KEYS =
      '1:' + randomBytes(32).toString('hex');
    const db = new DataSource(
      typeormOptions(process.env.PUSH_TEST_DATABASE_URL),
    );
    await db.initialize();
    try {
      const create = () =>
        db.getRepository(User).save({
          email: randomUUID() + '@example.com',
          displayName: 'Notification tester',
          passwordHash: randomUUID(),
          role: 'user',
        });
      const owner = await create(),
        other = await create();
      const [pairLowId, pairHighId] = [owner.id, other.id].sort();
      await db.getRepository(Friendship).save({
        pairLowId,
        pairHighId,
        requesterId: owner.id,
        recipientId: other.id,
        status: 'accepted',
      });
      const cs = new ConversationsService(db);
      const { conversation } = await cs.create(owner.id, {
        type: 'group',
        memberIds: [other.id],
        title: 'Push test',
        clientRequestId: randomUUID(),
      });
      const events = new RealtimeEvents(),
        service = new PushService(db, events),
        sent = [];
      service.transport = {
        enabled: true,
        send: async (platform, device, data) => {
          sent.push(data);
          return true;
        },
      };
      service.onModuleInit();
      const principal = async (user) => ({
        user,
        sessionId: (
          await db.getRepository(Session).save({
            userId: user.id,
            expiresAt: new Date(Date.now() + 3600000),
          })
        ).id,
      });
      const a = await principal(owner),
        b = await principal(other);
      for (const account of [a, b, b])
        await service.register(account, {
          platform: 'android',
          destination: randomUUID(),
        });
      const ms = new MessagesService(
        db,
        cs,
        events,
        { take() {} },
        { predict: async () => null },
      );
      const { message } = await ms.send(owner.id, conversation.id, {
        type: 'text',
        body: 'private',
        clientMessageId: randomUUID(),
      });
      await Promise.all(service.jobs.values());
      assert.deepEqual(
        sent.map((d) => [d.recipient, d.id]),
        [[other.id.toLowerCase(), message.id.toLowerCase()]],
      );
      const call = await db.getRepository(Call).save({
        conversationId: conversation.id,
        initiatorId: owner.id,
        clientRequestId: randomUUID(),
        roomName: randomUUID(),
        type: 'audio',
        status: 'ringing',
        ringExpiresAt: new Date(Date.now() + 30000),
      });
      await db.getRepository(CallParticipant).insert({
        conversationId: conversation.id,
        callId: call.id,
        userId: other.id,
        status: 'invited',
      });
      const publish = async (name) => {
        events.publish({
          name,
          conversationId: conversation.id,
          payload: { call },
        });
        await Promise.all(service.jobs.values());
      };
      await publish('call:incoming');
      await db
        .getRepository(CallParticipant)
        .update({ callId: call.id, userId: other.id }, { status: 'rejected' });
      await publish('call:updated');
      assert.deepEqual(
        sent.map((d) => d.kind),
        ['message', 'call', 'dismiss'],
      );
      await db.query(
        'UPDATE sessions SET revoked_at=DATEADD(second,1,SYSDATETIMEOFFSET()) WHERE id=@0',
        [b.sessionId],
      );
      await ms.send(owner.id, conversation.id, {
        type: 'text',
        body: 'another message',
        clientMessageId: randomUUID(),
      });
      await Promise.all(service.jobs.values());
      assert.equal(sent.length, 3);
      await service.remove(a);
      await service.remove(b);
    } finally {
      await db.destroy();
    }
  },
);
