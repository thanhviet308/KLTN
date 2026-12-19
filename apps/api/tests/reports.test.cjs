const { test } = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { plainToInstance } = require('class-transformer');
const { validate } = require('class-validator');
const { ReportsService } = require('../dist/modules/reports/reports.service');
const {
  AdminReportsDto,
  CreateReportDto,
  ReviewReportDto,
} = require('../dist/modules/reports/reports.dto');
const { Report } = require('../dist/modules/database/entities/report.entity');
const { User } = require('../dist/modules/database/entities/user.entity');
const { Message } = require('../dist/modules/database/entities/message.entity');
const {
  Attachment,
} = require('../dist/modules/database/entities/attachment.entity');
const { Call } = require('../dist/modules/database/entities/call.entity');
const {
  CallParticipant,
} = require('../dist/modules/database/entities/call-participant.entity');
const {
  Notification,
} = require('../dist/modules/database/entities/notification.entity');
const admin = { id: 'admin', role: 'admin' };
const code = (expected) => (error) => error.getResponse().code === expected;

test('admin image access is limited to the reported attachment or message', async () => {
  for (const target of [
    { reportedAttachmentId: 'image', reportedMessageId: null },
    { reportedAttachmentId: null, reportedMessageId: 'message' },
  ]) {
    const seen = {};
    const builder = {
      addSelect: () => builder,
      where: (sql, args) => {
        seen.sql = sql;
        seen.id = args.id;
        return builder;
      },
      andWhere: (sql) => {
        seen.filter = sql;
        return builder;
      },
      getOne: async () => ({ id: 'image', objectKey: 'server-owned-key' }),
    };
    const service = new ReportsService(
      {
        getRepository: (entity) =>
          entity === Report
            ? {
                findOneBy: async ({ id }) => {
                  assert.equal(id, 'report');
                  return target;
                },
              }
            : { createQueryBuilder: () => builder },
      },
      {},
    );
    assert.equal(
      (await service.image(admin, 'report')).objectKey,
      'server-owned-key',
    );
    assert.equal(
      seen.id,
      target.reportedAttachmentId ?? target.reportedMessageId,
    );
    assert.match(seen.filter, /image\/webp/);
    assert.match(seen.filter, /status = 'attached'/);
  }
});

test('admin queue includes evidence, pending count and stable pagination', async () => {
  const seen = {};
  const builder = {
    getMany: async () => [
      { id: 'new', snapshot: { body: 'evidence' } },
      { id: 'old' },
    ],
  };
  for (const name of ['addSelect', 'orderBy', 'addOrderBy', 'take', 'where'])
    builder[name] = (...args) => {
      seen[name] = args;
      return builder;
    };
  const service = new ReportsService(
    {
      getRepository: () => ({
        createQueryBuilder: () => builder,
        countBy: async () => 2,
        findOneBy: async ({ id }) => ({ id, createdAt: new Date() }),
      }),
    },
    {},
  );
  const result = await service.queue(admin, { limit: 1, cursor: 'cursor' });
  assert.equal(result.pendingCount, 2);
  assert.equal(result.nextCursor, 'new');
  assert.equal(result.items[0].snapshot.body, 'evidence');
  assert.deepEqual(seen.addSelect, ['report.snapshot']);
  assert.deepEqual(seen.orderBy, ['report.createdAt', 'DESC']);
  assert.equal(seen.where[1].cursor, 'cursor');
});

function fixture() {
  const state = {
    existing: null,
    count: 0,
    saves: [],
    notifications: [],
    visible: true,
    access: true,
    participant: true,
    queries: [],
    row: null,
  };
  const message = {
    id: 'message',
    conversationId: 'room',
    senderId: 'peer',
    type: 'text',
    body: 'Original',
    editedBody: 'Edited evidence',
    content: null,
    createdAt: new Date(),
  };
  const reportRepository = {
    findOneBy: async () => state.existing,
    countBy: async () => state.count,
    create: (value) => value,
    save: async (value) => {
      const row = { id: 'report', ...value };
      state.saves.push(row);
      return row;
    },
    findOne: async () => state.row,
  };
  const manager = {
    query: async (sql) => state.queries.push(sql),
    getRepository: (entity) => {
      if (entity === Report) return reportRepository;
      if (entity === User)
        return { findOneBy: async () => ({ id: 'peer', displayName: 'Peer' }) };
      if (entity === Message) {
        const builder = {
          where: (sql) => {
            state.queries.push(sql);
            return builder;
          },
          andWhere: (sql) => {
            state.queries.push(sql);
            return builder;
          },
          getOne: async () => (state.visible ? message : null),
        };
        return { createQueryBuilder: () => builder };
      }
      if (entity === Attachment)
        return {
          findOneBy: async () => ({
            id: 'image',
            messageId: 'message',
            status: 'attached',
            mimeType: 'image/webp',
            fileName: 'photo.webp',
            size: '123',
          }),
        };
      if (entity === CallParticipant)
        return {
          findOneBy: async (criteria) => {
            assert.equal(criteria.userId, 'reporter');
            return state.participant ? {} : null;
          },
        };
      if (entity === Call)
        return {
          findOneBy: async () => ({
            id: 'call',
            conversationId: 'room',
            initiatorId: 'peer',
            type: 'video',
            status: 'ended',
            createdAt: new Date(),
          }),
        };
      if (entity === Notification)
        return {
          findOne: async ({ where }) =>
            state.notifications.find(
              (n) =>
                n.userId === where.userId &&
                n.deduplicationKey === where.deduplicationKey,
            ),
          insert: async (value) => state.notifications.push(value),
        };
      throw new Error('Unexpected repository');
    },
  };
  const db = {
    transaction: (work) => work(manager),
    getRepository: manager.getRepository,
  };
  const service = new ReportsService(db, {
    requireAccess: async () => {
      if (!state.access) throw new Error('No membership');
    },
  });
  return { state, service };
}

test('report DTOs reject empty reasons, forged types, malformed IDs and invalid review states', async () => {
  const valid = {
    targetType: 'user',
    targetId: '10000000-0000-4000-8000-000000000001',
    reason: '  Spam  ',
  };
  const dto = plainToInstance(CreateReportDto, valid);
  assert.equal((await validate(dto)).length, 0);
  assert.equal(dto.reason, 'Spam');
  for (const change of [
    { reason: '  ' },
    { reason: 'x'.repeat(2001) },
    { targetId: 'bad' },
    { targetType: 'conversation' },
  ])
    assert.ok(
      (
        await validate(
          plainToInstance(CreateReportDto, { ...valid, ...change }),
        )
      ).length,
    );
  assert.ok(
    (
      await validate(
        plainToInstance(ReviewReportDto, { status: 'open', resolution: ' ' }),
      )
    ).length,
  );
  assert.equal(
    (
      await validate(
        plainToInstance(AdminReportsDto, {
          status: 'open',
          targetType: 'message',
        }),
      )
    ).length,
    0,
  );
  assert.ok(
    (
      await validate(
        plainToInstance(AdminReportsDto, { status: 'invalid-state' }),
      )
    ).length,
  );
});
test('all four report types select exactly one target field and use canonical evidence', async () => {
  for (const [targetType, field] of Object.entries({
    user: 'reportedUserId',
    message: 'reportedMessageId',
    call: 'reportedCallId',
    attachment: 'reportedAttachmentId',
  })) {
    const { service, state } = fixture();
    await service.create('reporter', {
      targetType,
      targetId: 'target',
      reason: 'Spam',
    });
    const row = state.saves[0];
    assert.equal(row[field], 'target');
    assert.equal(
      Object.keys(row).filter((key) => key.startsWith('reported')).length,
      1,
    );
    assert.equal(row.reporterId, 'reporter');
    assert.equal(row.status, 'open');
    if (targetType === 'message')
      assert.equal(row.snapshot.body, 'Edited evidence');
    if (targetType === 'attachment')
      assert.equal(row.snapshot.fileName, 'photo.webp');
  }
});
test('duplicate reports return the existing queue item and quota blocks new reports', async () => {
  const { service, state } = fixture();
  state.existing = { id: 'existing', status: 'reviewing' };
  assert.equal(
    (
      await service.create('reporter', {
        targetType: 'user',
        targetId: 'peer',
        reason: 'Spam',
      })
    ).duplicate,
    true,
  );
  assert.equal(state.saves.length, 0);
  state.existing = null;
  state.count = 20;
  await assert.rejects(
    service.create('reporter', {
      targetType: 'user',
      targetId: 'peer',
      reason: 'Spam',
    }),
    code('REPORT_RATE_LIMIT'),
  );
});
test('reports reject self-reporting, inaccessible messages/images, and calls without participation', async () => {
  const { service, state } = fixture();
  await assert.rejects(
    service.create('reporter', {
      targetType: 'user',
      targetId: 'reporter',
      reason: 'Spam',
    }),
    code('REPORT_SELF'),
  );
  state.visible = false;
  for (const targetType of ['message', 'attachment'])
    await assert.rejects(
      service.create('reporter', {
        targetType,
        targetId: 'private',
        reason: 'Spam',
      }),
      code('REPORT_TARGET_UNAVAILABLE'),
    );
  assert.ok(
    state.queries.some(
      (sql) =>
        sql.includes('joined_after_sequence') &&
        sql.includes('left_after_sequence'),
    ),
  );
  state.visible = true;
  state.access = false;
  await assert.rejects(
    service.create('reporter', {
      targetType: 'message',
      targetId: 'message',
      reason: 'Spam',
    }),
    /No membership/,
  );
  state.participant = false;
  await assert.rejects(
    service.create('reporter', {
      targetType: 'call',
      targetId: 'private',
      reason: 'Spam',
    }),
    code('REPORT_TARGET_UNAVAILABLE'),
  );
  assert.equal(state.saves.length, 0);
});
test('queue, evidence and review reject non-admins before accessing data', async () => {
  const { service } = fixture();
  const user = { id: 'reporter', role: 'user' };
  await assert.rejects(
    service.queue(user, { limit: 20 }),
    code('ADMIN_REQUIRED'),
  );
  await assert.rejects(service.image(user, 'report'), code('ADMIN_REQUIRED'));
  await assert.rejects(
    service.review(user, 'report', {}),
    code('ADMIN_REQUIRED'),
  );
});
test('only a committed review can cancel pending AI analysis', async (t) => {
  const { service, state } = fixture();
  t.after(() => service.onModuleDestroy());
  service.aiProvider = { available: () => true };
  const { report } = await service.create('reporter', {
    targetType: 'user',
    targetId: 'peer',
    reason: 'Suspicious messages',
  });
  state.row = { ...state.saves[0], createdAt: new Date() };
  const decision = { status: 'resolved', resolution: 'Confirmed violation' };
  await assert.rejects(
    service.review({ id: 'reporter', role: 'admin' }, report.id, decision),
    code('REPORT_SELF_REVIEW'),
  );
  assert.equal(service.autoAnalysisTimers.has(report.id), true);
  assert.equal(service.autoAnalysisTokens.has(report.id), true);
  await service.review(admin, report.id, decision);
  assert.equal(service.autoAnalysisTimers.size, 0);
  assert.equal(service.autoAnalysisTokens.size, 0);
});

test('review enforces ownership and terminal states; resolution notifies the reporter once', async () => {
  const { service, state } = fixture();
  state.row = {
    id: 'report',
    reporterId: 'reporter',
    status: 'open',
    reviewerId: null,
    createdAt: new Date(),
  };
  await assert.rejects(
    service.review({ id: 'reporter', role: 'admin' }, 'report', {
      status: 'resolved',
      resolution: 'Done',
    }),
    code('REPORT_SELF_REVIEW'),
  );
  await service.review(admin, 'report', {
    status: 'reviewing',
    resolution: 'Reviewing',
  });
  assert.equal(state.row.resolution, null);
  assert.equal(state.row.reviewedAt, null);
  assert.equal(state.notifications.length, 0);
  await assert.rejects(
    service.review({ id: 'another', role: 'admin' }, 'report', {
      status: 'resolved',
      resolution: 'Done',
    }),
    code('REPORT_ASSIGNED'),
  );
  await service.review(admin, 'report', {
    status: 'resolved',
    resolution: 'Confirmed violation',
  });
  assert.equal(state.row.resolution, 'Confirmed violation');
  assert.ok(state.row.reviewedAt >= state.row.createdAt);
  assert.equal(state.notifications[0].userId, 'reporter');
  assert.equal(state.notifications[0].type, 'report_updated');
  await assert.rejects(
    service.review(admin, 'report', {
      status: 'dismissed',
      resolution: 'Again',
    }),
    code('REPORT_CLOSED'),
  );
  assert.equal(state.notifications.length, 1);
  assert.ok(
    state.queries.some((sql) => sql.includes('INSERT INTO audit_logs')),
  );
});

test('queue hydrates live reporter, reviewer and subject user profiles with repeat-offender stats', async () => {
  const builder = {
    addSelect: () => builder,
    orderBy: () => builder,
    addOrderBy: () => builder,
    take: () => builder,
    getMany: async () => [
      {
        id: 'rep-user',
        reporterId: '10000000-0000-4000-8000-000000000010',
        reviewerId: '10000000-0000-4000-8000-000000000099',
        targetType: 'user',
        targetId: '10000000-0000-4000-8000-000000000020',
        snapshot: { displayName: 'Old Name' },
      },
      {
        id: 'rep-msg',
        reporterId: '10000000-0000-4000-8000-000000000010',
        reviewerId: null,
        targetType: 'message',
        targetId: '10000000-0000-4000-8000-000000000055',
        snapshot: {
          senderId: '10000000-0000-4000-8000-000000000020',
          body: 'Bad message',
        },
      },
    ],
  };
  const service = new ReportsService(
    {
      getRepository: () => ({
        createQueryBuilder: () => builder,
        countBy: async () => 2,
      }),
      query: async (sql) => {
        if (sql.includes('FROM users')) {
          return [
            {
              id: '10000000-0000-4000-8000-000000000010',
              displayName: 'Reporter A',
              email: 'reporter@example.com',
              role: 'user',
              status: 'active',
              createdAt: new Date('2026-10-01T00:00:00Z'),
              lastActiveAt: null,
            },
            {
              id: '10000000-0000-4000-8000-000000000020',
              displayName: 'Offender B',
              email: 'offender@example.com',
              role: 'user',
              status: 'blocked',
              createdAt: new Date('2026-10-02T00:00:00Z'),
              lastActiveAt: null,
            },
            {
              id: '10000000-0000-4000-8000-000000000099',
              displayName: 'Admin One',
              email: 'admin@example.com',
              role: 'admin',
              status: 'active',
              createdAt: new Date('2026-09-01T00:00:00Z'),
              lastActiveAt: null,
            },
          ];
        }
        if (sql.includes('FROM reports')) {
          return [
            {
              userId: '10000000-0000-4000-8000-000000000020',
              totalReports: 3,
              openReports: 2,
              resolvedReports: 1,
            },
          ];
        }
        throw new Error(`Unexpected private query in queue: ${sql}`);
      },
    },
    {},
  );
  const page = await service.queue(admin, { limit: 20 });
  assert.equal(page.items[0].reporterProfile.displayName, 'Reporter A');
  assert.equal(page.items[0].reviewerProfile.displayName, 'Admin One');
  assert.equal(page.items[0].subjectUser.displayName, 'Offender B');
  assert.equal(page.items[0].subjectUser.status, 'blocked');
  assert.equal(page.items[0].subjectUser.totalReports, 3);
  assert.equal(page.items[0].subjectUser.openReports, 2);
  assert.equal(page.items[0].interactionEvidence, undefined);
  assert.equal(page.items[1].subjectUser.email, 'offender@example.com');
});

test('reporter can attach screenshot evidence to an open user report and admin can inspect it', async () => {
  const row = {
    id: 'rep-ev',
    reporterId: '10000000-0000-4000-8000-000000000010',
    reportedAttachmentId: null,
    reportedMessageId: null,
    status: 'open',
    snapshot: { displayName: 'Scammer' },
  };
  const builder = {
    setLock: () => builder,
    addSelect: () => builder,
    where: () => builder,
    getOne: async () => row,
  };
  const repo = {
    findOneBy: async () => row,
    createQueryBuilder: () => builder,
    save: async (updated) => {
      Object.assign(row, updated);
      return row;
    },
  };
  const service = new ReportsService(
    {
      getRepository: () => repo,
      transaction: (work) => work({ getRepository: () => repo }),
    },
    {},
  );

  await assert.rejects(
    service.assertCanAttachEvidence('someone-else', 'rep-ev'),
    code('REPORT_NOT_FOUND'),
  );
  await service.assertCanAttachEvidence(row.reporterId, 'rep-ev');
  const attached = await service.attachEvidenceImage(row.reporterId, 'rep-ev', {
    objectKey: '10000000-0000-4000-8000-0000000000aa',
    fileName: 'proof.webp',
    mimeType: 'image/webp',
    size: 4096,
  });
  assert.equal(attached.attached, true);
  assert.equal(attached.previousObjectKey, null);

  const img = await service.image(admin, 'rep-ev', { source: 'evidence' });
  assert.equal(img.objectKey, '10000000-0000-4000-8000-0000000000aa');
  assert.equal(img.mimeType, 'image/webp');
});

test('review with resolveRelated closes eligible open user reports for the same offender', async () => {
  const { service, state } = fixture();
  const createdAt = new Date('2026-11-19T10:00:00Z');
  state.row = {
    id: 'rep-primary',
    reporterId: 'reporter-1',
    targetType: 'user',
    targetId: 'offender-1',
    reportedUserId: 'offender-1',
    status: 'open',
    reviewerId: null,
    createdAt,
  };
  const siblings = [
    state.row,
    {
      id: 'rep-sibling-ok',
      reporterId: 'reporter-2',
      targetType: 'user',
      targetId: 'offender-1',
      reportedUserId: 'offender-1',
      status: 'open',
      reviewerId: null,
      createdAt,
    },
    {
      id: 'rep-sibling-self',
      reporterId: admin.id,
      targetType: 'user',
      targetId: 'offender-1',
      reportedUserId: 'offender-1',
      status: 'open',
      reviewerId: null,
      createdAt,
    },
    {
      id: 'rep-sibling-locked',
      reporterId: 'reporter-3',
      targetType: 'user',
      targetId: 'offender-1',
      reportedUserId: 'offender-1',
      status: 'reviewing',
      reviewerId: 'other-admin',
      createdAt,
    },
  ];
  const origGetRepo = state.saves;
  assert.ok(Array.isArray(origGetRepo));
  // Attach find onto Report repository via service.db
  const baseGetRepo = service.db.getRepository;
  service.db.getRepository = (entity) => {
    const repo = baseGetRepo(entity);
    if (entity === Report) {
      return { ...repo, find: async () => siblings };
    }
    return repo;
  };
  service.db.transaction = (work) =>
    work({
      query: async (sql) => state.queries.push(sql),
      getRepository: service.db.getRepository,
    });

  const outcome = await service.review(admin, 'rep-primary', {
    status: 'resolved',
    resolution: 'Đã xác minh vi phạm và khóa tài khoản',
    resolveRelated: true,
  });
  assert.equal(outcome.autoResolvedCount, 1);
  assert.equal(siblings[1].status, 'resolved');
  assert.equal(siblings[2].status, 'open');
  assert.equal(siblings[3].status, 'reviewing');
  assert.equal(state.notifications.length, 2);
});

const { AccountsService } = require('../dist/modules/admin/accounts.service');
const {
  AccountRoleDto,
  AccountStatusDto,
  AdminAuditLogsDto,
  AdminDashboardDto,
  AdminUsersDto,
  RetentionPolicyDto,
} = require('../dist/modules/admin/admin.dto');

test('admin workspace DTOs validate dashboard, filters, roles, audit logs and retention inputs', async () => {
  assert.equal(
    (await validate(plainToInstance(AdminDashboardDto, { days: '14' }))).length,
    0,
  );
  assert.ok(
    (await validate(plainToInstance(AdminDashboardDto, { days: 0 }))).length,
  );
  assert.equal(
    (
      await validate(
        plainToInstance(AdminUsersDto, {
          query: 'minh',
          status: 'deleted',
          role: 'admin',
        }),
      )
    ).length,
    0,
  );
  assert.equal(
    (await validate(plainToInstance(AccountStatusDto, { status: 'deleted' })))
      .length,
    0,
  );
  assert.equal(
    (await validate(plainToInstance(AccountRoleDto, { role: 'admin' }))).length,
    0,
  );
  assert.ok(
    (await validate(plainToInstance(AccountRoleDto, { role: 'superadmin' })))
      .length,
  );
  assert.equal(
    (
      await validate(
        plainToInstance(AdminAuditLogsDto, {
          actorId: '10000000-0000-4000-8000-000000000001',
          targetType: 'user',
          action: 'user.blocked',
          from: '2026-11-01',
          to: '2026-11-14',
        }),
      )
    ).length,
    0,
  );
  assert.ok(
    (
      await validate(
        plainToInstance(RetentionPolicyDto, { days: 0, scope: 'both' }),
      )
    ).length,
  );
  assert.equal(
    (
      await validate(
        plainToInstance(RetentionPolicyDto, { days: 90, scope: 'both' }),
      )
    ).length,
    0,
  );
});

test('accounts admin methods enforce admin role, self-protection and compliance auditing', async () => {
  const events = { accessChanged() {}, publish() {} };
  const queries = [];
  const audits = [];
  const targetUser = {
    id: '10000000-0000-4000-8000-000000000002',
    email: 'user@example.com',
    displayName: 'User',
    role: 'user',
    status: 'active',
    lastActiveAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const manager = {
    query: async (sql, params) => {
      queries.push({ sql, params });
      if (sql.includes('UPDATE messages') && sql.includes('OUTPUT')) {
        return [
          {
            id: '10000000-0000-4000-8000-000000000099',
            conversationId: 'conv-1',
            senderId: targetUser.id,
            clientMessageId: 'cli-1',
            sequence: '1',
            type: 'text',
            createdAt: new Date(),
            editedAt: null,
            deletedAt: new Date(),
          },
        ];
      }
      return [];
    },
    getRepository: (entity) => {
      if (entity === User)
        return {
          findOne: async () => ({ ...targetUser }),
          update: async () => ({}),
        };
      return {
        insert: async (row) => {
          audits.push(row);
          return {};
        },
      };
    },
  };
  const db = {
    query: async (sql) => {
      if (sql.includes('FROM users') && !sql.includes('generate_series'))
        return [
          {
            total: 10,
            active: 8,
            blocked: 1,
            deleted: 1,
            admins: 2,
            active24h: 5,
            active7d: 7,
            newPeriod: 3,
            newPreviousPeriod: 2,
          },
        ];
      if (sql.includes('messagesToday'))
        return [
          {
            messagesToday: 42,
            messagesPeriod: 300,
            messagesPreviousPeriod: 240,
            callsPeriod: 12,
            callsPreviousPeriod: 8,
            gamesPeriod: 9,
            gamesPreviousPeriod: 6,
            groupsTotal: 5,
            directConversationsTotal: 14,
            pendingReports: 3,
            spamDetectedPeriod: 4,
            recalledMessagesPeriod: 2,
            uploadFilesTotal: 7,
            uploadBytesTotal: '2048',
          },
        ];
      if (sql.includes('msgText'))
        return [
          {
            msgText: 240,
            msgImage: 35,
            msgFile: 10,
            msgVoice: 8,
            msgLocation: 3,
            msgCall: 4,
            callsAudio: 7,
            callsVideo: 5,
            callsCompleted: 9,
            callsMissedOrRejected: 3,
            callDurationSeconds: 1860,
            callAiSummaries: 4,
            aiTotal: 18,
            aiCompleted: 17,
            aiChat: 9,
            aiSummary: 5,
            aiReplySuggestions: 4,
            reportsTotal: 8,
            reportsOpen: 2,
            reportsReviewing: 1,
            reportsResolved: 4,
            reportsDismissed: 1,
            reportsUser: 2,
            reportsMessage: 4,
            reportsAttachment: 1,
            reportsCall: 1,
            reportsConversation: 0,
          },
        ];
      return [
        { date: '2026-11-14', newUsers: 2, messages: 42, calls: 4, games: 3 },
      ];
    },
    getRepository: manager.getRepository,
    transaction: (work) => work(manager),
  };
  const filesRemoved = [];
  const service = new AccountsService(db, events, {
    remove: async (k) => filesRemoved.push(k),
  });
  const nonAdmin = { id: 'user-1', role: 'user' };
  const adminUser = {
    id: '10000000-0000-4000-8000-000000000001',
    email: 'admin@example.com',
    role: 'admin',
  };

  await assert.rejects(
    service.dashboard(nonAdmin, { days: 14 }),
    code('ADMIN_REQUIRED'),
  );
  await assert.rejects(
    service.role(adminUser, adminUser.id, 'user'),
    code('CANNOT_CHANGE_SELF_ROLE'),
  );
  await assert.rejects(
    service.applyRetention(nonAdmin, { days: 30, scope: 'both' }),
    code('ADMIN_REQUIRED'),
  );

  const dash = await service.dashboard(adminUser, { days: 7 });
  assert.equal(dash.days, 7);
  assert.equal(dash.users.active, 8);
  assert.equal(dash.users.active24h, 5);
  assert.equal(dash.totals.callsPeriod, 12);
  assert.equal(dash.totals.directConversationsTotal, 14);
  assert.equal(dash.breakdown.messageTypes.text, 240);
  assert.equal(dash.breakdown.calls.totalDurationSeconds, 1860);
  assert.equal(dash.breakdown.aiJobs.total, 18);
  assert.equal(dash.breakdown.reports.resolved, 4);

  const promoted = await service.role(adminUser, targetUser.id, 'admin');
  assert.equal(promoted.role, 'admin');
  assert.equal(audits[0].action, 'user.role_updated');

  await service.deleteContent(
    adminUser,
    'message',
    '10000000-0000-4000-8000-000000000099',
  );
  assert.ok(queries.some((q) => q.sql.includes('INSERT INTO audit_logs')));

  const retention = await service.applyRetention(adminUser, {
    days: 90,
    scope: 'both',
  });
  assert.equal(retention.days, 90);
  assert.equal(retention.deletedMessages, 1);
  assert.equal(audits.at(-1).action, 'compliance.retention');
});

test('sessions pins current device first, orders others by lastUsedAt, and revokeOtherSessions preserves current session', async () => {
  let accessInvalidated = 0;
  let capturedWhere = null;
  const qb = {
    update: () => qb,
    set: () => qb,
    where: (clause, params) => {
      capturedWhere = { clause, params };
      return qb;
    },
    execute: async () => ({ affected: 2 }),
  };
  const service = new AccountsService(
    {
      getRepository: () => ({
        find: async () => [
          {
            id: '10000000-0000-4000-8000-0000000000b2',
            deviceName: 'Safari · iPhone (iOS)',
            createdAt: new Date('2026-12-04T18:40:00Z'),
            expiresAt: new Date('2027-01-03T18:40:00Z'),
          },
          {
            id: '10000000-0000-4000-8000-0000000000b3',
            deviceName: 'PingPong Android',
            createdAt: new Date('2026-12-04T12:00:00Z'),
            expiresAt: new Date('2027-01-03T12:00:00Z'),
          },
          {
            id: '10000000-0000-4000-8000-0000000000b1',
            deviceName: 'Chrome · Windows',
            createdAt: new Date('2026-12-03T09:00:00Z'),
            expiresAt: new Date('2027-01-02T09:00:00Z'),
          },
        ],
        createQueryBuilder: () => qb,
      }),
      query: async () => [
        {
          sessionId: '10000000-0000-4000-8000-0000000000b3',
          lastUsedAt: new Date('2026-12-05T02:00:00Z'),
        },
      ],
    },
    { accessChanged: () => accessInvalidated++, publish() {} },
  );

  const list = await service.sessions(
    'user-1',
    '10000000-0000-4000-8000-0000000000b1',
  );
  assert.equal(list.items[0].current, true);
  assert.equal(list.items[0].deviceName, 'Chrome · Windows');
  assert.equal(list.items[1].deviceName, 'PingPong Android');
  assert.equal(list.items[2].deviceName, 'Safari · iPhone (iOS)');

  const out = await service.revokeOtherSessions(
    'user-1',
    '10000000-0000-4000-8000-0000000000b1',
  );
  assert.equal(out.revokedCount, 2);
  assert.equal(accessInvalidated, 1);
  assert.match(capturedWhere.clause, /id <> :currentId/);
  assert.equal(
    capturedWhere.params.currentId,
    '10000000-0000-4000-8000-0000000000b1',
  );
});

test('call reports initiated by the reporter never misidentify the reporter as subjectUser', async () => {
  const reporterId = '10000000-0000-4000-8000-000000000010';
  const offenderId = '10000000-0000-4000-8000-000000000020';
  const builder = {
    addSelect: () => builder,
    orderBy: () => builder,
    addOrderBy: () => builder,
    take: () => builder,
    getMany: async () => [
      {
        id: 'rep-call-victim-initiated',
        reporterId,
        reviewerId: null,
        targetType: 'call',
        targetId: '10000000-0000-4000-8000-000000000077',
        snapshot: {
          initiatorId: reporterId,
          participantIds: [reporterId, offenderId],
          subjectUserId: offenderId,
        },
      },
      {
        id: 'rep-call-legacy-victim-initiated',
        reporterId,
        reviewerId: null,
        targetType: 'call',
        targetId: '10000000-0000-4000-8000-000000000078',
        snapshot: {
          initiatorId: reporterId,
        },
      },
    ],
  };
  const service = new ReportsService(
    {
      getRepository: () => ({
        createQueryBuilder: () => builder,
        countBy: async () => 2,
      }),
      query: async (sql) => {
        if (sql.includes('FROM users')) {
          return [
            {
              id: reporterId,
              displayName: 'Victim Reporter',
              email: 'victim@example.com',
              role: 'user',
              status: 'active',
              createdAt: new Date('2026-10-01T00:00:00Z'),
              lastActiveAt: null,
            },
            {
              id: offenderId,
              displayName: 'Call Harasser',
              email: 'harasser@example.com',
              role: 'user',
              status: 'active',
              createdAt: new Date('2026-10-02T00:00:00Z'),
              lastActiveAt: null,
            },
          ];
        }
        if (sql.includes('FROM reports')) return [];
        return [];
      },
    },
    {},
  );
  const page = await service.queue(admin, { limit: 20 });
  assert.equal(page.items[0].subjectUser.id, offenderId);
  assert.equal(page.items[0].subjectUser.displayName, 'Call Harasser');
  assert.equal(page.items[1].subjectUser, null);
});

test('attachEvidenceImage automatically runs Gemini multimodal triage, saves snapshot.aiAnalysis, and cancels coalesced create timer', async () => {
  const reportId = '10000000-0000-4000-8000-000000000501';
  const reporterId = '10000000-0000-4000-8000-000000000010';
  const offenderId = '10000000-0000-4000-8000-000000000020';
  let storedRow = null;
  const adminEvents = [];
  const geminiCalls = [];

  const makeQb = () => {
    const qb = {
      setLock: () => qb,
      addSelect: () => qb,
      where: () => qb,
      andWhere: () => qb,
      getOne: async () => (storedRow ? { ...storedRow } : null),
    };
    return qb;
  };

  const reportRepo = {
    findOneBy: async ({ id }) =>
      storedRow && (!id || storedRow.id === id) ? { ...storedRow } : null,
    countBy: async () => 0,
    create: (value) => ({ id: reportId, ...value }),
    save: async (value) => {
      storedRow = { id: reportId, ...value };
      return { ...storedRow };
    },
    update: async (_criteria, patch) => {
      storedRow = { ...storedRow, ...patch };
      return { affected: 1 };
    },
    createQueryBuilder: makeQb,
  };

  const manager = {
    query: async () => [],
    getRepository: (entity) => {
      if (entity === Report) return reportRepo;
      if (entity === User) {
        return {
          findOneBy: async () => ({
            id: offenderId,
            displayName: 'Suspect',
            email: 'suspect@example.com',
            status: 'active',
            role: 'user',
            createdAt: new Date('2026-10-01T00:00:00Z'),
          }),
        };
      }
      throw new Error('Unexpected repository');
    },
  };

  const db = {
    transaction: (work) => work(manager),
    getRepository: manager.getRepository,
    query: async () => [
      { totalReports: 1, openReports: 1, resolvedReports: 0 },
    ],
  };

  let resolveAnalysis;
  const analysisFinished = new Promise((resolve) => {
    resolveAnalysis = resolve;
  });

  const aiProvider = {
    available: () => true,
    analyzeModerationReport: async (payload) => {
      geminiCalls.push(payload);
      return {
        priority: 'high',
        score: 82,
        categoryLabel: 'Lừa đảo kèm ảnh chụp bằng chứng',
        reasons: ['Ảnh chụp màn hình chứa yêu cầu chuyển tiền đáng ngờ.'],
        recommendedAction: 'block_user',
        suggestedResolution:
          'Đã xác minh ảnh chụp bằng chứng lừa đảo và khóa tài khoản.',
      };
    },
  };

  const files = {
    readBuffer: async (objectKey) => {
      assert.equal(objectKey, 'reports/evidence-1.webp');
      return Buffer.from('fake-webp-bytes');
    },
  };

  const events = {
    adminChanged: (event) => {
      adminEvents.push(event);
      if (event.action === 'report_ai_analyzed') resolveAnalysis();
    },
  };

  const service = new ReportsService(db, {}, aiProvider, files, events);
  try {
    const created = await service.create(reporterId, {
      targetType: 'user',
      targetId: offenderId,
      reason: 'Lừa đảo hoặc giả mạo: Gửi link lừa đảo',
    });
    assert.equal(created.duplicate, false);

    // Uploading evidence within the coalesce window cancels the text-only timer
    // and immediately triggers multimodal analysis with the screenshot.
    await service.attachEvidenceImage(reporterId, reportId, {
      objectKey: 'reports/evidence-1.webp',
      fileName: 'proof.webp',
      mimeType: 'image/webp',
      size: 15,
    });

    await analysisFinished;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(service.autoAnalysisTokens.size, 0);

    assert.equal(geminiCalls.length, 1);
    assert.equal(geminiCalls[0].hasEvidenceImage, true);
    assert.equal(geminiCalls[0].evidenceImage.mimeType, 'image/webp');
    assert.equal(storedRow.snapshot.aiAnalysis.source, 'gemini_multimodal');
    assert.equal(storedRow.snapshot.aiAnalysis.analyzedEvidenceImage, true);
    assert.equal(storedRow.snapshot.aiAnalysis.score, 82);
    assert.deepEqual(
      adminEvents.map((e) => e.action),
      ['report_created', 'report_evidence', 'report_ai_analyzed'],
    );
  } finally {
    service.onModuleDestroy();
  }
});
