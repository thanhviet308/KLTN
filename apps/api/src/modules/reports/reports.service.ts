import {
  HttpException,
  Inject,
  Injectable,
  type OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { DataSource, In, MoreThan } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { Report } from '../database/entities/report.entity';
import { User } from '../database/entities/user.entity';
import { Message } from '../database/entities/message.entity';
import { Call } from '../database/entities/call.entity';
import { CallParticipant } from '../database/entities/call-participant.entity';
import { Attachment } from '../database/entities/attachment.entity';
import { ConversationsService } from '../conversations/conversations.service';
import { AiProviderService } from '../ai/ai-provider.service';
import { ChatFilesService } from '../messages/chat-files.service';
import { RealtimeEvents } from '../realtime/realtime-events.module';
import { writeNotification } from '../notifications/notification-writer';
import { pageResult } from '../../common/page.dto';
import {
  computeInstantReportTriage,
  hydrateStoredAiTriage,
  type ReportAiTriage,
} from './report-triage';
import type {
  AdminReportsDto,
  CreateReportDto,
  ReviewReportDto,
} from './reports.dto';

function fail(status: number, code: string): never {
  throw new HttpException({ code, message: code }, status);
}

function parseBoundDate(
  value: string | undefined,
  endOfDay: boolean,
): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  const parsed =
    endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
      ? new Date(`${trimmed}T23:59:59.999Z`)
      : new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export interface HydratedReportUser {
  id: string;
  displayName: string;
  email: string;
  role: 'user' | 'admin';
  status: 'active' | 'blocked' | 'deleted';
  createdAt: Date | string;
  lastActiveAt: Date | string | null;
}

export interface HydratedSubjectUser extends HydratedReportUser {
  totalReports: number;
  openReports: number;
  resolvedReports: number;
}

function extractSubjectUserId(row: {
  reporterId?: string;
  targetType?: string;
  targetId?: string;
  snapshot?: Record<string, unknown> | null;
}): string | null {
  const reporterLower =
    typeof row.reporterId === 'string' ? row.reporterId.toLowerCase() : '';
  if (row.targetType === 'user') {
    return typeof row.targetId === 'string' &&
      row.targetId &&
      row.targetId.toLowerCase() !== reporterLower
      ? row.targetId
      : null;
  }
  if (row.targetType === 'message' || row.targetType === 'attachment') {
    return typeof row.snapshot?.senderId === 'string' &&
      row.snapshot.senderId &&
      row.snapshot.senderId.toLowerCase() !== reporterLower
      ? row.snapshot.senderId
      : null;
  }
  if (row.targetType === 'call') {
    if (
      typeof row.snapshot?.subjectUserId === 'string' &&
      row.snapshot.subjectUserId &&
      row.snapshot.subjectUserId.toLowerCase() !== reporterLower
    ) {
      return row.snapshot.subjectUserId;
    }
    if (Array.isArray(row.snapshot?.participantIds)) {
      const peerIds = row.snapshot.participantIds.filter(
        (id): id is string =>
          typeof id === 'string' &&
          Boolean(id) &&
          id.toLowerCase() !== reporterLower,
      );
      if (peerIds.length === 1) return peerIds[0]!;
      return null;
    }
    return typeof row.snapshot?.initiatorId === 'string' &&
      row.snapshot.initiatorId &&
      row.snapshot.initiatorId.toLowerCase() !== reporterLower
      ? row.snapshot.initiatorId
      : null;
  }
  return null;
}

@Injectable()
export class ReportsService implements OnModuleDestroy {
  private readonly autoAnalysisTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private readonly autoAnalysisTokens = new Map<string, number>();
  private autoAnalysisSeq = 0;

  constructor(
    @Inject(DataSource) private readonly db: DataSource,
    @Inject(ConversationsService)
    private readonly conversations: ConversationsService,
    @Optional()
    @Inject(AiProviderService)
    private readonly aiProvider?: AiProviderService,
    @Optional()
    @Inject(ChatFilesService)
    private readonly files?: ChatFilesService,
    @Optional()
    @Inject(RealtimeEvents)
    private readonly events?: RealtimeEvents,
  ) {}

  onModuleDestroy() {
    for (const timer of this.autoAnalysisTimers.values()) {
      clearTimeout(timer);
    }
    this.autoAnalysisTimers.clear();
    this.autoAnalysisTokens.clear();
  }

  private cancelAutoAiAnalysis(reportId: string) {
    const key = reportId.toLowerCase();
    const pending = this.autoAnalysisTimers.get(key);
    if (pending) {
      clearTimeout(pending);
      this.autoAnalysisTimers.delete(key);
    }
    this.autoAnalysisTokens.delete(key);
  }

  private scheduleAutoAiAnalysis(reportId: string, delayMs: number) {
    if (!this.aiProvider?.available()) return;
    const key = reportId.toLowerCase();
    const pending = this.autoAnalysisTimers.get(key);
    if (pending) {
      clearTimeout(pending);
      this.autoAnalysisTimers.delete(key);
    }
    const token = ++this.autoAnalysisSeq;
    this.autoAnalysisTokens.set(key, token);
    if (delayMs <= 0) {
      void this.runAutoAiAnalysis(reportId, token);
      return;
    }
    const timer = setTimeout(() => {
      this.autoAnalysisTimers.delete(key);
      void this.runAutoAiAnalysis(reportId, token);
    }, delayMs);
    timer.unref?.();
    this.autoAnalysisTimers.set(key, timer);
  }

  private async runAutoAiAnalysis(reportId: string, token: number) {
    try {
      await this.executeAiAnalysis(reportId, { expectedToken: token });
    } catch {
      // Auto AI triage is best-effort; instant triage always remains available.
    } finally {
      const key = reportId.toLowerCase();
      if (this.autoAnalysisTokens.get(key) === token) {
        this.autoAnalysisTokens.delete(key);
      }
    }
  }

  private admin(user: User) {
    if (user.role !== 'admin') fail(403, 'ADMIN_REQUIRED');
  }

  private async visibleMessage(
    manager: EntityManager,
    actorId: string,
    id: string,
  ) {
    const message = await manager
      .getRepository(Message)
      .createQueryBuilder('message')
      .where('message.id = :id AND message.deletedAt IS NULL', { id })
      .andWhere(
        `EXISTS (SELECT 1 FROM conversation_member_periods period
        WHERE period.conversation_id = message.conversation_id AND period.user_id = :actorId
        AND message.sequence > period.joined_after_sequence
        AND (period.left_after_sequence IS NULL OR message.sequence <= period.left_after_sequence))`,
        { actorId },
      )
      .andWhere(
        `EXISTS (SELECT 1 FROM conversation_members member
        WHERE member.conversation_id = message.conversation_id AND member.user_id = :actorId
        AND message.sequence > member.cleared_after_sequence)`,
        { actorId },
      )
      .getOne();
    if (!message) fail(404, 'REPORT_TARGET_UNAVAILABLE');
    await this.conversations.requireAccess(
      manager,
      message.conversationId,
      actorId,
    );
    return message;
  }

  private async snapshot(
    manager: EntityManager,
    actorId: string,
    input: CreateReportDto,
  ): Promise<Record<string, unknown>> {
    if (input.targetType === 'user') {
      if (input.targetId.toLowerCase() === actorId.toLowerCase())
        fail(400, 'REPORT_SELF');
      const user = await manager
        .getRepository(User)
        .findOneBy({ id: input.targetId, status: 'active' });
      if (!user) fail(404, 'REPORT_TARGET_UNAVAILABLE');
      return {
        displayName: user.displayName,
        userId: user.id,
        ...(user.email ? { email: user.email } : {}),
        ...(user.status ? { accountStatus: user.status } : {}),
        ...(user.role ? { role: user.role } : {}),
        ...(user.createdAt ? { createdAt: user.createdAt } : {}),
      };
    }
    if (input.targetType === 'call') {
      const participantRepo = manager.getRepository(CallParticipant);
      const participant = await participantRepo.findOneBy({
        callId: input.targetId,
        userId: actorId,
      });
      if (!participant) fail(404, 'REPORT_TARGET_UNAVAILABLE');
      const call = await manager
        .getRepository(Call)
        .findOneBy({ id: input.targetId });
      if (!call) fail(404, 'REPORT_TARGET_UNAVAILABLE');
      const allParticipants =
        typeof participantRepo.find === 'function'
          ? await participantRepo.find({ where: { callId: input.targetId } })
          : [];
      const participantIds = allParticipants
        .map((p) => p.userId)
        .filter(
          (uid): uid is string => typeof uid === 'string' && Boolean(uid),
        );
      const peerIds = participantIds.filter(
        (uid) => uid.toLowerCase() !== actorId.toLowerCase(),
      );
      const subjectUserId =
        peerIds.length === 1
          ? peerIds[0]!
          : peerIds.length === 0 &&
              call.initiatorId &&
              call.initiatorId.toLowerCase() !== actorId.toLowerCase()
            ? call.initiatorId
            : undefined;
      return {
        callId: call.id,
        conversationId: call.conversationId,
        initiatorId: call.initiatorId,
        ...(participantIds.length ? { participantIds } : {}),
        ...(subjectUserId ? { subjectUserId } : {}),
        type: call.type,
        status: call.status,
        createdAt: call.createdAt,
      };
    }
    if (input.targetType === 'attachment') {
      const attachment = await manager
        .getRepository(Attachment)
        .findOneBy({ id: input.targetId, status: 'attached' });
      if (!attachment?.messageId || !attachment.mimeType.startsWith('image/'))
        fail(404, 'REPORT_TARGET_UNAVAILABLE');
      const message = await this.visibleMessage(
        manager,
        actorId,
        attachment.messageId,
      );
      if (message.senderId.toLowerCase() === actorId.toLowerCase())
        fail(400, 'REPORT_SELF');
      return {
        attachmentId: attachment.id,
        messageId: message.id,
        conversationId: message.conversationId,
        senderId: message.senderId,
        fileName: attachment.fileName,
        mimeType: attachment.mimeType,
        size: attachment.size,
      };
    }
    const message = await this.visibleMessage(manager, actorId, input.targetId);
    if (message.senderId.toLowerCase() === actorId.toLowerCase())
      fail(400, 'REPORT_SELF');
    return {
      messageId: message.id,
      conversationId: message.conversationId,
      senderId: message.senderId,
      type: message.type,
      body: message.editedBody ?? message.body,
      content: message.content,
      createdAt: message.createdAt,
    };
  }

  async create(actorId: string, input: CreateReportDto) {
    return this.db
      .transaction(async (manager) => {
        // Serialize per reporter: repeated submissions and the quota are atomic.
        await manager.query(
          "EXEC sp_getapplock @Resource = @0, @LockMode = 'Exclusive', @LockOwner = 'Transaction'",
          [`reports:${actorId}`],
        );
        const snapshot = await this.snapshot(manager, actorId, input);
        const repository = manager.getRepository(Report);
        const existing = await repository.findOneBy({
          reporterId: actorId,
          targetType: input.targetType,
          targetId: input.targetId,
          status: In(['open', 'reviewing']),
        });
        if (existing)
          return {
            report: { id: existing.id, status: existing.status },
            duplicate: true,
          };
        if (
          (await repository.countBy({
            reporterId: actorId,
            createdAt: MoreThan(new Date(Date.now() - 3600000)),
          })) >= 20
        )
          fail(429, 'REPORT_RATE_LIMIT');
        const fields = {
          user: 'reportedUserId',
          message: 'reportedMessageId',
          call: 'reportedCallId',
          attachment: 'reportedAttachmentId',
        } as const;
        const row = await repository.save(
          repository.create({
            reporterId: actorId,
            targetType: input.targetType,
            targetId: input.targetId,
            [fields[input.targetType]]: input.targetId,
            reason: input.reason,
            snapshot,
            status: 'open',
          }),
        );
        return { report: { id: row.id, status: row.status }, duplicate: false };
      })
      .then((outcome) => {
        if (!outcome.duplicate) {
          this.events?.adminChanged({
            scope: 'reports',
            action: 'report_created',
            reportId: outcome.report.id,
          });
          // Brief coalesce window avoids double Gemini calls when the client
          // uploads an evidence screenshot right after creating the report.
          this.scheduleAutoAiAnalysis(outcome.report.id, 1500);
        }
        return outcome;
      });
  }

  async queue(user: User, input: AdminReportsDto) {
    this.admin(user);
    const repository = this.db.getRepository(Report);
    const query = repository
      .createQueryBuilder('report')
      .addSelect('report.snapshot')
      .orderBy('report.createdAt', 'DESC')
      .addOrderBy('report.id', 'DESC')
      .take(input.limit + 1);
    if (input.cursor) {
      const cursorRow = await repository.findOneBy({ id: input.cursor });
      if (!cursorRow) fail(400, 'INVALID_CURSOR');
      query.where(
        '(report.createdAt < :cursorCreatedAt OR (report.createdAt = :cursorCreatedAt AND report.id < :cursor))',
        { cursorCreatedAt: cursorRow.createdAt, cursor: cursorRow.id },
      );
    }
    if (input.status) {
      query.andWhere('report.status = :status', { status: input.status });
    }
    if (input.targetType) {
      query.andWhere('report.targetType = :targetType', {
        targetType: input.targetType,
      });
    }
    const fromDate = parseBoundDate(input.from, false);
    if (fromDate) {
      query.andWhere('report.createdAt >= :from', { from: fromDate });
    }
    const toDate = parseBoundDate(input.to, true);
    if (toDate) {
      query.andWhere('report.createdAt <= :to', { to: toDate });
    }
    const periodWhere: string[] = [];
    const periodParams: unknown[] = [];
    if (fromDate) {
      periodWhere.push(`created_at >= @${periodParams.length}`);
      periodParams.push(fromDate);
    }
    if (toDate) {
      periodWhere.push(`created_at <= @${periodParams.length}`);
      periodParams.push(toDate);
    }
    const periodClause = periodWhere.length
      ? `WHERE ${periodWhere.join(' AND ')}`
      : '';
    const [rows, pendingCount, summaryRows] = await Promise.all([
      query.getMany(),
      repository.countBy({ status: In(['open', 'reviewing']) }),
      typeof this.db.query === 'function'
        ? this.db.query<
            {
              total?: number;
              open?: number;
              reviewing?: number;
              resolved?: number;
              dismissed?: number;
              targetMessage?: number;
              targetUser?: number;
              targetAttachment?: number;
              targetCall?: number;
              targetConversation?: number;
            }[]
          >(
            `SELECT
               CAST(COUNT(*) AS INT) AS "total",
               CAST(COALESCE(SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END), 0) AS INT) AS "open",
               CAST(COALESCE(SUM(CASE WHEN status = 'reviewing' THEN 1 ELSE 0 END), 0) AS INT) AS "reviewing",
               CAST(COALESCE(SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END), 0) AS INT) AS "resolved",
               CAST(COALESCE(SUM(CASE WHEN status = 'dismissed' THEN 1 ELSE 0 END), 0) AS INT) AS "dismissed",
               CAST(COALESCE(SUM(CASE WHEN target_type = 'message' THEN 1 ELSE 0 END), 0) AS INT) AS "targetMessage",
               CAST(COALESCE(SUM(CASE WHEN target_type = 'user' THEN 1 ELSE 0 END), 0) AS INT) AS "targetUser",
               CAST(COALESCE(SUM(CASE WHEN target_type = 'attachment' THEN 1 ELSE 0 END), 0) AS INT) AS "targetAttachment",
               CAST(COALESCE(SUM(CASE WHEN target_type = 'call' THEN 1 ELSE 0 END), 0) AS INT) AS "targetCall",
               CAST(COALESCE(SUM(CASE WHEN target_type = 'conversation' THEN 1 ELSE 0 END), 0) AS INT) AS "targetConversation"
             FROM reports
             ${periodClause}`,
            periodParams,
          )
        : Promise.resolve(undefined),
    ]);
    const summaryRow = Array.isArray(summaryRows) ? summaryRows[0] : undefined;
    const summary =
      summaryRow && typeof summaryRow.total === 'number'
        ? {
            total: Number(summaryRow.total ?? 0),
            open: Number(summaryRow.open ?? 0),
            reviewing: Number(summaryRow.reviewing ?? 0),
            resolved: Number(summaryRow.resolved ?? 0),
            dismissed: Number(summaryRow.dismissed ?? 0),
            byTarget: {
              message: Number(summaryRow.targetMessage ?? 0),
              user: Number(summaryRow.targetUser ?? 0),
              attachment: Number(summaryRow.targetAttachment ?? 0),
              call: Number(summaryRow.targetCall ?? 0),
              conversation: Number(summaryRow.targetConversation ?? 0),
            },
          }
        : undefined;
    const paged = pageResult(rows, input.limit);
    if (!paged.items.length || typeof this.db.query !== 'function') {
      return {
        ...paged,
        items: paged.items.map((row) => ({
          ...row,
          aiTriage: computeInstantReportTriage({
            targetType: row.targetType,
            reason: row.reason,
            snapshot: row.snapshot,
          }),
        })),
        pendingCount,
        ...(summary ? { summary } : {}),
      };
    }

    const userIdSet = new Set<string>();
    const subjectIdSet = new Set<string>();
    for (const row of paged.items) {
      if (typeof row.reporterId === 'string' && row.reporterId) {
        userIdSet.add(row.reporterId.toLowerCase());
      }
      if (typeof row.reviewerId === 'string' && row.reviewerId) {
        userIdSet.add(row.reviewerId.toLowerCase());
      }
      const subjectId = extractSubjectUserId(row);
      if (subjectId) {
        const lower = subjectId.toLowerCase();
        userIdSet.add(lower);
        subjectIdSet.add(lower);
      }
    }

    const userIds = [...userIdSet];
    const subjectIds = [...subjectIdSet];
    const [userRows, statRows] = await Promise.all([
      userIds.length
        ? this.db.query<HydratedReportUser[]>(
            `SELECT
               LOWER(CAST(id AS NVARCHAR(36))) AS "id",
               display_name AS "displayName",
               email,
               role,
               status,
               created_at AS "createdAt",
               last_active_at AS "lastActiveAt"
             FROM users
             WHERE id IN (${userIds.map((_, idx) => `@${idx}`).join(', ')})`,
            userIds,
          )
        : Promise.resolve([]),
      subjectIds.length
        ? this.db.query<
            {
              userId: string;
              totalReports: number;
              openReports: number;
              resolvedReports: number;
            }[]
          >(
            `WITH resolved_subjects AS (
               SELECT
                 status,
                 LOWER(COALESCE(
                   CAST(reported_user_id AS NVARCHAR(36)),
                   CASE WHEN ISJSON(snapshot) = 1 THEN COALESCE(
                     JSON_VALUE(snapshot, '$.senderId'),
                     JSON_VALUE(snapshot, '$.subjectUserId'),
                     CASE
                       WHEN LOWER(JSON_VALUE(snapshot, '$.initiatorId')) <> LOWER(CAST(reporter_id AS NVARCHAR(36)))
                       THEN JSON_VALUE(snapshot, '$.initiatorId')
                     END
                   ) END
                 )) AS subject_id
               FROM reports
             )
             SELECT
               subject_id AS "userId",
               CAST(COUNT(*) AS INT) AS "totalReports",
               CAST(SUM(CASE WHEN status IN ('open', 'reviewing') THEN 1 ELSE 0 END) AS INT) AS "openReports",
               CAST(SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS INT) AS "resolvedReports"
             FROM resolved_subjects
             WHERE subject_id IN (${subjectIds.map((_, idx) => `@${idx}`).join(', ')})
             GROUP BY subject_id`,
            subjectIds,
          )
        : Promise.resolve([]),
    ]);

    const userMap = new Map(
      userRows.map((u) => [u.id.toLowerCase(), u] as const),
    );
    const statMap = new Map(
      statRows.map((s) => [s.userId.toLowerCase(), s] as const),
    );

    const enrichedItems = paged.items.map((row) => {
      const reporterProfile = row.reporterId
        ? (userMap.get(row.reporterId.toLowerCase()) ?? null)
        : null;
      const reviewerProfile = row.reviewerId
        ? (userMap.get(row.reviewerId.toLowerCase()) ?? null)
        : null;
      const subjectId = extractSubjectUserId(row);
      const rawSubject = subjectId
        ? (userMap.get(subjectId.toLowerCase()) ?? null)
        : null;
      const stats = subjectId ? statMap.get(subjectId.toLowerCase()) : null;
      const subjectUser: HydratedSubjectUser | null = rawSubject
        ? {
            ...rawSubject,
            totalReports: stats?.totalReports ?? 0,
            openReports: stats?.openReports ?? 0,
            resolvedReports: stats?.resolvedReports ?? 0,
          }
        : null;
      return {
        ...row,
        reporterProfile,
        reviewerProfile,
        subjectUser,
        aiTriage: computeInstantReportTriage({
          targetType: row.targetType,
          reason: row.reason,
          snapshot: row.snapshot,
          subjectStats: subjectUser,
        }),
      };
    });

    return {
      items: enrichedItems,
      nextCursor: paged.nextCursor,
      pendingCount,
      ...(summary ? { summary } : {}),
    };
  }

  async analyzeWithAi(
    user: User,
    id: string,
  ): Promise<{ aiTriage: ReportAiTriage }> {
    this.admin(user);
    const aiTriage = await this.executeAiAnalysis(id);
    if (!aiTriage) fail(404, 'REPORT_NOT_FOUND');
    return { aiTriage };
  }

  private async executeAiAnalysis(
    id: string,
    options?: { expectedToken?: number },
  ): Promise<ReportAiTriage | null> {
    const key = id.toLowerCase();
    const expectedToken = options?.expectedToken;
    const isAuto = expectedToken !== undefined;
    if (isAuto && this.autoAnalysisTokens.get(key) !== expectedToken) {
      return null;
    }

    const repository = this.db.getRepository(Report);
    const row = await repository
      .createQueryBuilder('report')
      .addSelect('report.snapshot')
      .where('report.id = :id', { id })
      .getOne();
    if (!row) {
      if (isAuto) return null;
      fail(404, 'REPORT_NOT_FOUND');
    }
    if (isAuto && row.status !== 'open' && row.status !== 'reviewing') {
      return null;
    }

    const evidenceObj =
      row.snapshot?.evidenceImage &&
      typeof row.snapshot.evidenceImage === 'object'
        ? (row.snapshot.evidenceImage as Record<string, unknown>)
        : null;
    const expectedEvidenceUploadedAt =
      typeof evidenceObj?.uploadedAt === 'string'
        ? evidenceObj.uploadedAt
        : null;

    const subjectId = extractSubjectUserId(row);
    let subjectStats: {
      totalReports: number;
      openReports: number;
      resolvedReports: number;
    } | null = null;

    if (subjectId && typeof this.db.query === 'function') {
      const statRows = await this.db
        .query<
          {
            totalReports: number;
            openReports: number;
            resolvedReports: number;
          }[]
        >(
          `WITH resolved_subjects AS (
             SELECT
               status,
               LOWER(COALESCE(
                 CAST(reported_user_id AS NVARCHAR(36)),
                 CASE WHEN ISJSON(snapshot) = 1 THEN COALESCE(
                   JSON_VALUE(snapshot, '$.senderId'),
                   JSON_VALUE(snapshot, '$.subjectUserId'),
                   CASE
                     WHEN LOWER(JSON_VALUE(snapshot, '$.initiatorId')) <> LOWER(CAST(reporter_id AS NVARCHAR(36)))
                     THEN JSON_VALUE(snapshot, '$.initiatorId')
                   END
                 ) END
               )) AS subject_id
             FROM reports
           )
           SELECT
             CAST(COUNT(*) AS INT) AS "totalReports",
             CAST(SUM(CASE WHEN status IN ('open', 'reviewing') THEN 1 ELSE 0 END) AS INT) AS "openReports",
             CAST(SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS INT) AS "resolvedReports"
           FROM resolved_subjects
           WHERE subject_id = @0`,
          [subjectId.toLowerCase()],
        )
        .catch(() => []);
      subjectStats = statRows[0] ?? null;
    }

    let evidenceImagePayload: { base64: string; mimeType: string } | null =
      null;
    if (this.files) {
      let imgMeta = await this.resolveReportImage(id).catch(() => null);
      if (!imgMeta && row.snapshot?.evidenceImage) {
        imgMeta = await this.resolveReportImage(id, {
          source: 'evidence',
        }).catch(() => null);
      }
      if (
        imgMeta &&
        Number(imgMeta.size || 0) <= 5 * 1024 * 1024 &&
        ['image/png', 'image/jpeg', 'image/webp'].includes(imgMeta.mimeType)
      ) {
        const buffer = await this.files
          .readBuffer(imgMeta.objectKey)
          .catch(() => null);
        if (buffer && buffer.length > 0) {
          evidenceImagePayload = {
            base64: buffer.toString('base64'),
            mimeType: imgMeta.mimeType,
          };
        }
      }
    }

    if (this.aiProvider?.available()) {
      try {
        if (isAuto && this.autoAnalysisTokens.get(key) !== expectedToken) {
          return null;
        }
        const gemini = await this.aiProvider.analyzeModerationReport({
          targetType: row.targetType,
          reason: row.reason,
          reportedMessageBody:
            row.targetType === 'message' &&
            typeof row.snapshot?.body === 'string'
              ? row.snapshot.body
              : null,
          hasEvidenceImage: Boolean(evidenceImagePayload),
          subjectStats,
          evidenceImage: evidenceImagePayload,
        });
        if (isAuto && this.autoAnalysisTokens.get(key) !== expectedToken) {
          return null;
        }
        const storedRaw = {
          ...gemini,
          source: 'gemini_multimodal' as const,
          analyzedEvidenceImage: Boolean(evidenceImagePayload),
          analyzedAt: new Date().toISOString(),
        };
        const aiTriage = hydrateStoredAiTriage(storedRaw)!;
        let saved = false;
        if (typeof this.db.transaction === 'function') {
          await this.db.transaction(async (manager) => {
            const txRepo = manager.getRepository(Report);
            const freshRow = await txRepo
              .createQueryBuilder('report')
              .setLock('pessimistic_write')
              .addSelect('report.snapshot')
              .where('report.id = :id', { id })
              .getOne();
            if (!freshRow) return;
            if (isAuto) {
              if (
                this.autoAnalysisTokens.get(key) !== expectedToken ||
                (freshRow.status !== 'open' && freshRow.status !== 'reviewing')
              ) {
                return;
              }
              const freshEvidence =
                freshRow.snapshot?.evidenceImage &&
                typeof freshRow.snapshot.evidenceImage === 'object'
                  ? (freshRow.snapshot.evidenceImage as Record<string, unknown>)
                  : null;
              const freshEvidenceUploadedAt =
                typeof freshEvidence?.uploadedAt === 'string'
                  ? freshEvidence.uploadedAt
                  : null;
              if (freshEvidenceUploadedAt !== expectedEvidenceUploadedAt) {
                return;
              }
            }
            const mergedSnapshot = {
              ...(freshRow.snapshot ?? {}),
              aiAnalysis: storedRaw,
            };
            if (typeof txRepo.update === 'function') {
              await txRepo.update(
                { id: freshRow.id },
                { snapshot: mergedSnapshot },
              );
            } else {
              freshRow.snapshot = mergedSnapshot;
              await txRepo.save(freshRow);
            }
            saved = true;
          });
        } else {
          row.snapshot = {
            ...(row.snapshot ?? {}),
            aiAnalysis: storedRaw,
          };
          await repository.save(row);
          saved = true;
        }
        if (saved) {
          this.events?.adminChanged({
            scope: 'reports',
            action: 'report_ai_analyzed',
            reportId: row.id,
          });
        }
        return aiTriage;
      } catch {
        // Fall through to deterministic triage if provider quota/network fails.
      }
    }

    if (isAuto) return null;

    const fallback = computeInstantReportTriage({
      targetType: row.targetType,
      reason: row.reason,
      snapshot: { ...(row.snapshot ?? {}), aiAnalysis: undefined },
      subjectStats,
    });
    return fallback;
  }

  async assertCanAttachEvidence(actorId: string, reportId: string) {
    const report = await this.db.getRepository(Report).findOneBy({
      id: reportId,
    });
    if (!report || report.reporterId.toLowerCase() !== actorId.toLowerCase()) {
      fail(404, 'REPORT_NOT_FOUND');
    }
    if (report.status !== 'open' && report.status !== 'reviewing') {
      fail(409, 'REPORT_CLOSED');
    }
  }

  async attachEvidenceImage(
    actorId: string,
    reportId: string,
    file: {
      objectKey: string;
      fileName: string;
      mimeType: string;
      size: number;
    },
  ) {
    return this.db
      .transaction(async (manager) => {
        const repository = manager.getRepository(Report);
        const row = await repository
          .createQueryBuilder('report')
          .setLock('pessimistic_write')
          .addSelect('report.snapshot')
          .where('report.id = :id', { id: reportId })
          .getOne();
        if (!row || row.reporterId.toLowerCase() !== actorId.toLowerCase()) {
          fail(404, 'REPORT_NOT_FOUND');
        }
        if (row.status !== 'open' && row.status !== 'reviewing') {
          fail(409, 'REPORT_CLOSED');
        }
        const prevEvidence =
          row.snapshot?.evidenceImage &&
          typeof row.snapshot.evidenceImage === 'object'
            ? (row.snapshot.evidenceImage as Record<string, unknown>)
            : null;
        const previousObjectKey =
          typeof prevEvidence?.objectKey === 'string'
            ? prevEvidence.objectKey
            : null;
        const evidenceImage = {
          objectKey: file.objectKey,
          fileName: file.fileName,
          mimeType: file.mimeType,
          size: String(file.size),
          uploadedAt: new Date().toISOString(),
        };
        const nextSnapshot: Record<string, unknown> = {
          ...(row.snapshot ?? {}),
          evidenceImage,
        };
        delete nextSnapshot.aiAnalysis;
        row.snapshot = nextSnapshot;
        await repository.save(row);
        return {
          attached: true,
          previousObjectKey,
          evidenceImage: {
            fileName: evidenceImage.fileName,
            mimeType: evidenceImage.mimeType,
            size: evidenceImage.size,
          },
        };
      })
      .then((outcome) => {
        this.events?.adminChanged({
          scope: 'reports',
          action: 'report_evidence',
          reportId,
        });
        this.scheduleAutoAiAnalysis(reportId, 0);
        return outcome;
      });
  }

  async image(
    user: User,
    id: string,
    options?: { source?: string },
  ): Promise<{ objectKey: string; mimeType: string; size: string | number }> {
    this.admin(user);
    return this.resolveReportImage(id, options);
  }

  private async resolveReportImage(
    id: string,
    options?: { source?: string },
  ): Promise<{ objectKey: string; mimeType: string; size: string | number }> {
    if (options?.source === 'evidence') {
      const reportWithSnap = await this.db
        .getRepository(Report)
        .createQueryBuilder('report')
        .addSelect('report.snapshot')
        .where('report.id = :id', { id })
        .getOne();
      if (!reportWithSnap) fail(404, 'REPORT_NOT_FOUND');
      const ev = reportWithSnap.snapshot?.evidenceImage as
        Record<string, unknown> | undefined;
      if (
        !ev ||
        typeof ev.objectKey !== 'string' ||
        typeof ev.mimeType !== 'string'
      ) {
        fail(404, 'REPORT_TARGET_UNAVAILABLE');
      }
      return {
        objectKey: ev.objectKey,
        mimeType: ev.mimeType,
        size:
          typeof ev.size === 'string' || typeof ev.size === 'number'
            ? ev.size
            : 0,
      };
    }

    const report = await this.db.getRepository(Report).findOneBy({ id });
    if (!report) fail(404, 'REPORT_NOT_FOUND');

    if (!report.reportedAttachmentId && !report.reportedMessageId) {
      const reportWithSnap = await this.db
        .getRepository(Report)
        .createQueryBuilder('report')
        .addSelect('report.snapshot')
        .where('report.id = :id', { id })
        .getOne();
      const ev = reportWithSnap?.snapshot?.evidenceImage as
        Record<string, unknown> | undefined;
      if (
        ev &&
        typeof ev.objectKey === 'string' &&
        typeof ev.mimeType === 'string'
      ) {
        return {
          objectKey: ev.objectKey,
          mimeType: ev.mimeType,
          size:
            typeof ev.size === 'string' || typeof ev.size === 'number'
              ? ev.size
              : 0,
        };
      }
      fail(404, 'REPORT_TARGET_UNAVAILABLE');
    }

    // Only an image explicitly attached to this report can be inspected.
    const attachment = await this.db
      .getRepository(Attachment)
      .createQueryBuilder('attachment')
      .addSelect('attachment.objectKey')
      .where(
        report.reportedAttachmentId
          ? 'attachment.id = :id'
          : 'attachment.messageId = :id',
        {
          id: report.reportedAttachmentId ?? report.reportedMessageId,
        },
      )
      .andWhere(
        "attachment.status = 'attached' AND attachment.mimeType IN ('image/webp', 'image/png', 'image/jpeg')",
      )
      .getOne();
    if (!attachment) fail(404, 'REPORT_TARGET_UNAVAILABLE');
    return attachment;
  }

  async review(user: User, id: string, input: ReviewReportDto) {
    this.admin(user);
    return this.db
      .transaction(async (manager) => {
        const repository = manager.getRepository(Report);
        const row =
          typeof repository.createQueryBuilder === 'function'
            ? await repository
                .createQueryBuilder('report')
                .setLock('pessimistic_write')
                .addSelect('report.snapshot')
                .where('report.id = :id', { id })
                .getOne()
            : await repository.findOne({
                where: { id },
                lock: { mode: 'pessimistic_write' },
              });
        if (!row) fail(404, 'REPORT_NOT_FOUND');
        const actorIdLower = user.id.toLowerCase();
        if (row.reporterId.toLowerCase() === actorIdLower)
          fail(403, 'REPORT_SELF_REVIEW');
        if (row.status === 'resolved' || row.status === 'dismissed')
          fail(409, 'REPORT_CLOSED');
        if (row.reviewerId && row.reviewerId.toLowerCase() !== actorIdLower)
          fail(409, 'REPORT_ASSIGNED');
        row.status = input.status;
        row.reviewerId = user.id;
        row.resolution = input.status === 'reviewing' ? null : input.resolution;
        row.reviewedAt =
          input.status === 'reviewing'
            ? null
            : new Date(Math.max(Date.now(), row.createdAt.getTime()));
        await repository.save(row);
        await manager.query(
          'INSERT INTO audit_logs (actor_id, action, target_type, target_id, metadata) VALUES (@0, @1, @2, @3, @4)',
          [
            user.id,
            `report.${input.status}`,
            'report',
            row.id,
            JSON.stringify({
              reportTargetType: row.targetType ?? null,
              reportTargetId: row.targetId ?? null,
              resolution: row.resolution,
            }),
          ],
        );
        if (row.reviewedAt)
          await writeNotification(
            manager,
            row.reporterId,
            'report_updated',
            {
              title:
                input.status === 'resolved'
                  ? 'Báo cáo của bạn đã được xử lý'
                  : 'Báo cáo của bạn đã được xem xét',
              reportId: row.id,
            },
            `report_review:${row.id}`,
          );

        let autoResolvedCount = 0;
        const relatedUserId =
          extractSubjectUserId(row) ?? row.reportedUserId ?? null;
        if (
          input.resolveRelated &&
          input.status === 'resolved' &&
          relatedUserId &&
          typeof repository.find === 'function'
        ) {
          let siblings: Report[] = [];
          if (
            typeof repository.createQueryBuilder === 'function' &&
            typeof manager.query === 'function'
          ) {
            const relatedRows = await manager.query<{ id: string }[]>(
              `WITH resolved_subjects AS (
                 SELECT
                   id,
                   LOWER(COALESCE(
                     CAST(reported_user_id AS NVARCHAR(36)),
                     CASE WHEN ISJSON(snapshot) = 1 THEN COALESCE(
                       JSON_VALUE(snapshot, '$.senderId'),
                       JSON_VALUE(snapshot, '$.subjectUserId'),
                       CASE
                         WHEN LOWER(JSON_VALUE(snapshot, '$.initiatorId')) <> LOWER(CAST(reporter_id AS NVARCHAR(36)))
                         THEN JSON_VALUE(snapshot, '$.initiatorId')
                       END
                     ) END
                   )) AS subject_id
                 FROM reports
                 WHERE status IN ('open', 'reviewing')
               )
               SELECT id FROM resolved_subjects WHERE subject_id = @0`,
              [relatedUserId.toLowerCase()],
            );
            const siblingIds = Array.isArray(relatedRows)
              ? relatedRows
                  .map((item) => item?.id)
                  .filter(
                    (itemId): itemId is string =>
                      typeof itemId === 'string' &&
                      itemId.toLowerCase() !== row.id.toLowerCase(),
                  )
              : [];
            if (siblingIds.length > 0) {
              siblings = await repository.find({
                where: {
                  id: In(siblingIds),
                  status: In(['open', 'reviewing']),
                },
                lock: { mode: 'pessimistic_write' },
              });
            }
          } else {
            siblings = await repository.find({
              where: {
                targetType: 'user',
                targetId: relatedUserId,
                status: In(['open', 'reviewing']),
              },
              lock: { mode: 'pessimistic_write' },
            });
          }
          for (const sibling of siblings) {
            if (
              sibling.id.toLowerCase() === row.id.toLowerCase() ||
              sibling.reporterId.toLowerCase() === actorIdLower ||
              (sibling.reviewerId &&
                sibling.reviewerId.toLowerCase() !== actorIdLower)
            ) {
              continue;
            }
            sibling.status = 'resolved';
            sibling.reviewerId = user.id;
            sibling.resolution = input.resolution;
            sibling.reviewedAt = new Date(
              Math.max(Date.now(), sibling.createdAt.getTime()),
            );
            await repository.save(sibling);
            autoResolvedCount++;
            await manager.query(
              'INSERT INTO audit_logs (actor_id, action, target_type, target_id, metadata) VALUES (@0, @1, @2, @3, @4)',
              [
                user.id,
                'report.resolved',
                'report',
                sibling.id,
                JSON.stringify({
                  reportTargetType: sibling.targetType ?? null,
                  reportTargetId: sibling.targetId ?? null,
                  resolution: sibling.resolution,
                  linkedReportId: row.id,
                }),
              ],
            );
            await writeNotification(
              manager,
              sibling.reporterId,
              'report_updated',
              {
                title: 'Báo cáo của bạn đã được xử lý',
                reportId: sibling.id,
              },
              `report_review:${sibling.id}`,
            );
          }
        }

        return { report: row, autoResolvedCount };
      })
      .then((outcome) => {
        if (input.status === 'resolved' || input.status === 'dismissed') {
          this.cancelAutoAiAnalysis(id);
        }
        this.events?.adminChanged({
          scope: 'reports',
          action: 'report_reviewed',
          reportId: id,
        });
        return outcome;
      });
  }
}
