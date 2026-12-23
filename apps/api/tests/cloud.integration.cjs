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
      for (let i = 0; i < 24; i++) await sendFile(id, 20 * 1048576);
      await sendFile(id, 19 * 1048576 - 1);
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
      const {
        BusinessService,
      } = require('../dist/modules/business/business.service');
      const {
        CloudBillingController,
      } = require('../dist/modules/business/cloud-billing.controller');
      const {
        CloudItemsController,
      } = require('../dist/modules/messages/cloud-items.controller');
      const config = {
        SEPAY_WEBHOOK_KEY: 'fixture',
        SEPAY_BANK: 'TEST',
        SEPAY_ACCOUNT: '000123',
      };
      const billing = new BusinessService(db, { get: (k) => config[k] });
      const plans = new CloudBillingController(db, billing);
      const library = new CloudItemsController(db, cs, {
        requestSearchIndex() {},
      });
      await assert.rejects(library.create(owner, 'Work'));
      await assert.rejects(plans.order(owner, 'lite_monthly'));
      await assert.rejects(billing.order(owner, 'plus_monthly'));
      const business = await billing.order(owner, 'lite_monthly');
      const plus = await plans.order(owner, 'plus_monthly');
      assert.equal(plus.amount, 15000);
      assert.equal((await plans.order(owner, 'plus_monthly')).code, plus.code);
      const payment = {
        id: Date.now(),
        transferType: 'in',
        accountNumber: config.SEPAY_ACCOUNT,
        transferAmount: plus.amount,
        content: 'payment ' + plus.code,
      };
      const pay = (data) => billing.receive('Apikey fixture', data);
      await pay({ ...payment, transferAmount: 1 });
      assert.equal((await plans.plans(owner, plus.code)).orderPaid, false);
      await Promise.all([pay(payment), pay(payment)]);
      const active = await plans.plans(owner, plus.code);
      assert.equal(active.orderPaid, true);
      assert.equal(active.tier, 'plus');
      assert.equal((await plans.plans(other, plus.code)).orderPaid, false);
      assert.equal((await cs.cloud(owner.id)).limitBytes, 20 * 1024 ** 3);
      assert.equal(
        (await ms.authorizeUpload(owner.id, id)).maxFileBytes,
        200 * 1048576,
      );
      assert.equal((await billing.status(owner)).tier, null);
      await pay({
        ...payment,
        code: business.code,
        transferAmount: business.amount,
      });
      assert.equal((await billing.status(owner)).tier, null);
      await pay({
        ...payment,
        id: payment.id + 1,
        code: business.code,
        transferAmount: business.amount,
      });
      assert.equal((await billing.status(owner)).tier, 'lite');
      const folder = await library.create(owner, 'Work');
      const uploaded = await sendFile(id, 151 * 1048576);
      await assert.rejects(
        library.move(owner, uploaded.message.id, randomUUID()),
      );
      await assert.rejects(library.move(owner, original.message.id, folder.id));
      await library.move(owner, uploaded.message.id, folder.id);
      assert.equal((await library.list(owner, folder.id)).items.length, 1);
      assert.equal((await library.list(other, folder.id)).items.length, 0);
      await ms.remove(owner.id, id, uploaded.message.id);
      // An older upload deleted today must survive both bulk cleanup modes.
      await db.query(
        'UPDATE attachments SET created_at=DATEADD(day,-3660,SYSDATETIMEOFFSET()) WHERE message_id=@0',
        [uploaded.message.id],
      );
      const {
        AccountsService,
      } = require('../dist/modules/admin/accounts.service');
      const accounts = new AccountsService(db, {});
      for (const scope of ['attachments', 'both']) {
        await accounts.applyRetention(
          { ...owner, role: 'admin' },
          { days: 3650, scope },
        );
      }
      assert.equal((await library.list(owner, 'trash')).items.length, 1);
      await assert.rejects(library.restore(other, uploaded.message.id));
      await library.restore(owner, uploaded.message.id);
      assert.equal((await library.list(owner, folder.id)).items.length, 1);
      await library.remove(owner, folder.id);
      const expired = await sendFile(id, 1);
      await ms.remove(owner.id, id, expired.message.id);
      await db.query(
        'UPDATE cloud_items SET recover_until=DATEADD(second,-1,SYSUTCDATETIME()) WHERE message_id=@0',
        [expired.message.id],
      );
      await assert.rejects(library.restore(owner, expired.message.id));
      assert.equal((await library.list(owner, 'trash')).items.length, 0);
      const renewal = await plans.order(owner, 'plus_monthly');
      const max = await plans.order(owner, 'max_yearly');
      assert.equal(
        (await plans.order(owner, 'plus_monthly')).code,
        renewal.code,
      );
      assert.equal(max.amount, 389000);
      await pay({
        ...payment,
        id: payment.id + 2,
        code: max.code,
        transferAmount: max.amount,
      });
      const upgraded = await plans.plans(owner, max.code);
      assert.equal(upgraded.tier, 'max');
      const {
        CloudAdminController,
      } = require('../dist/modules/business/cloud-admin.controller');
      const { ROLES } = require('../dist/modules/auth/auth.decorators');
      assert.deepEqual(Reflect.getMetadata(ROLES, CloudAdminController), [
        'admin',
      ]);
      const panel = new CloudAdminController(db, { adminChanged() {} });
      const admin = { ...owner, role: 'admin' };
      const overview = await panel.overview();
      assert.ok((await panel.members({})).items.length >= 2);
      assert.ok((await panel.orders({})).items.length >= 2);
      const planConfig = overview.plans.find((p) => p.tier === 'plus');
      const [customer] = (
        await panel.members({ q: owner.email, filter: 'max' })
      ).items;
      assert.equal(customer.source, 'payment');
      assert.equal(
        Number(customer.usedBytes),
        (await cs.cloud(owner.id)).usedBytes,
      );
      assert.equal(
        (await panel.orders({ q: max.code, filter: 'paid' })).items.length,
        1,
      );
      assert.equal((await panel.invoice(max.code)).total, 389000);
      await assert.rejects(panel.invoice(renewal.code));
      const manual = {
        action: 'grant',
        tier: 'plus',
        reason: 'Demo',
        days: 7,
        expectedTier: 'free',
        expectedUntil: null,
      };
      await assert.rejects(
        panel.change(admin, other.id, { ...manual, days: -1 }),
      );
      const concurrent = await Promise.allSettled([
        panel.change(admin, other.id, manual),
        panel.change(admin, other.id, manual),
      ]);
      assert.equal(
        concurrent.filter((r) => r.status === 'fulfilled').length,
        1,
      );
      const gift = await cs.cloud(other.id);
      assert.equal(gift.tier, 'plus');
      assert.equal(
        (await panel.members({ q: other.email })).items[0].source,
        'manual',
      );
      const change = (current, action, tier = current.tier) =>
        panel.change(admin, other.id, {
          ...manual,
          action,
          tier,
          expectedTier: current.tier,
          expectedUntil: current.expiresAt.toISOString(),
        });
      const longer = await change(gift, 'extend');
      assert.equal(longer.expiresAt - gift.expiresAt, 7 * 86400000);
      const giftMax = await change(longer, 'grant', 'max');
      assert.equal(giftMax.tier, 'max');
      assert.equal(giftMax.plusUntil - longer.expiresAt, 7 * 86400000);
      const reverted = await change(giftMax, 'revoke');
      assert.equal(reverted.tier, 'plus');
      assert.ok(Math.abs(reverted.expiresAt - longer.expiresAt) < 60000);
      assert.equal((await panel.overview()).revenue, overview.revenue);
      assert.equal((await plans.invoices(other)).length, 0);
      await assert.rejects(
        panel.edit(admin, 'plus', { ...planConfig, quotaGb: 1000 }),
      );
      const disabled = await panel.edit(admin, 'plus', {
        ...planConfig,
        enabled: false,
      });
      await assert.rejects(panel.edit(admin, 'plus', planConfig));
      await assert.rejects(plans.order(other, 'plus_monthly'));
      assert.equal((await cs.cloud(other.id)).tier, 'plus');
      assert.ok(
        (await plans.plans(other)).plans.every((p) => p.tier !== 'plus'),
      );
      const changedConfig = await panel.edit(admin, 'plus', {
        ...disabled,
        enabled: true,
        quotaGb: 23,
        maxFileMb: 210,
        trashDays: 8,
        monthly: 17000,
      });
      assert.equal((await cs.cloud(other.id)).limitBytes, 23 * 1024 ** 3);
      await assert.rejects(
        plans.order(other, 'plus_monthly', undefined, planConfig.revision),
      );
      const quote = await plans.order(other, 'plus_monthly');
      assert.equal(quote.amount, 17000);
      await panel.edit(admin, 'plus', {
        ...planConfig,
        revision: changedConfig.revision,
      });
      assert.equal((await plans.order(other, 'plus_monthly')).amount, 15000);
      assert.equal((await change(reverted, 'revoke')).tier, 'free');
      assert.equal(
        (await panel.members({ q: other.email, filter: 'ended' })).items.length,
        1,
      );
      assert.equal(
        (
          await db.query(
            "SELECT action FROM audit_logs WHERE target_id=@0 AND action LIKE 'cloud.%'",
            [other.id],
          )
        ).length,
        5,
      );
      assert.equal(upgraded.plusUntil - active.plusUntil, 365 * 86400000);
      await assert.rejects(plans.order(owner, 'plus_yearly'));
      await pay({ ...payment, id: payment.id + 3, code: renewal.code });
      const renewed = await plans.plans(owner, renewal.code);
      assert.equal(renewed.tier, 'max');
      assert.equal(renewed.orderPaid, true);
      assert.equal(renewed.plusUntil - upgraded.plusUntil, 30 * 86400000);
      assert.equal(renewed.expiresAt.getTime(), upgraded.expiresAt.getTime());
      assert.equal((await plans.invoices(owner)).length, 3);
      assert.equal((await billing.invoices(owner)).length, 1);
      await panel.change(admin, owner.id, {
        ...manual,
        action: 'revoke',
        tier: 'max',
        expectedTier: 'max',
        expectedUntil: renewed.expiresAt.toISOString(),
      });
      assert.equal((await cs.cloud(owner.id)).tier, 'plus');
      assert.equal((await panel.invoice(max.code)).total, 389000);
      assert.ok(
        (await plans.revenue()).some((row) => row.planId === 'max_yearly'),
      );
      assert.ok(
        (
          await plans.revenue(
            new Date(Date.now() - 600000).toISOString(),
            new Date(Date.now() + 600000).toISOString(),
          )
        ).length,
      );
      await db.query(
        'UPDATE cloud_orders SET active_until=DATEADD(day,-1,SYSUTCDATETIME()) WHERE user_id=@0',
        [owner.id],
      );
      assert.equal((await cs.cloud(owner.id)).tier, 'free');
      assert.equal(
        (await ms.attachment(owner.id, id, uploaded.message.id)).fileName,
        'Bài tập.pdf',
      );
      await assert.rejects(sendFile(id, 1), code('CLOUD_QUOTA_EXCEEDED'));
      assert.equal((await billing.status(owner)).tier, 'lite');
    } finally {
      await db.destroy();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
