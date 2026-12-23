// Run only against a disposable database: WORKSPACE_TEST_DATABASE_URL=... node --test ...
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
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
  WorkspaceService,
} = require('../dist/modules/workspace/workspace.service');
const { AccountsService } = require('../dist/modules/admin/accounts.service');
const { User } = require('../dist/modules/database/entities/user.entity');
const {
  Friendship,
} = require('../dist/modules/database/entities/friendship.entity');
const { Session } = require('../dist/modules/database/entities/session.entity');
const {
  RefreshTokenCleanup,
} = require('../dist/modules/auth/refresh-token-cleanup');
const {
  CompactSearch1796947200000,
} = require('../dist/modules/database/migrations-sqlserver/1796947200000-compact-search');
const code = (expected) => (error) => error.getResponse().code === expected;

test(
  'workspace features enforce real SQL Server constraints, privacy and membership',
  { skip: !process.env.WORKSPACE_TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = 'test';
    process.env.MESSAGE_ENCRYPTION_KEYS = `1:${'18'.repeat(32)}`;
    const db = new DataSource(
      typeormOptions(process.env.WORKSPACE_TEST_DATABASE_URL),
    );
    await db.initialize();
    try {
      await db.runMigrations();
      const users = [];
      for (let i = 0; i < 5; i++)
        users.push(
          await db.getRepository(User).save({
            email: `${randomUUID()}@example.com`,
            displayName: `Member ${i}`,
            passwordHash: 'test-only',
            role: i === 0 ? 'admin' : 'user',
          }),
        );
      const [admin, owner, peer, outsider, late] = users;
      const {
        BusinessController,
      } = require('../dist/modules/business/business.controller');
      const paymentConfig = {
        SEPAY_WEBHOOK_KEY: 'fixture',
        SEPAY_BANK: 'TEST',
        SEPAY_ACCOUNT: '000123',
      };
      const business = new BusinessController(db, {
        get: (name) => paymentConfig[name],
      });
      const initialYear = await business.order(owner, 'yearly');
      assert.equal(initialYear.amount, 290000);
      const month = await business.order(owner, 'monthly');
      assert.notEqual(initialYear.code, month.code);
      assert.equal(month.code, (await business.order(owner, 'monthly')).code);
      assert.equal(month.amount, 29000);
      const payment = {
        id: Date.now(),
        transferType: 'in',
        accountNumber: '000123',
        code: month.code,
        transferAmount: month.amount,
      };
      await assert.rejects(business.receive('invalid', payment));
      await business.receive('Apikey fixture', {
        ...payment,
        transferAmount: 1,
      });
      assert.equal((await business.status(owner, month.code)).orderPaid, false);
      await Promise.all([
        business.receive('Apikey fixture', payment),
        business.receive('Apikey fixture', payment),
      ]);
      const firstTerm = await business.status(owner, month.code);
      assert.equal(firstTerm.orderPaid, true);
      assert.ok(
        Math.abs(
          new Date(firstTerm.expiresAt).getTime() - Date.now() - 30 * 86400000,
        ) < 60000,
      );
      assert.equal((await business.status(peer, month.code)).orderPaid, false);
      const year = await business.order(owner, 'yearly');
      assert.equal(year.amount, 290000);
      await business.receive('Apikey fixture', {
        ...payment,
        id: payment.id + 1,
        code: year.code,
        transferAmount: year.amount,
      });
      const renewed = await business.status(owner, year.code);
      assert.equal(renewed.orderPaid, true);
      assert.equal(
        new Date(renewed.expiresAt) - new Date(firstTerm.expiresAt),
        365 * 86400000,
      );
      for (const target of [peer, late])
        await db.getRepository(Friendship).save({
          pairLowId: [owner.id, target.id].sort()[0],
          pairHighId: [owner.id, target.id].sort()[1],
          requesterId: owner.id,
          recipientId: target.id,
          status: 'accepted',
        });
      const conversations = new ConversationsService(db);
      const events = { publish() {} };
      const messages = new MessagesService(
        db,
        conversations,
        events,
        { take() {} },
        { predict: async () => null },
      );
      const workspace = new WorkspaceService(
        db,
        conversations,
        messages,
        events,
      );
      const accounts = new AccountsService(db, { accessChanged() {} });
      const group = await conversations.create(owner.id, {
        type: 'group',
        title: 'Workspace test',
        memberIds: [peer.id],
        clientRequestId: randomUUID(),
      });
      const conversationId = group.conversation.id;
      const send = (actor, body, mentions) =>
        messages.send(actor.id, conversationId, {
          type: 'text',
          body,
          mentions,
          clientMessageId: randomUUID(),
        });
      const { message } = await send(owner, 'Xin chào thế giới', [peer.id]);
      assert.deepEqual(message.content.mentions, [peer.id]);
      const notices = await db.query(
        'SELECT * FROM notifications WHERE user_id=@0 AND deduplication_key=@1',
        [peer.id, `mention:${message.id}`],
      );
      assert.equal(notices.length, 1);
      await assert.rejects(
        send(owner, 'Bad mention', [outsider.id]),
        code('MENTION_UNAVAILABLE'),
      );
      assert.equal(await workspace.indexBatch([message.id]), 1);
      assert.equal(await workspace.indexBatch([message.id]), 0);
      assert.equal(
        (await workspace.search(peer.id, { query: 'chao gioi', limit: 20 }))
          .items[0].id,
        message.id,
      );
      assert.equal(
        (await workspace.search(outsider.id, { query: 'chao', limit: 20 }))
          .items.length,
        0,
      );
      const [stored] = await db.query('SELECT body FROM messages WHERE id=@0', [
        message.id,
      ]);
      assert.match(stored.body, /^enc:v1:/);
      const marker = async () => {
        const [indexed] = await db.query(
          'SELECT tokens FROM message_search_index WHERE message_id=@0',
          [message.id],
        );
        return JSON.parse(indexed.tokens);
      };
      assert.deepEqual(await marker(), []);
      const tokens = await db.query(
        'SELECT token_hash FROM message_search_tokens WHERE message_id=@0',
        [message.id],
      );
      assert.ok(tokens.length > 0);
      assert.ok(tokens.every((t) => /^[a-f0-9]{64}$/.test(t.token_hash)));
      const compact = new CompactSearch1796947200000();
      await compact.down(db);
      assert.deepEqual(
        new Set(await marker()),
        new Set(tokens.map((t) => t.token_hash)),
      );
      const extra = randomBytes(32).toString('hex');
      const legacy = await marker();
      const setMarker = (hashes) =>
        db.query(
          'UPDATE message_search_index SET tokens=@1 WHERE message_id=@0',
          [message.id, JSON.stringify(hashes)],
        );
      await setMarker([...legacy, extra]);
      await compact.up(db);
      assert.deepEqual(await marker(), [...legacy, extra]);
      await setMarker(legacy);
      await compact.up(db);
      assert.deepEqual(await marker(), []);
      assert.equal(
        (await workspace.search(peer.id, { query: 'chao gioi', limit: 20 }))
          .items[0].id,
        message.id,
      );
      await assert.rejects(
        workspace.pin(outsider.id, conversationId, message.id, false),
        code('CONVERSATION_NOT_FOUND'),
      );
      await workspace.pin(peer.id, conversationId, message.id, false);
      await assert.rejects(
        workspace.pins(outsider.id, conversationId),
        code('CONVERSATION_NOT_FOUND'),
      );
      const { message: secondPin } = await send(owner, 'Second pin');
      await workspace.pin(owner.id, conversationId, secondPin.id, false);
      const statements = [];
      const logQuery = db.logger.logQuery;
      db.logger.logQuery = (sql) => statements.push(sql);
      try {
        const { items } = await workspace.pins(peer.id, conversationId);
        assert.deepEqual(
          new Set(items.map((item) => item.id)),
          new Set([message.id, secondPin.id]),
        );
        assert.equal(
          items.find((item) => item.id === message.id).body,
          message.body,
        );
        assert.equal(
          statements.filter((sql) => /^\s*SELECT\b/i.test(sql)).length,
          2,
        );
      } finally {
        db.logger.logQuery = logQuery;
      }
      await workspace.pin(owner.id, conversationId, secondPin.id, true);
      await workspace.pin(peer.id, conversationId, message.id, true);
      assert.equal(
        (await workspace.pins(owner.id, conversationId)).items.length,
        0,
      );
      await workspace.pin(owner.id, conversationId, message.id, false);
      await workspace.pin(peer.id, conversationId, message.id, true);
      await workspace.pin(peer.id, conversationId, message.id, false);
      const pollInput = {
        clientRequestId: randomUUID(),
        question: 'Chọn lịch?',
        options: ['Thứ hai', 'Thứ ba'],
        multiple: false,
      };
      const poll = await workspace.createPoll(
        owner.id,
        conversationId,
        pollInput,
      );
      assert.equal(
        (await workspace.createPoll(owner.id, conversationId, pollInput)).id,
        poll.id,
      );
      await assert.rejects(
        workspace.createPoll(owner.id, conversationId, {
          ...pollInput,
          question: 'Khác?',
        }),
        code('POLL_IDEMPOTENCY_CONFLICT'),
      );
      await assert.rejects(
        workspace.vote(outsider.id, conversationId, poll.id, { options: [0] }),
        code('CONVERSATION_NOT_FOUND'),
      );
      await assert.rejects(
        workspace.vote(peer.id, conversationId, poll.id, { options: [0, 1] }),
        code('INVALID_VOTE'),
      );
      await Promise.all([
        workspace.vote(peer.id, conversationId, poll.id, { options: [0] }),
        workspace.vote(peer.id, conversationId, poll.id, { options: [1] }),
      ]);
      let listed = (
        await workspace.polls(owner.id, conversationId, { limit: 20 })
      ).items[0];
      assert.equal(listed.voters, 1);
      assert.equal(
        listed.options.reduce((n, o) => n + o.count, 0),
        1,
      );
      await conversations.addMember(owner.id, conversationId, late.id);
      assert.equal(
        (await workspace.search(late.id, { query: 'chao', limit: 20 })).items
          .length,
        0,
      );
      assert.equal(
        (await workspace.polls(late.id, conversationId, { limit: 20 })).items
          .length,
        0,
      );
      await assert.rejects(
        workspace.closePoll(peer.id, conversationId, poll.id),
        code('POLL_FORBIDDEN'),
      );
      await workspace.closePoll(owner.id, conversationId, poll.id);
      await assert.rejects(
        workspace.vote(peer.id, conversationId, poll.id, { options: [0] }),
        code('POLL_CLOSED'),
      );
      await messages.receipt(peer.id, conversationId, message.id, true);
      assert.equal(
        (
          await messages.receipts(owner.id, conversationId, message.id, {
            limit: 20,
          })
        ).items[0].userId,
        peer.id,
      );
      const destination = await conversations.create(owner.id, {
        type: 'group',
        title: 'Forward target',
        memberIds: [peer.id],
        clientRequestId: randomUUID(),
      });
      const source = {
        conversationId,
        messageId: message.id,
        body: message.body,
        editedAt: null,
      };
      const forwarded = await messages.send(
        peer.id,
        destination.conversation.id,
        { type: 'text', body: message.body, clientMessageId: randomUUID() },
        undefined,
        source,
      );
      assert.equal(forwarded.message.content.forwarded, true);
      await messages.edit(owner.id, conversationId, message.id, {
        body: 'Changed words',
        expectedEditedAt: null,
      });
      assert.equal(
        (
          await workspace.search(peer.id, {
            query: 'chao',
            limit: 20,
            conversationId,
          })
        ).items.length,
        0,
      );
      await assert.rejects(
        messages.send(
          peer.id,
          destination.conversation.id,
          { type: 'text', body: source.body, clientMessageId: randomUUID() },
          undefined,
          source,
        ),
        code('FORWARD_SOURCE_CHANGED'),
      );
      // Other integration suites may share this DB with different test keys.
      // Exercise a multi-message batch larger than nvarchar(4000).
      const { message: punctuation } = await send(owner, '!!!');
      const { message: longText } = await send(
        owner,
        Array.from({ length: 80 }, (_, i) => 'word' + i).join(' '),
      );
      const batch = [
        message.id,
        forwarded.message.id,
        secondPin.id,
        punctuation.id,
        longText.id,
      ];
      assert.equal(await workspace.indexBatch(batch), batch.length);
      assert.equal(await workspace.indexBatch(batch), 0);
      const [longIndex] = await db.query(
        'SELECT COUNT(*) AS total FROM message_search_tokens WHERE message_id=@0',
        [longText.id],
      );
      assert.equal(longIndex.total, 80);
      assert.equal(
        (await workspace.search(peer.id, { query: 'changed', limit: 20 })).items
          .length,
        1,
      );
      const session = await db.getRepository(Session).save({
        userId: peer.id,
        deviceName: 'Test browser',
        expiresAt: new Date(Date.now() + 60000),
      });
      await verifyTokenRetention(db, outsider.id);
      assert.equal(
        (await accounts.sessions(peer.id, session.id)).items[0].current,
        true,
      );
      await assert.rejects(
        accounts.revoke(owner.id, session.id),
        code('SESSION_NOT_FOUND'),
      );
      await accounts.revoke(peer.id, session.id);
      assert.equal(
        (await accounts.sessions(peer.id, session.id)).items.length,
        0,
      );
      await assert.rejects(
        accounts.status(peer, owner.id, 'blocked'),
        code('ADMIN_REQUIRED'),
      );
      await accounts.status(admin, owner.id, 'blocked');
      assert.equal(
        (
          await messages.history(peer.id, conversationId, {
            limit: 20,
            direction: 'backward',
          })
        ).items.length,
        0,
      );
      assert.equal(
        (await workspace.search(peer.id, { query: 'changed', limit: 20 })).items
          .length,
        0,
      );
      await accounts.status(admin, owner.id, 'active');
      const dash = await accounts.dashboard(admin, { days: 7 });
      assert.ok(dash.users.active >= 5);
      assert.equal(dash.series.length, 7);
      const overview = await accounts.userOverview(admin, owner.id);
      assert.ok(overview.friends.length >= 2);
      assert.ok(overview.conversations.length >= 2);
      await accounts.role(admin, outsider.id, 'admin');
      await accounts.role(admin, outsider.id, 'user');
      await accounts.status(admin, outsider.id, 'deleted');
      const logs = await accounts.auditLogs(admin, {
        targetType: 'user',
        targetId: owner.id,
        limit: 20,
      });
      assert.ok(logs.items.some((l) => l.action === 'user.blocked'));
      const exported = await accounts.exportUserLog(admin, owner.id);
      assert.equal(exported.user.id, owner.id);
      const retention = await accounts.applyRetention(admin, {
        days: 3650,
        scope: 'both',
      });
      assert.equal(retention.days, 3650);

      // Verify AiService.transcribeVoice against real SQL Server schema, attachments & encryption
      const { mkdtemp, rm, writeFile } = require('node:fs/promises');
      const { tmpdir } = require('node:os');
      const { join } = require('node:path');
      const { AiService } = require('../dist/modules/ai/ai.service');
      const {
        ChatFilesService,
      } = require('../dist/modules/messages/chat-files.service');
      const {
        encryptMessageBytes,
      } = require('../dist/modules/database/message-encryption');
      const prevChatDir = process.env.CHAT_FILES_DIR;
      const chatDir = await mkdtemp(join(tmpdir(), 'pingpong-ws-voice-'));
      process.env.CHAT_FILES_DIR = chatDir;
      try {
        const chatFiles = new ChatFilesService();
        const mediaId = randomUUID();
        const rawVoice = Buffer.from('OggS-opus-voice-fixture');
        await writeFile(join(chatDir, mediaId), encryptMessageBytes(rawVoice));
        const { message: voiceMsg } = await messages.send(
          owner.id,
          conversationId,
          { clientMessageId: randomUUID(), type: 'text' },
          {
            id: mediaId,
            objectKey: mediaId,
            fileName: 'voice-note.ogg',
            mimeType: 'audio/ogg',
            size: rawVoice.length,
            sha256: 'ab'.repeat(32),
            type: 'voice',
            durationSeconds: 4,
          },
        );
        const ai = new AiService(
          db,
          conversations,
          {
            available: () => true,
            transcribeAudio: async (b64, mime) => {
              assert.equal(b64, rawVoice.toString('base64'));
              assert.equal(mime, 'audio/ogg');
              return { transcript: 'Xin chào từ SQL Server', language: 'vi' };
            },
            generate: async () => ({
              summary: '',
              decisions: [],
              tasks: [],
              replies: ['Đã rõ nhé', 'Cảm ơn bạn'],
              translation: 'Hello from SQL Server',
            }),
          },
          chatFiles,
        );
        const transcribed = await ai.transcribeVoice(
          peer.id,
          conversationId,
          voiceMsg.id,
          { translateTo: 'en', includeReplies: true },
        );
        assert.equal(transcribed.result.transcript, 'Xin chào từ SQL Server');
        assert.equal(transcribed.result.translation, 'Hello from SQL Server');
        assert.deepEqual(transcribed.result.replies, [
          'Đã rõ nhé',
          'Cảm ơn bạn',
        ]);

        // Missing file on disk makes the transcription source unavailable.
        const missingMediaId = randomUUID();
        const { message: missingVoiceMsg } = await messages.send(
          owner.id,
          conversationId,
          { clientMessageId: randomUUID(), type: 'text' },
          {
            id: missingMediaId,
            objectKey: missingMediaId,
            fileName: 'missing.ogg',
            mimeType: 'audio/ogg',
            size: 16,
            sha256: 'cd'.repeat(32),
            type: 'voice',
            durationSeconds: 2,
          },
        );
        await assert.rejects(
          ai.transcribeVoice(peer.id, conversationId, missingVoiceMsg.id),
          code('AI_SOURCE_UNAVAILABLE'),
        );

        // Recalled voice message surfaces AI_SOURCE_UNAVAILABLE
        await messages.remove(owner.id, conversationId, voiceMsg.id);
        await assert.rejects(
          ai.transcribeVoice(peer.id, conversationId, voiceMsg.id),
          code('AI_SOURCE_UNAVAILABLE'),
        );
      } finally {
        if (prevChatDir === undefined) delete process.env.CHAT_FILES_DIR;
        else process.env.CHAT_FILES_DIR = prevChatDir;
        await rm(chatDir, { recursive: true, force: true });
      }

      await messages.remove(owner.id, conversationId, message.id);
      assert.equal(
        (await workspace.pins(peer.id, conversationId)).items.length,
        0,
      );
      assert.equal(
        (await workspace.search(peer.id, { query: 'changed', limit: 20 })).items
          .length,
        0,
      );
    } finally {
      await db.destroy();
    }
  },
);

async function verifyTokenRetention(db, userId) {
  const cleanup = new RefreshTokenCleanup(db);
  const ids = [];
  for (const [expiry, revoked] of [
    [5, null],
    [5, -2],
    [5, -35],
    [-35, null],
  ]) {
    const id = randomUUID();
    ids.push(id);
    await db.query(
      `
      DECLARE @now datetimeoffset = SYSDATETIMEOFFSET();
      INSERT INTO sessions(id, user_id, created_at, expires_at, revoked_at)
      VALUES (@0, @1, DATEADD(day,-50,@now), DATEADD(day,@2,@now), DATEADD(day,CAST(@3 AS int),@now));
      INSERT INTO session_refresh_tokens(session_id, token_hash, created_at, expires_at, consumed_at)
      VALUES (@0, @4, DATEADD(day,-50,@now), DATEADD(day,@2,@now), DATEADD(day,-45,@now)),
             (@0, @5, DATEADD(day,-45,@now), DATEADD(day,@2,@now), NULL)`,
      [
        id,
        userId,
        expiry,
        revoked,
        randomBytes(32).toString('hex'),
        randomBytes(32).toString('hex'),
      ],
    );
  }
  await cleanup.prune();
  await cleanup.prune();
  for (const [i, id] of ids.entries()) {
    const rows = await db.query(
      'SELECT consumed_at FROM session_refresh_tokens WHERE session_id=@0',
      [id],
    );
    assert.equal(rows.length, i < 2 ? 2 : 1);
    assert.ok(rows.some((row) => row.consumed_at === null));
  }
}
