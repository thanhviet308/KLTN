const { test } = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const {
  BUSINESS_PLANS,
  FREE_MAX_FILE_MB,
  FREE_QUICK_REPLY_LIMIT,
  LITE_COMMUNITY_LIMIT,
  LITE_QUICK_REPLY_LIMIT,
  PRO_COMMUNITY_LIMIT,
  PRO_QUICK_REPLY_LIMIT,
  activeBusinessTier,
  communityLimitForTier,
  maxFileBytesForTier,
  maxFileMbForTier,
  planTier,
  quickReplyLimitForTier,
} = require('../dist/modules/business/business-access');
const { userView, publicUserView } = require('../dist/modules/users/user-view');
const {
  ConversationsService,
} = require('../dist/modules/conversations/conversations.service');
const { AccountsService } = require('../dist/modules/admin/accounts.service');
const {
  Conversation,
} = require('../dist/modules/database/entities/conversation.entity');
const {
  ConversationMember,
} = require('../dist/modules/database/entities/conversation-member.entity');
const {
  ConversationMemberPeriod,
} = require('../dist/modules/database/entities/conversation-member-period.entity');
const { User } = require('../dist/modules/database/entities/user.entity');

test('BUSINESS_PLANS define Lite and Pro tiers within varchar(12) plan_id column', () => {
  assert.equal(BUSINESS_PLANS.length, 4);
  for (const plan of BUSINESS_PLANS) {
    assert.ok(plan.id.length <= 12, `${plan.id} exceeds varchar(12)`);
    assert.equal(planTier(plan.id), plan.tier);
  }
  assert.equal(planTier('monthly'), 'lite');
  assert.equal(planTier('yearly'), 'lite');

  assert.equal(communityLimitForTier(null), 0);
  assert.equal(communityLimitForTier('lite'), LITE_COMMUNITY_LIMIT);
  assert.equal(communityLimitForTier('pro'), PRO_COMMUNITY_LIMIT);
  assert.equal(LITE_COMMUNITY_LIMIT, 1);
  assert.equal(PRO_COMMUNITY_LIMIT, 5);

  assert.equal(quickReplyLimitForTier(null), FREE_QUICK_REPLY_LIMIT);
  assert.equal(quickReplyLimitForTier('lite'), LITE_QUICK_REPLY_LIMIT);
  assert.equal(quickReplyLimitForTier('pro'), PRO_QUICK_REPLY_LIMIT);
  assert.equal(FREE_QUICK_REPLY_LIMIT, 3);
  assert.equal(LITE_QUICK_REPLY_LIMIT, 15);
  assert.equal(PRO_QUICK_REPLY_LIMIT, 50);
});

test('direct and group uploads use the shared 10 MB limit without a Business lookup', async () => {
  const {
    MessagesService,
  } = require('../dist/modules/messages/messages.service');
  const shared = await import('@chat/contracts/business-rules');
  assert.equal(maxFileMbForTier(), 10);
  assert.equal(maxFileBytesForTier(), 10 * 1024 * 1024);
  assert.equal(shared.maxFileMbForTier(), maxFileMbForTier());
  assert.equal(shared.maxFileBytesForTier(), maxFileBytesForTier());

  for (const type of ['direct', 'group']) {
    const messages = new MessagesService(
      { transaction: (work) => work({}) },
      { requireAccess: async () => ({ conversation: { type } }) },
      {},
      { take() {} },
    );
    const limit = await messages.authorizeUpload('user', 'conversation');
    assert.equal(limit.maxFileBytes, maxFileBytesForTier());
  }
});

test('userView and publicUserView grant isBusiness badge only to Pro tier', () => {
  const sample = {
    id: 'u1',
    email: 'a@example.com',
    displayName: 'Alice',
    avatarKey: null,
    role: 'user',
    status: 'active',
    createdAt: new Date('2026-01-01T00:00:00Z'),
  };
  const freeUser = userView(sample, null);
  assert.equal(freeUser.isBusiness, undefined);
  assert.equal(freeUser.businessTier, undefined);

  const liteUser = userView(sample, 'lite');
  assert.equal(liteUser.isBusiness, undefined);
  assert.equal(liteUser.businessTier, 'lite');

  const proUser = userView(sample, 'pro');
  assert.equal(proUser.isBusiness, true);
  assert.equal(proUser.businessTier, 'pro');

  assert.equal(publicUserView(sample, 'lite').isBusiness, undefined);
  assert.equal(publicUserView(sample, 'lite').businessTier, 'lite');
  assert.equal(publicUserView(sample, 'pro').isBusiness, true);
});

test('activeBusinessTier resolves rank from database query', async () => {
  assert.equal(
    await activeBusinessTier({ query: async () => [{ rank: null }] }, 'u1'),
    null,
  );
  assert.equal(
    await activeBusinessTier({ query: async () => [{ rank: 1 }] }, 'u1'),
    'lite',
  );
  assert.equal(
    await activeBusinessTier({ query: async () => [{ rank: 2 }] }, 'u1'),
    'pro',
  );
});

function createConversationFixture({ tierRank, ownedCommunities = 0 }) {
  const conversation = {
    id: 'chat-1',
    type: 'group',
    title: 'Big Group',
    background: 'default',
    businessSponsor: null,
    nicknames: null,
  };
  const manager = {
    query: async (sql) => {
      if (sql.includes('FROM business_orders')) return [{ rank: tierRank }];
      return [];
    },
    getRepository(entity) {
      if (entity === Conversation) {
        return {
          findOne: async () => conversation,
          save: async (value) => value,
          countBy: async () => ownedCommunities,
          update: async (_id, patch) => {
            Object.assign(conversation, patch);
          },
        };
      }
      if (entity === ConversationMemberPeriod) {
        return {
          findOneBy: async () => ({ userId: 'actor' }),
          countBy: async () => 100,
        };
      }
      if (entity === ConversationMember) {
        return {
          findOneBy: async () => ({
            userId: 'actor',
            role: 'owner',
            lastReadSequence: null,
          }),
        };
      }
      if (entity === User) {
        return {
          createQueryBuilder() {
            return {
              where() {
                return this;
              },
              andWhere() {
                return this;
              },
              getCount: async () => 0,
            };
          },
        };
      }
      throw new Error('Unexpected repository');
    },
  };
  return {
    service: new ConversationsService({ transaction: (work) => work(manager) }),
    conversation,
  };
}

test('exclusive chat backgrounds require Business Pro (rejected for Free and Lite)', async () => {
  for (const tierRank of [null, 1]) {
    const { service } = createConversationFixture({ tierRank });
    await assert.rejects(
      service.background('actor', 'chat-1', 'amber'),
      (error) =>
        error.getStatus() === 403 &&
        error.getResponse().code === 'BUSINESS_PRO_REQUIRED',
    );
  }
  const { service } = createConversationFixture({ tierRank: 2 });
  const updated = await service.background('actor', 'chat-1', 'amber');
  assert.equal(updated.conversation.background, 'amber');
});

test('upgradeCommunity enforces Lite (1) and Pro (5) community quotas', async () => {
  const liteAtLimit = createConversationFixture({
    tierRank: 1,
    ownedCommunities: 1,
  });
  await assert.rejects(
    liteAtLimit.service.upgradeCommunity('actor', 'chat-1'),
    (error) =>
      error.getStatus() === 409 &&
      error.getResponse().code === 'COMMUNITY_QUOTA',
  );

  const proUnderLimit = createConversationFixture({
    tierRank: 2,
    ownedCommunities: 4,
  });
  const upgraded = await proUnderLimit.service.upgradeCommunity(
    'actor',
    'chat-1',
  );
  assert.equal(upgraded.conversation.memberLimit, 1000);

  const proAtLimit = createConversationFixture({
    tierRank: 2,
    ownedCommunities: 5,
  });
  await assert.rejects(
    proAtLimit.service.upgradeCommunity('actor', 'chat-1'),
    (error) =>
      error.getStatus() === 409 &&
      error.getResponse().code === 'COMMUNITY_QUOTA',
  );
});

test('AccountsService.businessOrders returns 4-plan breakdown and filtered summary', async () => {
  const calls = [];
  const db = {
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('GROUP BY')) {
        return [
          {
            planId: 'pro_yearly',
            revenue: 1180000,
            paidOrders: 2,
            pendingOrders: 1,
            activeSubscribers: 2,
          },
          {
            planId: 'lite_monthly',
            revenue: 29000,
            paidOrders: 1,
            pendingOrders: 0,
            activeSubscribers: 1,
          },
        ];
      }
      if (sql.includes('INNER JOIN users') && sql.includes('SELECT TOP')) {
        return [
          {
            code: 'PPG1111222233334444',
            userId: 'u1',
            displayName: 'Alice',
            email: 'alice@example.com',
            planId: 'pro_yearly',
            amount: 590000,
            days: 365,
            createdAt: new Date('2026-12-01T00:00:00Z'),
            transactionId: '9001',
            activeUntil: new Date('2027-12-01T00:00:00Z'),
          },
        ];
      }
      if (sql.includes('INNER JOIN users')) {
        return [
          {
            totalRevenue: 1180000,
            paidOrders: 2,
            pendingOrders: 1,
            activeSubscribers: 2,
          },
        ];
      }
      return [
        {
          totalRevenue: 1209000,
          paidOrders: 3,
          pendingOrders: 1,
          activeSubscribers: 3,
          activeProSubscribers: 2,
          monthlyRevenue: 29000,
          yearlyRevenue: 1180000,
          monthlyPaid: 1,
          yearlyPaid: 2,
          liteRevenue: 29000,
          proRevenue: 1180000,
          litePaid: 1,
          proPaid: 2,
        },
      ];
    },
  };
  const accounts = new AccountsService(db, { accessChanged() {} });
  const result = await accounts.businessOrders(
    { id: 'admin-1', role: 'admin', status: 'active' },
    { plan: 'pro_yearly', limit: 50 },
  );

  assert.equal(result.summary.totalRevenue, 1209000);
  assert.equal(result.filteredSummary.totalRevenue, 1180000);
  assert.equal(result.filteredSummary.paidOrders, 2);
  assert.equal(result.byPlan.length, 4);
  assert.deepEqual(
    result.byPlan.map((row) => row.planId),
    ['pro_yearly', 'pro_monthly', 'lite_yearly', 'lite_monthly'],
  );
  assert.equal(result.byPlan[0].revenue, 1180000);
  assert.equal(result.byPlan[1].revenue, 0);
  assert.equal(result.byPlan[3].revenue, 29000);
  assert.equal(result.items.length, 1);
  const filteredQuery = calls.find(
    (c) => c.sql.includes('INNER JOIN users') && !c.sql.includes('SELECT TOP'),
  );
  assert.deepEqual(filteredQuery.params, ['pro_yearly']);
});

test('Smart Auto-Reply evaluates working hours, overnight schedules, and Business eligibility', async () => {
  const {
    formatTimeMinutes,
    isOutsideWorkingHours,
    parseTimeMinutes,
    saveAutoReplyConfig,
    shouldTriggerAutoReply,
  } = require('../dist/modules/business/business-auto-reply');

  assert.equal(parseTimeMinutes('08:00'), 480);
  assert.equal(parseTimeMinutes('17:30'), 1050);
  assert.equal(parseTimeMinutes('25:00'), null);
  assert.equal(formatTimeMinutes(480), '08:00');
  assert.equal(formatTimeMinutes(1050), '17:30');

  // 08:00 - 17:30 in UTC+7 (+420 mins):
  // 03:00 UTC = 10:00 local (inside hours -> false)
  assert.equal(
    isOutsideWorkingHours(480, 1050, 420, new Date('2026-12-04T03:00:00Z')),
    false,
  );
  // 12:00 UTC = 19:00 local (outside hours -> true)
  assert.equal(
    isOutsideWorkingHours(480, 1050, 420, new Date('2026-12-04T12:00:00Z')),
    true,
  );
  // Overnight shift 22:00 (1320) - 06:00 (360): 12:00 local (05:00 UTC) is outside hours
  assert.equal(
    isOutsideWorkingHours(1320, 360, 420, new Date('2026-12-04T05:00:00Z')),
    true,
  );
  assert.equal(
    shouldTriggerAutoReply(
      {
        enabled: true,
        mode: 'always',
        startMinute: 480,
        endMinute: 1050,
        timezoneOffset: 420,
      },
      new Date('2026-12-04T03:00:00Z'),
    ),
    true,
  );

  // Free and Business Lite users cannot enable auto-reply (Pro exclusive)
  const freeDb = { query: async () => [{ rank: null }] };
  await assert.rejects(
    saveAutoReplyConfig(freeDb, 'u-free', {
      enabled: true,
      mode: 'outside_hours',
      startTime: '08:00',
      endTime: '17:30',
      cooldownHours: 6,
      body: 'Ngoài giờ làm việc.',
    }),
    (err) =>
      err.getStatus() === 403 &&
      err.getResponse().code === 'BUSINESS_PRO_REQUIRED',
  );

  const liteOnlyDb = { query: async () => [{ rank: 1 }] };
  await assert.rejects(
    saveAutoReplyConfig(liteOnlyDb, 'u-lite', {
      enabled: true,
      mode: 'outside_hours',
      startTime: '08:00',
      endTime: '17:30',
      cooldownHours: 6,
      body: 'Ngoài giờ làm việc.',
    }),
    (err) =>
      err.getStatus() === 403 &&
      err.getResponse().code === 'BUSINESS_PRO_REQUIRED',
  );

  // Business Pro user can save and enable auto-reply
  const writes = [];
  const proDb = {
    query: async (sql, params) => {
      if (sql.includes('FROM business_orders')) return [{ rank: 2 }];
      writes.push({ sql, params });
      return [];
    },
  };
  const saved = await saveAutoReplyConfig(proDb, 'u-pro', {
    enabled: true,
    mode: 'always',
    startTime: '08:00',
    endTime: '17:30',
    timezoneOffset: 420,
    cooldownHours: 12,
    body: 'Mình đang bận, lát nữa mình nhắn lại nhé!',
  });
  assert.equal(saved.enabled, true);
  assert.equal(saved.mode, 'always');
  assert.equal(saved.cooldownHours, 12);
  assert.equal(saved.eligible, true);
  assert.equal(writes.length, 1);
});

test('ConversationsService.dissolve enforces group owner, soft-deletes, releases community slot, and publishes realtime event', async () => {
  function buildDissolveFixture({
    type = 'group',
    role = 'owner',
    businessSponsor = 'actor',
  }) {
    const conversation = {
      id: 'group-1',
      type,
      title: 'Test Group',
      background: 'default',
      businessSponsor,
      lastMessageSequence: '42',
      nicknames: null,
    };
    const updates = [];
    const published = [];
    const manager = {
      createQueryBuilder() {
        const entry = { entity: null, values: null, where: null };
        return {
          update(entity) {
            entry.entity = entity;
            return this;
          },
          set(values) {
            entry.values = values;
            return this;
          },
          where(condition) {
            entry.where = condition;
            return this;
          },
          execute: async () => {
            updates.push(entry);
            return { affected: 1 };
          },
        };
      },
      getRepository(entity) {
        if (entity === Conversation) {
          return { findOne: async () => conversation };
        }
        if (entity === ConversationMemberPeriod) {
          return {
            findOneBy: async () => ({ id: 'p1', userId: 'actor' }),
            find: async () => [
              { id: 'p1', userId: 'actor' },
              { id: 'p2', userId: 'member-2' },
            ],
          };
        }
        if (entity === ConversationMember) {
          return {
            findOneBy: async () => ({
              userId: 'actor',
              role,
              lastReadSequence: null,
            }),
          };
        }
        if (entity === User) {
          return {
            createQueryBuilder() {
              return {
                where() {
                  return this;
                },
                andWhere() {
                  return this;
                },
                getCount: async () => 0,
              };
            },
          };
        }
        throw new Error('Unexpected repository');
      },
    };
    const service = new ConversationsService(
      { transaction: (work) => work(manager) },
      { publish: (event) => published.push(event) },
    );
    return { service, updates, published };
  }

  // Direct conversations cannot be dissolved
  const direct = buildDissolveFixture({ type: 'direct', role: 'owner' });
  await assert.rejects(
    direct.service.dissolve('actor', 'group-1'),
    (error) =>
      error.getStatus() === 409 &&
      error.getResponse().code === 'DIRECT_CONVERSATION_IMMUTABLE',
  );

  // Admins and regular members cannot dissolve a group
  for (const role of ['admin', 'member']) {
    const nonOwner = buildDissolveFixture({ role });
    await assert.rejects(
      nonOwner.service.dissolve('actor', 'group-1'),
      (error) =>
        error.getStatus() === 403 &&
        error.getResponse().code === 'CONVERSATION_FORBIDDEN',
    );
  }

  // Group owner dissolves a sponsored community
  const owner = buildDissolveFixture({
    role: 'owner',
    businessSponsor: 'actor',
  });
  const result = await owner.service.dissolve('actor', 'group-1');
  assert.deepEqual(result, {
    dissolved: true,
    conversationId: 'group-1',
    releasedCommunitySlot: true,
  });
  assert.equal(owner.updates.length, 2);
  assert.equal(owner.updates[0].entity, ConversationMemberPeriod);
  assert.equal(owner.updates[0].values.leftAfterSequence, '42');
  assert.equal(owner.updates[1].entity, Conversation);
  assert.equal(owner.updates[1].values.inviteKey, null);
  assert.equal(typeof owner.updates[1].values.deletedAt, 'function');
  assert.equal(owner.published.length, 1);
  assert.deepEqual(owner.published[0], {
    name: 'conversation:dissolved',
    conversationId: 'group-1',
    targetUserIds: ['actor', 'member-2'],
    payload: { conversationId: 'group-1' },
  });
});

test('BusinessController.order enforces 15m TTL cleanup, single pending order per user, and 5/min rate limit', async () => {
  const {
    BusinessController,
  } = require('../dist/modules/business/business.controller');
  const pendingRows = [];
  let cleanupRuns = 0;

  const manager = {
    query: async (sql, params) => {
      if (sql.includes('FROM users WITH')) return [{ id: params[0] }];
      if (
        sql.includes('DELETE FROM business_orders') &&
        sql.includes('DATEADD(minute')
      ) {
        cleanupRuns += 1;
        return [];
      }
      if (sql.includes('SELECT TOP 1 code')) {
        return pendingRows.filter((row) => row.userId === params[0]);
      }
      if (sql.includes('DELETE FROM business_orders WHERE user_id=@0')) {
        for (let i = pendingRows.length - 1; i >= 0; i -= 1) {
          if (pendingRows[i].userId === params[0]) pendingRows.splice(i, 1);
        }
        return [];
      }
      if (sql.includes('INSERT INTO business_orders')) {
        pendingRows.push({
          code: params[0],
          userId: params[1],
          planId: params[2],
          amount: params[3],
          days: params[4],
          createdAt: new Date(),
        });
        return [];
      }
      return [];
    },
  };

  const controller = new BusinessController(
    { transaction: (work) => work(manager) },
    {
      get(key) {
        if (key === 'SEPAY_BANK') return 'VPBank';
        if (key === 'SEPAY_ACCOUNT') return '0337908394';
        if (key === 'SEPAY_WEBHOOK_KEY') return 'secret';
        return undefined;
      },
    },
  );

  const actor = { id: 'user-spam-1' };

  // 1st order creates 1 pending row
  const first = await controller.order(actor, 'lite_monthly');
  assert.equal(pendingRows.length, 1);
  assert.ok(first.expiresAt);
  assert.ok(cleanupRuns >= 1);

  // Clicking the exact same plan 10 times reuses code & never hits rate limit
  for (let i = 0; i < 10; i += 1) {
    const same = await controller.order(actor, 'lite_monthly');
    assert.equal(same.code, first.code);
    assert.equal(pendingRows.length, 1);
  }

  // Switching plans replaces the old pending row (always <= 1 pending row!)
  const plans = ['pro_monthly', 'lite_yearly', 'pro_yearly', 'lite_monthly'];
  for (const plan of plans) {
    const switched = await controller.order(actor, plan);
    assert.equal(switched.planId, plan);
    assert.equal(pendingRows.length, 1);
  }

  // 6th distinct QR creation within 1 minute triggers 429 ORDER_RATE_LIMITED
  await assert.rejects(
    controller.order(actor, 'pro_yearly'),
    (error) =>
      error.getStatus() === 429 &&
      error.getResponse().code === 'ORDER_RATE_LIMITED',
  );
  assert.equal(pendingRows.length, 1);
});

test('BusinessController blocks Lite purchase while Pro is active and defers active Lite balance on Pro upgrade', async () => {
  const {
    BusinessController,
  } = require('../dist/modules/business/business.controller');
  const { createHash } = require('node:crypto');
  let deferredDays = 0;
  let proActive = true;

  const manager = {
    query: async (sql, params) => {
      if (sql.includes('SELECT MAX(active_until) AS proUntil')) {
        return proActive
          ? [{ proUntil: new Date('2027-06-01T00:00:00Z') }]
          : [];
      }
      if (sql.includes('SELECT user_id, plan_id, days FROM business_orders')) {
        return [{ user_id: 'u-upgrade', plan_id: 'pro_monthly', days: 30 }];
      }
      if (sql.includes('OUTPUT INSERTED.days AS days')) {
        return [{ days: 30 }];
      }
      if (sql.includes('SET active_until = DATEADD(day, @1, active_until)')) {
        deferredDays = params[1];
        return [];
      }
      return [];
    },
  };
  const controller = new BusinessController(
    { transaction: (work) => work(manager) },
    {
      get(key) {
        if (key === 'SEPAY_BANK') return 'VPBank';
        if (key === 'SEPAY_ACCOUNT') return '0337908394';
        if (key === 'SEPAY_WEBHOOK_KEY') return 'secret';
        return undefined;
      },
    },
  );

  await assert.rejects(
    controller.order({ id: 'u-pro-active' }, 'lite_monthly'),
    (error) =>
      error.getStatus() === 409 &&
      error.getResponse().code === 'HIGHER_TIER_ACTIVE',
  );

  proActive = false;
  void createHash;
  await controller.receive('Apikey secret', {
    transferType: 'in',
    accountNumber: '0337908394',
    id: '998877',
    code: 'PPG1234567890ABCDEF',
    transferAmount: 59000,
  });
  assert.equal(deferredDays, 30);
});

test('BusinessController.receive emits realtime businessChanged, supports VA subAccount, and ChatGateway delivers case-insensitively', async () => {
  const {
    BusinessController,
  } = require('../dist/modules/business/business.controller');
  const {
    RealtimeEvents,
  } = require('../dist/modules/realtime/realtime-events.module');
  const { ChatGateway } = require('../dist/modules/realtime/chat.gateway');

  const events = new RealtimeEvents();
  const emittedSocketPayloads = [];
  const emittedAdminPayloads = [];
  const gateway = new ChatGateway({}, {}, {}, events, { get: () => '' });
  const fakeSocket = {
    connected: true,
    emit(event, payload) {
      emittedSocketPayloads.push({ event, payload });
    },
  };
  const fakeAdminSocket = {
    connected: true,
    emit(event, payload) {
      emittedAdminPayloads.push({ event, payload });
    },
  };
  gateway.afterInit({
    use() {},
    emit() {},
    sockets: new Map([
      ['sock-1', fakeSocket],
      ['sock-admin', fakeAdminSocket],
    ]),
  });
  gateway.connections.set('sock-1', {
    token: 'tok',
    userId: 'aaaa1111-2222-3333-4444-555566667777',
    role: 'user',
    displayName: 'Viet',
    expiresAt: Date.now() + 60_000,
    window: Date.now(),
    requests: 0,
    pending: 0,
    signalWindow: Date.now(),
    signalRequests: 0,
    signalPending: 0,
    rooms: new Set(),
  });
  gateway.connections.set('sock-admin', {
    token: 'tok-admin',
    userId: 'bbbb1111-2222-3333-4444-555566667777',
    role: 'admin',
    displayName: 'Admin',
    expiresAt: Date.now() + 60_000,
    window: Date.now(),
    requests: 0,
    pending: 0,
    signalWindow: Date.now(),
    signalRequests: 0,
    signalPending: 0,
    rooms: new Set(),
  });

  let alreadyPaid = false;
  const manager = {
    query: async (sql) => {
      if (sql.includes('SELECT user_id, plan_id, days FROM business_orders')) {
        // SQL Server often returns UNIQUEIDENTIFIER in uppercase
        return [
          {
            user_id: 'AAAA1111-2222-3333-4444-555566667777',
            plan_id: 'pro_monthly',
            days: 30,
          },
        ];
      }
      if (sql.includes('OUTPUT INSERTED.days AS days')) {
        if (alreadyPaid) return [];
        alreadyPaid = true;
        return [{ days: 30 }];
      }
      return [];
    },
  };

  const controller = new BusinessController(
    {
      transaction: (work) => work(manager),
      query: async () => [{ rank: 2 }],
    },
    {
      get(key) {
        if (key === 'SEPAY_BANK') return 'VPBank';
        if (key === 'SEPAY_ACCOUNT') return '96247VPB001';
        if (key === 'SEPAY_WEBHOOK_KEY') return 'secret';
        return undefined;
      },
    },
    undefined,
    events,
  );

  // Webhook using SePay VA (subAccount matches SEPAY_ACCOUNT while accountNumber is main bank account)
  await controller.receive('apikey secret', {
    transferType: 'in',
    accountNumber: '0337908394',
    subAccount: '96247VPB001',
    id: '11223344',
    content: 'Chuyen khoan PPGABCDEF0123456789 thanh cong',
    transferAmount: '59000',
  });

  assert.equal(emittedSocketPayloads.length, 1);
  assert.equal(emittedSocketPayloads[0].event, 'account:business-updated');
  assert.deepEqual(emittedSocketPayloads[0].payload, {
    userId: 'AAAA1111-2222-3333-4444-555566667777',
    tier: 'pro',
    isBusiness: true,
    orderCode: 'PPGABCDEF0123456789',
    planId: 'pro_monthly',
  });
  // Admin socket receives admin:updated, while regular user socket never receives admin:updated
  assert.equal(emittedAdminPayloads.length, 1);
  assert.equal(emittedAdminPayloads[0].event, 'admin:updated');
  assert.deepEqual(emittedAdminPayloads[0].payload, {
    scope: 'business',
    action: 'order_paid',
    orderCode: 'PPGABCDEF0123456789',
    planId: 'pro_monthly',
  });

  // Duplicate webhook replay must not emit a duplicate realtime event
  await controller.receive('Apikey secret', {
    transferType: 'in',
    accountNumber: '0337908394',
    subAccount: '96247VPB001',
    id: '11223344',
    code: 'PPGABCDEF0123456789',
    transferAmount: 59000,
  });
  assert.equal(emittedSocketPayloads.length, 1);
  assert.equal(emittedAdminPayloads.length, 1);

  clearInterval(gateway.sweep);
  events.close();
});

test('BusinessModule exports BusinessService and keeps plan specs aligned with @chat/contracts', async () => {
  const {
    BusinessModule,
  } = require('../dist/modules/business/business.module');
  const {
    BusinessService,
  } = require('../dist/modules/business/business.service');
  const shared = await import('@chat/contracts/business-rules');

  assert.equal(typeof BusinessModule, 'function');
  assert.equal(typeof BusinessService, 'function');
  assert.deepEqual(BUSINESS_PLANS, shared.BUSINESS_PLANS);
  assert.equal(FREE_MAX_FILE_MB, shared.FREE_MAX_FILE_MB);
  assert.equal(FREE_QUICK_REPLY_LIMIT, shared.FREE_QUICK_REPLY_LIMIT);
  assert.equal(LITE_QUICK_REPLY_LIMIT, shared.LITE_QUICK_REPLY_LIMIT);
  assert.equal(PRO_QUICK_REPLY_LIMIT, shared.PRO_QUICK_REPLY_LIMIT);
});
