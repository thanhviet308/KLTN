// Use a dedicated disposable SQL Server database. Each run generates fresh test keys.
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Readable } = require('node:stream');
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
require('reflect-metadata');
const { DataSource } = require('typeorm');
const { typeormOptions } = require('../dist/modules/database/typeorm-options');
const {
  ConversationsService,
} = require('../dist/modules/conversations/conversations.service');
const {
  MessagesService,
} = require('../dist/modules/messages/messages.service');
const {
  MessagesController,
} = require('../dist/modules/messages/messages.controller');
const {
  ChatFilesService,
} = require('../dist/modules/messages/chat-files.service');
const { CallsService } = require('../dist/modules/calls/calls.service');
const { User } = require('../dist/modules/database/entities/user.entity');
const {
  Friendship,
} = require('../dist/modules/database/entities/friendship.entity');
const code = (expected) => (e) => e.getResponse?.().code === expected;

test(
  'Cloud has one owner, an independent copy and a serialized 500 MB quota',
  { skip: !process.env.CLOUD_TEST_DATABASE_URL },
  async () => {
    process.env.MESSAGE_ENCRYPTION_KEYS =
      '1:' + randomBytes(32).toString('hex');
    const db = new DataSource(
      typeormOptions(process.env.CLOUD_TEST_DATABASE_URL),
    );
    process.env.NODE_ENV = 'test';
    const dir = await mkdtemp(join(tmpdir(), 'pp-cloud-'));
    process.env.CHAT_FILES_DIR = dir;
    await db.initialize();
    try {
      await db.runMigrations();
      const create = () =>
        db.getRepository(User).save({
          email: randomUUID() + '@example.com',
          displayName: 'Cloud tester',
          passwordHash: randomUUID(),
          role: 'user',
        });
      const owner = await create(),
        other = await create();
      const cs = new ConversationsService(db);
      const ms = new MessagesService(
        db,
        cs,
        { publish() {} },
        { take() {} },
        {
          predict: async () =>
            assert.fail(
              'Private notes must not be submitted for spam classification',
            ),
        },
      );
      const [cloud, same] = await Promise.all([
        cs.cloud(owner.id),
        cs.cloud(owner.id),
      ]);
      const id = cloud.id;
      const calls = new CallsService(db, { publish() {} }, {});
      await assert.rejects(
        calls.create(owner.id, id, {
          type: 'audio',
          clientRequestId: randomUUID(),
        }),
        code('CLOUD_CALL_FORBIDDEN'),
      );
      assert.deepEqual(cloud, same);
      assert.notEqual((await cs.cloud(other.id)).id, id);
      assert.equal(cloud.limitBytes, 500 * 1048576);
      assert.equal(cloud.usedBytes, 0);
      assert.equal((await cs.get(owner.id, id)).conversation.type, 'self');
      await assert.rejects(
        cs.get(other.id, id),
        code('CONVERSATION_NOT_FOUND'),
      );
      await assert.rejects(
        cs.addMember(owner.id, id, other.id),
        code('DIRECT_CONVERSATION_IMMUTABLE'),
      );
      await assert.rejects(
        cs.clearHistory(owner.id, id),
        code('CLOUD_CLEAR_FORBIDDEN'),
      );
      await assert.rejects(
        ms.history(other.id, id, { limit: 10 }),
        code('CONVERSATION_NOT_FOUND'),
      );
      await assert.rejects(
        ms.authorizeUpload(other.id, id),
        code('CONVERSATION_NOT_FOUND'),
      );
      await db.getRepository(Friendship).save({
        pairLowId: [owner.id, other.id].sort()[0],
        pairHighId: [owner.id, other.id].sort()[1],
        requesterId: owner.id,
        recipientId: other.id,
        status: 'accepted',
      });
      const { conversation: group } = await cs.create(owner.id, {
        type: 'group',
        memberIds: [other.id],
        title: 'Testing',
        clientRequestId: randomUUID(),
      });
      const first = await cs.list(owner.id, { limit: 1 });
      assert.equal(first.items[0].id, id);
      assert.equal(first.nextCursor, id);
      const second = await cs.list(owner.id, {
        limit: 1,
        cursor: first.nextCursor,
      });
      assert.equal(second.items[0].id, group.id);
      assert.equal(second.nextCursor, null);
      const sendFile = (dest, size) =>
        ms.send(
          owner.id,
          dest,
          { type: 'text', clientMessageId: randomUUID() },
          {
            id: randomUUID(),
            objectKey: randomUUID(),
            fileName: 'Bài tập.pdf',
            mimeType: 'application/pdf',
            sha256: '0'.repeat(64),
            type: 'file',
            size,
          },
        );
      const files = new ChatFilesService();
      const controller = new MessagesController(ms, files);
      const payload = randomBytes(1048576);
      const stream = Readable.from([payload]);
      stream.headers = { 'content-type': 'application/octet-stream' };
      const original = await controller.upload(
        owner,
        group.id,
        {
          type: 'file',
          fileName: 'Bài tập.pdf',
          clientMessageId: randomUUID(),
        },
        stream,
      );
      const src = await ms.attachment(owner.id, group.id, original.message.id);
      const forwardInput = {
        conversationId: id,
        clientMessageId: randomUUID(),
      };
      const saved = await controller.forward(
        owner,
        group.id,
        original.message.id,
        forwardInput,
      );
      const retry = await controller.forward(
        owner,
        group.id,
        original.message.id,
        forwardInput,
      );
      assert.equal(retry.message.id, saved.message.id);
      await ms.remove(owner.id, group.id, original.message.id);
      await files.remove(src.objectKey);
      const dest = await ms.attachment(owner.id, id, saved.message.id);
      assert.notEqual(dest.objectKey, src.objectKey);
      assert.ok((await files.readBuffer(dest.objectKey)).equals(payload));
      assert.equal(dest.fileName, 'Bài tập.pdf');
      await assert.rejects(
        ms.attachment(other.id, id, saved.message.id),
        code('CONVERSATION_NOT_FOUND'),
      );
      assert.equal((await cs.cloud(owner.id)).usedBytes, 1048576);
      // Simulate large attachments via their measured byte counts. No large buffers.
      for (let i = 0; i < 4; i++) await sendFile(id, 100 * 1048576);
      await sendFile(id, 99 * 1048576 - 1);
      const writes = await Promise.allSettled([
        sendFile(id, 1),
        sendFile(id, 1),
      ]);
      assert.equal(writes.filter((w) => w.status === 'fulfilled').length, 1);
      assert.ok(
        code('CLOUD_QUOTA_EXCEEDED')(
          writes.find((w) => w.status === 'rejected').reason,
        ),
      );
      assert.equal((await cs.cloud(owner.id)).usedBytes, 500 * 1048576);
      await sendFile(group.id, 20 * 1048576);
      await ms.send(owner.id, id, {
        clientMessageId: randomUUID(),
        type: 'text',
        body: 'https://example.com',
      });
      const history = await ms.history(owner.id, id, {
        mediaType: 'text',
        limit: 10,
      });
      assert.equal(history.items[0].body, 'https://example.com');
      await ms.remove(owner.id, id, saved.message.id);
      assert.equal((await cs.cloud(owner.id)).usedBytes, 499 * 1048576);
      await sendFile(id, 1048576);
      const list = await cs.list(owner.id, { limit: 10 });
      assert.equal(list.items[0].unreadCount, 0);
      assert.equal(list.items[0].title, 'PingPong Cloud');
      assert.equal(list.items.filter((c) => c.type === 'self').length, 1);
    } finally {
      await db.destroy();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
