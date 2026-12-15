import { HttpException, Inject, Injectable, Optional } from '@nestjs/common';
import { DataSource, In, IsNull, MoreThan } from 'typeorm';
import { User } from '../database/entities/user.entity';
import { Session } from '../database/entities/session.entity';
import { AuditLog } from '../database/entities/audit-log.entity';
import { decryptMessageText } from '../database/message-encryption';
import { pageResult } from '../../common/page.dto';
import type {
  AdminAuditLogsDto,
  AdminBusinessOrdersDto,
  AdminDashboardDto,
  AdminUsersDto,
  RetentionPolicyDto,
} from './admin.dto';
import { RealtimeEvents } from '../realtime/realtime-events.module';
import { ChatFilesService } from '../messages/chat-files.service';
import { cleanupExpiredPendingOrders } from '../business/business.service';

@Injectable()
export class AccountsService {
  constructor(
    @Inject(DataSource) private readonly db: DataSource,
    @Inject(RealtimeEvents) private readonly events: RealtimeEvents,
    @Optional()
    @Inject(ChatFilesService)
    private readonly files?: ChatFilesService,
  ) {}
  private admin(user: User) {
    if (user.role !== 'admin')
      throw new HttpException({ code: 'ADMIN_REQUIRED' }, 403);
  }
  async dashboard(actor: User, input: AdminDashboardDto) {
    this.admin(actor);
    const isoDay = (date: Date) => date.toISOString().slice(0, 10);
    const parseIsoDay = (value?: string) => {
      if (!value) return null;
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) return null;
      return new Date(
        Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
      );
    };
    const todayUtc = (() => {
      const now = new Date();
      return new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
      );
    })();
    const parsedFrom = parseIsoDay(input.from);
    const parsedTo = parseIsoDay(input.to);
    const requestedDays = Math.min(Math.max(Number(input.days || 14), 1), 365);

    let endDay = parsedTo ?? todayUtc;
    let startDay =
      parsedFrom ??
      new Date(
        Date.UTC(
          endDay.getUTCFullYear(),
          endDay.getUTCMonth(),
          endDay.getUTCDate() - (requestedDays - 1),
        ),
      );
    if (startDay.getTime() > endDay.getTime()) {
      const tmp = startDay;
      startDay = endDay;
      endDay = tmp;
    }
    const rawSpan =
      Math.round((endDay.getTime() - startDay.getTime()) / 86_400_000) + 1;
    const days = Math.min(Math.max(rawSpan, 1), 366);
    if (rawSpan > 366) {
      startDay = new Date(
        Date.UTC(
          endDay.getUTCFullYear(),
          endDay.getUTCMonth(),
          endDay.getUTCDate() - 365,
        ),
      );
    }
    const endNextDay = new Date(
      Date.UTC(
        endDay.getUTCFullYear(),
        endDay.getUTCMonth(),
        endDay.getUTCDate() + 1,
      ),
    );
    const prevStartDay = new Date(
      Date.UTC(
        startDay.getUTCFullYear(),
        startDay.getUTCMonth(),
        startDay.getUTCDate() - days,
      ),
    );

    const startStr = isoDay(startDay);
    const endStr = isoDay(endDay);
    const endNextStr = isoDay(endNextDay);
    const prevStartStr = isoDay(prevStartDay);
    const rangeParams = [startStr, endNextStr, prevStartStr];

    const seriesQuery =
      days > 90
        ? this.db.query<
            {
              date: string;
              newUsers: number;
              messages: number;
              calls: number;
              games: number;
              revenue: string | number | null;
            }[]
          >(
            `WITH months AS (
              SELECT DATEFROMPARTS(YEAR(CAST(@0 AS DATE)), MONTH(CAST(@0 AS DATE)), 1) AS m_start
              UNION ALL
              SELECT DATEADD(month, 1, m_start)
              FROM months
              WHERE m_start < DATEFROMPARTS(YEAR(CAST(@1 AS DATE)), MONTH(CAST(@1 AS DATE)), 1)
            )
            SELECT
              CONVERT(NVARCHAR(7), m.m_start, 23) AS date,
              COALESCE((SELECT CAST(COUNT(*) AS INT) FROM users u WHERE u.created_at >= CAST(m.m_start AS DATETIMEOFFSET) AND u.created_at < CAST(DATEADD(month, 1, m.m_start) AS DATETIMEOFFSET)), 0) AS "newUsers",
              COALESCE((SELECT CAST(COUNT(*) AS INT) FROM messages msg WHERE msg.deleted_at IS NULL AND msg.created_at >= CAST(m.m_start AS DATETIMEOFFSET) AND msg.created_at < CAST(DATEADD(month, 1, m.m_start) AS DATETIMEOFFSET)), 0) AS messages,
              COALESCE((SELECT CAST(COUNT(*) AS INT) FROM calls c WHERE c.created_at >= CAST(m.m_start AS DATETIMEOFFSET) AND c.created_at < CAST(DATEADD(month, 1, m.m_start) AS DATETIMEOFFSET)), 0) AS calls,
              COALESCE((SELECT CAST(COUNT(*) AS INT) FROM game_sessions g WHERE g.created_at >= CAST(m.m_start AS DATETIMEOFFSET) AND g.created_at < CAST(DATEADD(month, 1, m.m_start) AS DATETIMEOFFSET)), 0) AS games,
              COALESCE((SELECT SUM(CAST(o.amount AS BIGINT)) FROM business_orders o WHERE o.transaction_id IS NOT NULL AND o.created_at >= CAST(m.m_start AS DATETIME2) AND o.created_at < CAST(DATEADD(month, 1, m.m_start) AS DATETIME2)), 0) AS revenue
            FROM months m
            ORDER BY m.m_start ASC
            OPTION (MAXRECURSION 24)`,
            [startStr, endStr],
          )
        : this.db.query<
            {
              date: string;
              newUsers: number;
              messages: number;
              calls: number;
              games: number;
              revenue: string | number | null;
            }[]
          >(
            `WITH days AS (
              SELECT CAST(@0 AS DATE) AS day
              UNION ALL
              SELECT DATEADD(day, 1, day)
              FROM days
              WHERE day < CAST(@1 AS DATE)
            )
            SELECT
              CONVERT(NVARCHAR(10), d.day, 23) AS date,
              COALESCE((SELECT CAST(COUNT(*) AS INT) FROM users u WHERE u.created_at >= CAST(d.day AS DATETIMEOFFSET) AND u.created_at < CAST(DATEADD(day, 1, d.day) AS DATETIMEOFFSET)), 0) AS "newUsers",
              COALESCE((SELECT CAST(COUNT(*) AS INT) FROM messages m WHERE m.deleted_at IS NULL AND m.created_at >= CAST(d.day AS DATETIMEOFFSET) AND m.created_at < CAST(DATEADD(day, 1, d.day) AS DATETIMEOFFSET)), 0) AS messages,
              COALESCE((SELECT CAST(COUNT(*) AS INT) FROM calls c WHERE c.created_at >= CAST(d.day AS DATETIMEOFFSET) AND c.created_at < CAST(DATEADD(day, 1, d.day) AS DATETIMEOFFSET)), 0) AS calls,
              COALESCE((SELECT CAST(COUNT(*) AS INT) FROM game_sessions g WHERE g.created_at >= CAST(d.day AS DATETIMEOFFSET) AND g.created_at < CAST(DATEADD(day, 1, d.day) AS DATETIMEOFFSET)), 0) AS games,
              COALESCE((SELECT SUM(CAST(o.amount AS BIGINT)) FROM business_orders o WHERE o.transaction_id IS NOT NULL AND o.created_at >= CAST(d.day AS DATETIME2) AND o.created_at < CAST(DATEADD(day, 1, d.day) AS DATETIME2)), 0) AS revenue
            FROM days d
            ORDER BY d.day ASC
            OPTION (MAXRECURSION 100)`,
            [startStr, endStr],
          );
    const [userRows, totalRows, seriesRows, breakdownRows] = await Promise.all([
      this.db.query<
        {
          total: number;
          active: number;
          blocked: number;
          deleted: number;
          admins: number;
          active24h?: number;
          active7d?: number;
          newPeriod?: number;
          newPreviousPeriod?: number;
        }[]
      >(
        `SELECT
          CAST(COUNT(*) AS INT) AS total,
          CAST(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS INT) AS active,
          CAST(SUM(CASE WHEN status = 'blocked' THEN 1 ELSE 0 END) AS INT) AS blocked,
          CAST(SUM(CASE WHEN status = 'deleted' THEN 1 ELSE 0 END) AS INT) AS deleted,
          CAST(SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END) AS INT) AS admins,
          CAST(SUM(CASE WHEN status = 'active' AND last_active_at >= DATEADD(hour, -24, SYSDATETIMEOFFSET()) THEN 1 ELSE 0 END) AS INT) AS "active24h",
          CAST(SUM(CASE WHEN status = 'active' AND last_active_at >= DATEADD(day, -7, SYSDATETIMEOFFSET()) THEN 1 ELSE 0 END) AS INT) AS "active7d",
          CAST(SUM(CASE WHEN created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET) THEN 1 ELSE 0 END) AS INT) AS "newPeriod",
          CAST(SUM(CASE WHEN created_at >= CAST(@2 AS DATETIMEOFFSET) AND created_at < CAST(@0 AS DATETIMEOFFSET) THEN 1 ELSE 0 END) AS INT) AS "newPreviousPeriod"
        FROM users`,
        rangeParams,
      ),
      this.db.query<
        {
          messagesToday: number;
          messagesPeriod: number;
          messagesPreviousPeriod?: number;
          callsPeriod: number;
          callsPreviousPeriod?: number;
          gamesPeriod: number;
          gamesPreviousPeriod?: number;
          groupsTotal: number;
          directConversationsTotal?: number;
          pendingReports: number;
          spamDetectedPeriod?: number;
          recalledMessagesPeriod?: number;
          uploadFilesTotal: number;
          uploadBytesTotal: string;
          revenuePeriod?: string | number | null;
          revenuePreviousPeriod?: string | number | null;
          revenueTotal?: string | number | null;
          paidOrdersPeriod?: number;
          activeBusinessSubscribers?: number;
        }[]
      >(
        `SELECT
          (SELECT CAST(COUNT(*) AS INT) FROM messages WHERE deleted_at IS NULL AND created_at >= CAST(CAST(SYSDATETIMEOFFSET() AS DATE) AS DATETIMEOFFSET)) AS "messagesToday",
          (SELECT CAST(COUNT(*) AS INT) FROM messages WHERE deleted_at IS NULL AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "messagesPeriod",
          (SELECT CAST(COUNT(*) AS INT) FROM messages WHERE deleted_at IS NULL AND created_at >= CAST(@2 AS DATETIMEOFFSET) AND created_at < CAST(@0 AS DATETIMEOFFSET)) AS "messagesPreviousPeriod",
          (SELECT CAST(COUNT(*) AS INT) FROM calls WHERE created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "callsPeriod",
          (SELECT CAST(COUNT(*) AS INT) FROM calls WHERE created_at >= CAST(@2 AS DATETIMEOFFSET) AND created_at < CAST(@0 AS DATETIMEOFFSET)) AS "callsPreviousPeriod",
          (SELECT CAST(COUNT(*) AS INT) FROM game_sessions WHERE created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "gamesPeriod",
          (SELECT CAST(COUNT(*) AS INT) FROM game_sessions WHERE created_at >= CAST(@2 AS DATETIMEOFFSET) AND created_at < CAST(@0 AS DATETIMEOFFSET)) AS "gamesPreviousPeriod",
          (SELECT CAST(COUNT(*) AS INT) FROM conversations WHERE type = 'group' AND deleted_at IS NULL) AS "groupsTotal",
          (SELECT CAST(COUNT(*) AS INT) FROM conversations WHERE type = 'direct' AND deleted_at IS NULL) AS "directConversationsTotal",
          (SELECT CAST(COUNT(*) AS INT) FROM reports WHERE status IN ('open', 'reviewing')) AS "pendingReports",
          (SELECT CAST(COUNT(*) AS INT) FROM messages WHERE spam_label = 1 AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "spamDetectedPeriod",
          (SELECT CAST(COUNT(*) AS INT) FROM messages WHERE deleted_at IS NOT NULL AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "recalledMessagesPeriod",
          (SELECT CAST(COUNT(*) AS INT) FROM attachments a LEFT JOIN messages m ON m.id = a.message_id WHERE a.status IN ('uploaded', 'attached') AND (a.message_id IS NULL OR m.deleted_at IS NULL)) AS "uploadFilesTotal",
          (SELECT CAST(COALESCE(SUM(a.size), 0) AS NVARCHAR(30)) FROM attachments a LEFT JOIN messages m ON m.id = a.message_id WHERE a.status IN ('uploaded', 'attached') AND (a.message_id IS NULL OR m.deleted_at IS NULL)) AS "uploadBytesTotal",
          (SELECT COALESCE(SUM(CAST(amount AS BIGINT)), 0) FROM business_orders WHERE transaction_id IS NOT NULL AND created_at >= CAST(@0 AS DATETIME2) AND created_at < CAST(@1 AS DATETIME2)) AS "revenuePeriod",
          (SELECT COALESCE(SUM(CAST(amount AS BIGINT)), 0) FROM business_orders WHERE transaction_id IS NOT NULL AND created_at >= CAST(@2 AS DATETIME2) AND created_at < CAST(@0 AS DATETIME2)) AS "revenuePreviousPeriod",
          (SELECT COALESCE(SUM(CAST(amount AS BIGINT)), 0) FROM business_orders WHERE transaction_id IS NOT NULL) AS "revenueTotal",
          (SELECT CAST(COUNT(*) AS INT) FROM business_orders WHERE transaction_id IS NOT NULL AND created_at >= CAST(@0 AS DATETIME2) AND created_at < CAST(@1 AS DATETIME2)) AS "paidOrdersPeriod",
          (SELECT CAST(COUNT(DISTINCT user_id) AS INT) FROM business_orders WHERE active_until > SYSUTCDATETIME()) AS "activeBusinessSubscribers"`,
        rangeParams,
      ),
      seriesQuery,
      this.db.query<
        {
          msgText?: number;
          msgImage?: number;
          msgFile?: number;
          msgVoice?: number;
          msgLocation?: number;
          msgCall?: number;
          callsAudio?: number;
          callsVideo?: number;
          callsCompleted?: number;
          callsMissedOrRejected?: number;
          callDurationSeconds?: number;
          callAiSummaries?: number;
          aiTotal?: number;
          aiCompleted?: number;
          aiChat?: number;
          aiSummary?: number;
          aiReplySuggestions?: number;
          reportsTotal?: number;
          reportsOpen?: number;
          reportsReviewing?: number;
          reportsResolved?: number;
          reportsDismissed?: number;
          reportsUser?: number;
          reportsMessage?: number;
          reportsAttachment?: number;
          reportsCall?: number;
          reportsConversation?: number;
        }[]
      >(
        `SELECT
          (SELECT CAST(COUNT(*) AS INT) FROM messages WHERE deleted_at IS NULL AND type = 'text' AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "msgText",
          (SELECT CAST(COUNT(*) AS INT) FROM messages WHERE deleted_at IS NULL AND type = 'image' AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "msgImage",
          (SELECT CAST(COUNT(*) AS INT) FROM messages WHERE deleted_at IS NULL AND type = 'file' AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "msgFile",
          (SELECT CAST(COUNT(*) AS INT) FROM messages WHERE deleted_at IS NULL AND type = 'voice' AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "msgVoice",
          (SELECT CAST(COUNT(*) AS INT) FROM messages WHERE deleted_at IS NULL AND type = 'location' AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "msgLocation",
          (SELECT CAST(COUNT(*) AS INT) FROM messages WHERE deleted_at IS NULL AND type = 'call' AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "msgCall",
          (SELECT CAST(COUNT(*) AS INT) FROM calls WHERE type = 'audio' AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "callsAudio",
          (SELECT CAST(COUNT(*) AS INT) FROM calls WHERE type = 'video' AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "callsVideo",
          (SELECT CAST(COUNT(*) AS INT) FROM calls WHERE status = 'ended' AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "callsCompleted",
          (SELECT CAST(COUNT(*) AS INT) FROM calls WHERE status IN ('missed', 'rejected', 'cancelled') AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "callsMissedOrRejected",
          (SELECT CAST(COALESCE(SUM(DATEDIFF(SECOND, started_at, ended_at)), 0) AS INT) FROM calls WHERE status = 'ended' AND started_at IS NOT NULL AND ended_at IS NOT NULL AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "callDurationSeconds",
          (SELECT CAST(COUNT(*) AS INT) FROM calls WHERE summary_enabled = 1 AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "callAiSummaries",
          (SELECT CAST(COUNT(*) AS INT) FROM ai_jobs WHERE created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "aiTotal",
          (SELECT CAST(COUNT(*) AS INT) FROM ai_jobs WHERE status = 'completed' AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "aiCompleted",
          (SELECT CAST(COUNT(*) AS INT) FROM ai_jobs WHERE kind = 'chat' AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "aiChat",
          (SELECT CAST(COUNT(*) AS INT) FROM ai_jobs WHERE kind = 'summary' AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "aiSummary",
          (SELECT CAST(COUNT(*) AS INT) FROM ai_jobs WHERE kind = 'reply_suggestions' AND created_at >= CAST(@0 AS DATETIMEOFFSET) AND created_at < CAST(@1 AS DATETIMEOFFSET)) AS "aiReplySuggestions",
          (SELECT CAST(COUNT(*) AS INT) FROM reports) AS "reportsTotal",
          (SELECT CAST(COUNT(*) AS INT) FROM reports WHERE status = 'open') AS "reportsOpen",
          (SELECT CAST(COUNT(*) AS INT) FROM reports WHERE status = 'reviewing') AS "reportsReviewing",
          (SELECT CAST(COUNT(*) AS INT) FROM reports WHERE status = 'resolved') AS "reportsResolved",
          (SELECT CAST(COUNT(*) AS INT) FROM reports WHERE status = 'dismissed') AS "reportsDismissed",
          (SELECT CAST(COUNT(*) AS INT) FROM reports WHERE target_type = 'user') AS "reportsUser",
          (SELECT CAST(COUNT(*) AS INT) FROM reports WHERE target_type = 'message') AS "reportsMessage",
          (SELECT CAST(COUNT(*) AS INT) FROM reports WHERE target_type = 'attachment') AS "reportsAttachment",
          (SELECT CAST(COUNT(*) AS INT) FROM reports WHERE target_type = 'call') AS "reportsCall",
          (SELECT CAST(COUNT(*) AS INT) FROM reports WHERE target_type = 'conversation') AS "reportsConversation"`,
        [startStr, endNextStr],
      ),
    ]);
    const u = userRows[0];
    const t = totalRows[0];
    const b = breakdownRows[0];
    return {
      days,
      users: {
        total: u?.total ?? 0,
        active: u?.active ?? 0,
        blocked: u?.blocked ?? 0,
        deleted: u?.deleted ?? 0,
        admins: u?.admins ?? 0,
        active24h: u?.active24h ?? 0,
        active7d: u?.active7d ?? 0,
        newPeriod: u?.newPeriod ?? 0,
        newPreviousPeriod: u?.newPreviousPeriod ?? 0,
      },
      totals: {
        messagesToday: t?.messagesToday ?? 0,
        messagesPeriod: t?.messagesPeriod ?? 0,
        messagesPreviousPeriod: t?.messagesPreviousPeriod ?? 0,
        callsPeriod: t?.callsPeriod ?? 0,
        callsPreviousPeriod: t?.callsPreviousPeriod ?? 0,
        gamesPeriod: t?.gamesPeriod ?? 0,
        gamesPreviousPeriod: t?.gamesPreviousPeriod ?? 0,
        groupsTotal: t?.groupsTotal ?? 0,
        directConversationsTotal: t?.directConversationsTotal ?? 0,
        pendingReports: t?.pendingReports ?? 0,
        spamDetectedPeriod: t?.spamDetectedPeriod ?? 0,
        recalledMessagesPeriod: t?.recalledMessagesPeriod ?? 0,
        uploadFilesTotal: t?.uploadFilesTotal ?? 0,
        uploadBytesTotal: t?.uploadBytesTotal ?? '0',
        revenuePeriod: Number(t?.revenuePeriod ?? 0),
        revenuePreviousPeriod: Number(t?.revenuePreviousPeriod ?? 0),
        revenueTotal: Number(t?.revenueTotal ?? 0),
        paidOrdersPeriod: Number(t?.paidOrdersPeriod ?? 0),
        activeBusinessSubscribers: Number(t?.activeBusinessSubscribers ?? 0),
      },
      series: seriesRows.map((row) => ({
        date: row.date,
        newUsers: row.newUsers,
        messages: row.messages,
        calls: row.calls,
        games: row.games,
        revenue: Number(row.revenue ?? 0),
      })),
      breakdown: {
        messageTypes: {
          text: b?.msgText ?? 0,
          image: b?.msgImage ?? 0,
          file: b?.msgFile ?? 0,
          voice: b?.msgVoice ?? 0,
          location: b?.msgLocation ?? 0,
          call: b?.msgCall ?? 0,
        },
        calls: {
          audio: b?.callsAudio ?? 0,
          video: b?.callsVideo ?? 0,
          completed: b?.callsCompleted ?? 0,
          missedOrRejected: b?.callsMissedOrRejected ?? 0,
          totalDurationSeconds: b?.callDurationSeconds ?? 0,
          aiSummaries: b?.callAiSummaries ?? 0,
        },
        aiJobs: {
          total: b?.aiTotal ?? 0,
          completed: b?.aiCompleted ?? 0,
          chat: b?.aiChat ?? 0,
          summary: b?.aiSummary ?? 0,
          replySuggestions: b?.aiReplySuggestions ?? 0,
        },
        reports: {
          total: b?.reportsTotal ?? 0,
          open: b?.reportsOpen ?? 0,
          reviewing: b?.reportsReviewing ?? 0,
          resolved: b?.reportsResolved ?? 0,
          dismissed: b?.reportsDismissed ?? 0,
          byTarget: {
            user: b?.reportsUser ?? 0,
            message: b?.reportsMessage ?? 0,
            attachment: b?.reportsAttachment ?? 0,
            call: b?.reportsCall ?? 0,
            conversation: b?.reportsConversation ?? 0,
          },
        },
      },
    };
  }
  async users(actor: User, input: AdminUsersDto) {
    this.admin(actor);
    const query = this.db
      .getRepository(User)
      .createQueryBuilder('user')
      .orderBy('user.id', 'ASC')
      .take(input.limit + 1);
    if (input.query)
      query.andWhere(
        "(user.displayName LIKE :term ESCAPE '\\' OR user.email LIKE :term ESCAPE '\\' OR CAST(user.id AS NVARCHAR(36)) LIKE :term ESCAPE '\\')",
        { term: `%${input.query.replace(/[\\%_]/g, '\\$&')}%` },
      );
    if (input.status)
      query.andWhere('user.status = :status', { status: input.status });
    if (input.role) query.andWhere('user.role = :role', { role: input.role });
    if (input.cursor)
      query.andWhere('user.id > :cursor', { cursor: input.cursor });
    return pageResult(
      (await query.getMany()).map((u) => ({
        id: u.id,
        displayName: u.displayName,
        email: u.email,
        role: u.role,
        status: u.status,
        lastActiveAt: u.lastActiveAt,
        createdAt: u.createdAt,
      })),
      input.limit,
    );
  }
  async userOverview(actor: User, userId: string) {
    this.admin(actor);
    const user = await this.db.getRepository(User).findOne({
      where: { id: userId },
      select: [
        'id',
        'email',
        'displayName',
        'role',
        'status',
        'lastActiveAt',
        'createdAt',
        'updatedAt',
      ],
    });
    if (!user) throw new HttpException({ code: 'USER_NOT_FOUND' }, 404);
    const [friends, conversations, uploadSummaryRows, recentUploads] =
      await Promise.all([
        this.db.query<
          {
            id: string;
            email: string;
            displayName: string;
            status: string;
            role: string;
            since: Date;
          }[]
        >(
          `SELECT TOP (50) u.id, u.email, u.display_name AS "displayName", u.status, u.role, f.created_at AS since
           FROM friendships f
           JOIN users u ON u.id = CASE WHEN f.requester_id = @0 THEN f.recipient_id ELSE f.requester_id END
           WHERE (f.requester_id = @0 OR f.recipient_id = @0) AND f.status = 'accepted'
           ORDER BY f.created_at DESC`,
          [userId],
        ),
        this.db.query<
          {
            id: string;
            type: 'direct' | 'group';
            title: string | null;
            lastMessageSequence: string;
            createdAt: Date;
            memberRole: string;
            joinedAt: Date;
            memberCount: number;
          }[]
        >(
          `SELECT TOP (50)
             c.id,
             c.type,
             c.title,
             CAST(c.last_message_sequence AS NVARCHAR(30)) AS "lastMessageSequence",
             c.created_at AS "createdAt",
             cm.role AS "memberRole",
             cmp.joined_at AS "joinedAt",
             (SELECT CAST(COUNT(*) AS INT) FROM conversation_member_periods p2 WHERE p2.conversation_id = c.id AND p2.left_at IS NULL) AS "memberCount"
           FROM conversation_member_periods cmp
           JOIN conversation_members cm ON cm.conversation_id = cmp.conversation_id AND cm.user_id = cmp.user_id
           JOIN conversations c ON c.id = cmp.conversation_id
           WHERE cmp.user_id = @0 AND cmp.left_at IS NULL AND c.deleted_at IS NULL
           ORDER BY c.updated_at DESC`,
          [userId],
        ),
        this.db.query<{ fileCount: number; totalBytes: string }[]>(
          `SELECT
             CAST(COUNT(*) AS INT) AS "fileCount",
             CAST(COALESCE(SUM(a.size), 0) AS NVARCHAR(30)) AS "totalBytes"
           FROM attachments a
           LEFT JOIN messages m ON m.id = a.message_id
           WHERE a.uploader_id = @0
             AND a.status IN ('uploaded', 'attached')
             AND (a.message_id IS NULL OR m.deleted_at IS NULL)`,
          [userId],
        ),
        this.db.query<
          {
            id: string;
            fileName: string;
            mimeType: string;
            size: string;
            status: string;
            messageId: string | null;
            createdAt: Date;
          }[]
        >(
          `SELECT TOP (20)
             a.id,
             a.file_name AS "fileName",
             a.mime_type AS "mimeType",
             CAST(a.size AS NVARCHAR(30)) AS size,
             a.status,
             a.message_id AS "messageId",
             a.created_at AS "createdAt"
           FROM attachments a
           LEFT JOIN messages m ON m.id = a.message_id
           WHERE a.uploader_id = @0
             AND a.status IN ('uploaded', 'attached')
             AND (a.message_id IS NULL OR m.deleted_at IS NULL)
           ORDER BY a.created_at DESC`,
          [userId],
        ),
      ]);
    return {
      user,
      friends,
      conversations,
      uploads: {
        fileCount: uploadSummaryRows[0]?.fileCount ?? 0,
        totalBytes: uploadSummaryRows[0]?.totalBytes ?? '0',
        recent: recentUploads.map((item) => ({
          ...item,
          fileName: decryptMessageText(item.fileName),
        })),
      },
    };
  }
  async status(
    actor: User,
    userId: string,
    status: 'active' | 'blocked' | 'deleted',
  ) {
    this.admin(actor);
    if (actor.id === userId)
      throw new HttpException({ code: 'CANNOT_BLOCK_SELF' }, 403);
    const result = await this.db.transaction(async (manager) => {
      // Match refresh/password-change ordering: session locks precede user lock.
      await manager
        .getRepository(Session)
        .createQueryBuilder('s')
        .where('s.userId = :userId AND s.revokedAt IS NULL', { userId })
        .orderBy('s.id', 'ASC')
        .setLock('pessimistic_write')
        .getMany();
      const user = await manager.getRepository(User).findOne({
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) throw new HttpException({ code: 'USER_NOT_FOUND' }, 404);
      if (user.role === 'admin' && status !== 'active')
        throw new HttpException({ code: 'ADMIN_ACCOUNT_PROTECTED' }, 403);
      if (user.status === 'deleted' && status === 'blocked')
        throw new HttpException({ code: 'USER_UNAVAILABLE' }, 409);
      if (status !== 'active') {
        await manager
          .getRepository(Session)
          .createQueryBuilder()
          .update()
          .set({
            revokedAt: () =>
              'CASE WHEN SYSDATETIMEOFFSET() > created_at THEN SYSDATETIMEOFFSET() ELSE created_at END',
          })
          .where({ userId, revokedAt: IsNull() })
          .execute();
        if (typeof manager.query === 'function') {
          await manager.query(
            `UPDATE call_participants
             SET status = CASE WHEN status = 'joined' THEN 'left' ELSE 'rejected' END,
                 left_at = CASE
                   WHEN status = 'joined' THEN CASE
                     WHEN SYSDATETIMEOFFSET() >= joined_at THEN SYSDATETIMEOFFSET()
                     ELSE joined_at
                   END
                   ELSE NULL
                 END,
                 updated_at = SYSDATETIMEOFFSET()
             WHERE user_id = @0 AND status IN ('invited', 'accepted', 'joined')`,
            [userId],
          );
          await manager.query(
            `UPDATE calls
             SET status = CASE WHEN status = 'ringing' THEN 'cancelled' ELSE 'ended' END,
                 ended_at = COALESCE(
                   ended_at,
                   CASE
                     WHEN started_at IS NOT NULL AND SYSDATETIMEOFFSET() < started_at THEN started_at
                     WHEN SYSDATETIMEOFFSET() < created_at THEN created_at
                     ELSE SYSDATETIMEOFFSET()
                   END
                 ),
                 updated_at = SYSDATETIMEOFFSET()
             WHERE status IN ('ringing', 'active')
               AND (
                 initiator_id = @0
                 OR NOT EXISTS (
                   SELECT 1 FROM call_participants cp
                   WHERE cp.call_id = calls.id AND cp.status IN ('accepted', 'joined')
                 )
               )`,
            [userId],
          );
        }
      }
      await manager.getRepository(User).update(userId, { status });
      await manager.getRepository(AuditLog).insert({
        actorId: actor.id,
        action: `user.${status}`,
        targetType: 'user',
        targetId: userId,
        metadata: { previousStatus: user.status },
      });
      return { id: userId, status };
    });
    this.events.accessChanged(
      userId,
      status === 'active' ? 'active' : 'blocked',
    );
    return result;
  }
  async role(actor: User, userId: string, role: 'user' | 'admin') {
    this.admin(actor);
    if (actor.id === userId && role !== 'admin')
      throw new HttpException({ code: 'CANNOT_CHANGE_SELF_ROLE' }, 403);
    return this.db.transaction(async (manager) => {
      const user = await manager.getRepository(User).findOne({
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) throw new HttpException({ code: 'USER_NOT_FOUND' }, 404);
      if (user.status !== 'active' && role === 'admin')
        throw new HttpException({ code: 'USER_UNAVAILABLE' }, 409);
      const previousRole = user.role;
      await manager.getRepository(User).update(userId, { role });
      await manager.getRepository(AuditLog).insert({
        actorId: actor.id,
        action: 'user.role_updated',
        targetType: 'user',
        targetId: userId,
        metadata: { previousRole, role },
      });
      return {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        role,
        status: user.status,
      };
    });
  }
  async deleteContent(
    actor: User,
    targetType: 'message' | 'attachment',
    targetId: string,
  ) {
    this.admin(actor);
    if (targetType !== 'message' && targetType !== 'attachment')
      throw new HttpException({ code: 'INVALID_CONTENT_TARGET' }, 400);
    const tx = await this.db.transaction(async (manager) => {
      let deletedMessage: {
        id: string;
        conversationId: string;
        senderId: string;
        clientMessageId: string;
        sequence: string;
        type: string;
        createdAt: Date;
        editedAt: Date | null;
        deletedAt: Date;
      } | null = null;
      const objectKeysToRemove: string[] = [];
      let metadata: Record<string, unknown>;
      if (targetType === 'message') {
        const rows = await manager.query<
          {
            id: string;
            conversationId: string;
            senderId: string;
            clientMessageId: string;
            sequence: string;
            type: string;
            createdAt: Date;
            editedAt: Date | null;
            deletedAt: Date;
          }[]
        >(
          `UPDATE messages
           SET deleted_at = COALESCE(
             deleted_at,
             CASE WHEN SYSDATETIMEOFFSET() > DATEADD(millisecond, 1, COALESCE(edited_at, created_at))
               THEN SYSDATETIMEOFFSET()
               ELSE DATEADD(millisecond, 1, COALESCE(edited_at, created_at))
             END
           )
           OUTPUT
             INSERTED.id,
             INSERTED.conversation_id AS "conversationId",
             INSERTED.sender_id AS "senderId",
             INSERTED.client_message_id AS "clientMessageId",
             CAST(INSERTED.sequence AS NVARCHAR(30)) AS sequence,
             INSERTED.type,
             INSERTED.created_at AS "createdAt",
             INSERTED.edited_at AS "editedAt",
             INSERTED.deleted_at AS "deletedAt"
           WHERE id = @0`,
          [targetId],
        );
        const msg = rows[0];
        if (!msg) throw new HttpException({ code: 'MESSAGE_NOT_FOUND' }, 404);
        deletedMessage = msg;
        await manager.query('DELETE FROM message_pins WHERE message_id = @0', [
          targetId,
        ]);
        const attached = await manager.query<{ objectKey: string }[]>(
          `UPDATE attachments
           SET status = 'rejected', message_id = NULL, updated_at = SYSDATETIMEOFFSET()
           OUTPUT DELETED.object_key AS "objectKey"
           WHERE message_id = @0 AND status = 'attached'`,
          [targetId],
        );
        for (const item of attached) objectKeysToRemove.push(item.objectKey);
        metadata = {
          conversationId: msg.conversationId,
          senderId: msg.senderId,
          type: msg.type,
        };
      } else {
        const attRows = await manager.query<
          {
            id: string;
            conversationId: string;
            uploaderId: string;
            messageId: string | null;
            objectKey: string;
            status: string;
            fileName: string;
          }[]
        >(
          `SELECT
             id,
             conversation_id AS "conversationId",
             uploader_id AS "uploaderId",
             message_id AS "messageId",
             object_key AS "objectKey",
             status,
             file_name AS "fileName"
           FROM attachments WITH (UPDLOCK, ROWLOCK)
           WHERE id = @0`,
          [targetId],
        );
        const att = attRows[0];
        if (!att)
          throw new HttpException({ code: 'ATTACHMENT_NOT_FOUND' }, 404);
        if (att.messageId) {
          const msgRows = await manager.query<
            {
              id: string;
              conversationId: string;
              senderId: string;
              clientMessageId: string;
              sequence: string;
              type: string;
              createdAt: Date;
              editedAt: Date | null;
              deletedAt: Date;
            }[]
          >(
            `UPDATE messages
             SET deleted_at = COALESCE(
               deleted_at,
               CASE WHEN SYSDATETIMEOFFSET() > DATEADD(millisecond, 1, COALESCE(edited_at, created_at))
                 THEN SYSDATETIMEOFFSET()
                 ELSE DATEADD(millisecond, 1, COALESCE(edited_at, created_at))
               END
             )
             OUTPUT
               INSERTED.id,
               INSERTED.conversation_id AS "conversationId",
               INSERTED.sender_id AS "senderId",
               INSERTED.client_message_id AS "clientMessageId",
               CAST(INSERTED.sequence AS NVARCHAR(30)) AS sequence,
               INSERTED.type,
               INSERTED.created_at AS "createdAt",
               INSERTED.edited_at AS "editedAt",
               INSERTED.deleted_at AS "deletedAt"
             WHERE id = @0`,
            [att.messageId],
          );
          deletedMessage = msgRows[0] ?? null;
          await manager.query(
            'DELETE FROM message_pins WHERE message_id = @0',
            [att.messageId],
          );
          await manager.query(
            `UPDATE attachments SET status = 'rejected', message_id = NULL, updated_at = SYSDATETIMEOFFSET() WHERE id = @0`,
            [targetId],
          );
        } else if (att.status === 'pending' || att.status === 'uploaded') {
          await manager.query(
            `UPDATE attachments SET status = 'rejected' WHERE id = @0`,
            [targetId],
          );
        }
        objectKeysToRemove.push(att.objectKey);
        metadata = {
          conversationId: att.conversationId,
          uploaderId: att.uploaderId,
          messageId: att.messageId,
          fileName: decryptMessageText(att.fileName),
        };
      }
      await manager.query(
        'INSERT INTO audit_logs (actor_id, action, target_type, target_id, metadata) VALUES (@0, @1, @2, @3, @4)',
        [
          actor.id,
          'content.deleted',
          targetType,
          targetId,
          JSON.stringify(metadata),
        ],
      );
      return { deletedMessage, objectKeysToRemove };
    });
    for (const key of tx.objectKeysToRemove)
      await this.files?.remove(key).catch(() => undefined);
    if (tx.deletedMessage)
      this.events.publish({
        name: 'message:deleted',
        conversationId: tx.deletedMessage.conversationId,
        messageId: tx.deletedMessage.id,
        payload: {
          ...tx.deletedMessage,
          body: null,
          content: null,
          spam: null,
        },
      });
    return { deleted: true, targetType, targetId };
  }
  async auditLogs(actor: User, input: AdminAuditLogsDto) {
    this.admin(actor);
    const repo = this.db.getRepository(AuditLog);
    const query = repo
      .createQueryBuilder('log')
      .addSelect('log.metadata')
      .orderBy('log.createdAt', 'DESC')
      .addOrderBy('log.id', 'DESC')
      .take(input.limit + 1);
    if (input.actorId)
      query.andWhere('log.actorId = :actorId', { actorId: input.actorId });
    if (input.targetType)
      query.andWhere('log.targetType = :targetType', {
        targetType: input.targetType,
      });
    if (input.targetId)
      query.andWhere('log.targetId = :targetId', { targetId: input.targetId });
    if (input.action)
      query.andWhere("log.action LIKE :action ESCAPE '\\'", {
        action: `%${input.action.replace(/[\\%_]/g, '\\$&')}%`,
      });
    if (input.from)
      query.andWhere('log.createdAt >= :from', { from: new Date(input.from) });
    if (input.to) {
      const toDate = /^\d{4}-\d{2}-\d{2}$/.test(input.to)
        ? new Date(`${input.to}T23:59:59.999Z`)
        : new Date(input.to);
      query.andWhere('log.createdAt <= :to', { to: toDate });
    }
    if (input.cursor) {
      const cursorRow = await repo.findOneBy({ id: input.cursor });
      if (!cursorRow) throw new HttpException({ code: 'INVALID_CURSOR' }, 400);
      query.andWhere(
        '(log.createdAt < :cursorCreatedAt OR (log.createdAt = :cursorCreatedAt AND log.id < :cursor))',
        { cursorCreatedAt: cursorRow.createdAt, cursor: cursorRow.id },
      );
    }
    const rows = await query.getMany();
    const actorIds = [
      ...new Set(rows.map((r) => r.actorId).filter((id): id is string => !!id)),
    ];
    const actors = actorIds.length
      ? await this.db.getRepository(User).find({
          where: { id: In(actorIds) },
          select: ['id', 'email', 'displayName'],
        })
      : [];
    const actorMap = new Map(actors.map((u) => [u.id.toLowerCase(), u]));
    return pageResult(
      rows.map((log) => ({
        id: log.id,
        actorId: log.actorId,
        actor: log.actorId
          ? (actorMap.get(log.actorId.toLowerCase()) ?? null)
          : null,
        action: log.action,
        targetType: log.targetType,
        targetId: log.targetId,
        requestId: log.requestId,
        metadata: log.metadata ?? {},
        createdAt: log.createdAt,
      })),
      input.limit,
    );
  }
  async exportUserLog(actor: User, userId: string) {
    this.admin(actor);
    const user = await this.db.getRepository(User).findOne({
      where: { id: userId },
      select: [
        'id',
        'email',
        'displayName',
        'role',
        'status',
        'lastActiveAt',
        'createdAt',
        'updatedAt',
      ],
    });
    if (!user) throw new HttpException({ code: 'USER_NOT_FOUND' }, 404);
    const [sessions, friends, conversations, uploads, reports, rawAuditLogs] =
      await Promise.all([
        this.db.query<
          {
            id: string;
            deviceName: string | null;
            createdAt: Date;
            expiresAt: Date;
            revokedAt: Date | null;
          }[]
        >(
          `SELECT TOP (50) id, device_name AS "deviceName", created_at AS "createdAt", expires_at AS "expiresAt", revoked_at AS "revokedAt"
           FROM sessions
           WHERE user_id = @0
           ORDER BY created_at DESC`,
          [userId],
        ),
        this.db.query<
          {
            id: string;
            requesterId: string;
            recipientId: string;
            status: string;
            createdAt: Date;
          }[]
        >(
          `SELECT TOP (100) id, requester_id AS "requesterId", recipient_id AS "recipientId", status, created_at AS "createdAt"
           FROM friendships
           WHERE requester_id = @0 OR recipient_id = @0
           ORDER BY created_at DESC`,
          [userId],
        ),
        this.db.query<
          {
            conversationId: string;
            type: string;
            title: string | null;
            memberRole: string;
            joinedAt: Date;
            leftAt: Date | null;
          }[]
        >(
          `SELECT TOP (100)
             cmp.conversation_id AS "conversationId",
             c.type,
             c.title,
             COALESCE(cm.role, 'member') AS "memberRole",
             cmp.joined_at AS "joinedAt",
             cmp.left_at AS "leftAt"
           FROM conversation_member_periods cmp
           JOIN conversations c ON c.id = cmp.conversation_id
           LEFT JOIN conversation_members cm ON cm.conversation_id = cmp.conversation_id AND cm.user_id = cmp.user_id
           WHERE cmp.user_id = @0
           ORDER BY cmp.joined_at DESC`,
          [userId],
        ),
        this.db.query<
          {
            id: string;
            conversationId: string;
            fileName: string;
            mimeType: string;
            size: string;
            status: string;
            createdAt: Date;
          }[]
        >(
          `SELECT TOP (100)
             id,
             conversation_id AS "conversationId",
             file_name AS "fileName",
             mime_type AS "mimeType",
             CAST(size AS NVARCHAR(30)) AS size,
             status,
             created_at AS "createdAt"
           FROM attachments
           WHERE uploader_id = @0
           ORDER BY created_at DESC`,
          [userId],
        ),
        this.db.query<
          {
            id: string;
            reporterId: string;
            reportedUserId: string | null;
            targetType: string;
            targetId: string;
            reason: string;
            status: string;
            resolution: string | null;
            createdAt: Date;
            reviewedAt: Date | null;
          }[]
        >(
          `SELECT TOP (100)
             id,
             reporter_id AS "reporterId",
             reported_user_id AS "reportedUserId",
             target_type AS "targetType",
             target_id AS "targetId",
             reason,
             status,
             resolution,
             created_at AS "createdAt",
             reviewed_at AS "reviewedAt"
           FROM reports
           WHERE reporter_id = @0 OR reported_user_id = @0 OR (ISJSON(snapshot) = 1 AND JSON_VALUE(snapshot, '$.senderId') = CAST(@0 AS NVARCHAR(36)))
           ORDER BY created_at DESC`,
          [userId],
        ),
        this.db.query<
          {
            id: string;
            actorId: string | null;
            action: string;
            targetType: string | null;
            targetId: string | null;
            metadata: string | Record<string, unknown>;
            createdAt: Date;
          }[]
        >(
          `SELECT TOP (200)
             id,
             actor_id AS "actorId",
             action,
             target_type AS "targetType",
             target_id AS "targetId",
             metadata,
             created_at AS "createdAt"
           FROM audit_logs
           WHERE actor_id = @0 OR (target_type = 'user' AND target_id = @0)
           ORDER BY created_at DESC`,
          [userId],
        ),
      ]);
    const auditLogs = rawAuditLogs.map((item) => {
      let metadata: Record<string, unknown> = {};
      if (typeof item.metadata === 'string') {
        try {
          metadata = JSON.parse(item.metadata) as Record<string, unknown>;
        } catch {
          metadata = {};
        }
      } else if (item.metadata && typeof item.metadata === 'object') {
        metadata = item.metadata;
      }
      return { ...item, metadata };
    });
    await this.db.getRepository(AuditLog).insert({
      actorId: actor.id,
      action: 'compliance.user_export',
      targetType: 'user',
      targetId: userId,
      metadata: {
        sessionsCount: sessions.length,
        auditLogsCount: auditLogs.length,
      },
    });
    return {
      exportedAt: new Date().toISOString(),
      exportedBy: { id: actor.id, email: actor.email },
      user,
      sessions,
      friends,
      conversations,
      uploads: uploads.map((item) => ({
        ...item,
        fileName: decryptMessageText(item.fileName),
      })),
      reports,
      auditLogs,
    };
  }
  async applyRetention(actor: User, input: RetentionPolicyDto) {
    this.admin(actor);
    const result = await this.db.transaction(async (manager) => {
      let deletedMessages: number;
      let expiredAttachments = 0;
      const objectKeysToRemove: string[] = [];
      if (input.scope === 'attachments' || input.scope === 'both') {
        const unattached = await manager.query<{ objectKey: string }[]>(
          `UPDATE attachments
           SET status = 'expired'
           OUTPUT INSERTED.object_key AS "objectKey"
           WHERE status IN ('pending', 'uploaded')
             AND message_id IS NULL
             AND created_at < DATEADD(day, -@0, SYSDATETIMEOFFSET())`,
          [input.days],
        );
        for (const row of unattached) objectKeysToRemove.push(row.objectKey);
        expiredAttachments += unattached.length;
      }
      if (input.scope === 'messages' || input.scope === 'both') {
        const deletedRows = await manager.query<{ id: string; type: string }[]>(
          `UPDATE messages
           SET deleted_at = CASE WHEN SYSDATETIMEOFFSET() > created_at THEN SYSDATETIMEOFFSET() ELSE created_at END
           OUTPUT INSERTED.id, INSERTED.type
           WHERE deleted_at IS NULL
             AND created_at < DATEADD(day, -@0, SYSDATETIMEOFFSET())`,
          [input.days],
        );
        deletedMessages = deletedRows.length;
        if (deletedRows.length) {
          await manager.query(
            `DELETE FROM message_pins WHERE message_id IN (SELECT CAST([value] AS UNIQUEIDENTIFIER) FROM OPENJSON(@0))`,
            [JSON.stringify(deletedRows.map((r) => r.id))],
          );
        }
        if (input.scope === 'both' && deletedRows.length) {
          const mediaIds = deletedRows
            .filter((r) => ['image', 'file', 'voice'].includes(r.type))
            .map((r) => r.id);
          if (mediaIds.length) {
            const attached = await manager.query<{ objectKey: string }[]>(
              `UPDATE attachments
               SET status = 'expired', message_id = NULL, updated_at = SYSDATETIMEOFFSET()
               OUTPUT DELETED.object_key AS "objectKey"
               WHERE status = 'attached' AND message_id IN (SELECT CAST([value] AS UNIQUEIDENTIFIER) FROM OPENJSON(@0))`,
              [JSON.stringify(mediaIds)],
            );
            for (const row of attached) objectKeysToRemove.push(row.objectKey);
            expiredAttachments += attached.length;
          }
        }
      } else {
        const mediaRows = await manager.query<
          {
            messageId: string;
            objectKey: string;
          }[]
        >(
          `SELECT m.id AS "messageId", a.object_key AS "objectKey"
           FROM messages m
           JOIN attachments a ON a.message_id = m.id
           WHERE a.status = 'attached'
             AND m.deleted_at IS NULL
             AND m.type IN ('image', 'file', 'voice')
             AND a.created_at < DATEADD(day, -@0, SYSDATETIMEOFFSET())`,
          [input.days],
        );
        const deletedMediaMessageIds = [
          ...new Set(mediaRows.map((row) => row.messageId)),
        ];
        deletedMessages = deletedMediaMessageIds.length;
        if (deletedMediaMessageIds.length) {
          const idsJson = JSON.stringify(deletedMediaMessageIds);
          await manager.query(
            `UPDATE messages
             SET deleted_at = CASE WHEN SYSDATETIMEOFFSET() > created_at THEN SYSDATETIMEOFFSET() ELSE created_at END
             WHERE deleted_at IS NULL AND id IN (SELECT CAST([value] AS UNIQUEIDENTIFIER) FROM OPENJSON(@0))`,
            [idsJson],
          );
          await manager.query(
            `DELETE FROM message_pins WHERE message_id IN (SELECT CAST([value] AS UNIQUEIDENTIFIER) FROM OPENJSON(@0))`,
            [idsJson],
          );
          await manager.query(
            `UPDATE attachments
             SET status = 'expired', message_id = NULL, updated_at = SYSDATETIMEOFFSET()
             WHERE status = 'attached' AND message_id IN (SELECT CAST([value] AS UNIQUEIDENTIFIER) FROM OPENJSON(@0))`,
            [idsJson],
          );
        }
        for (const row of mediaRows) objectKeysToRemove.push(row.objectKey);
        expiredAttachments += mediaRows.length;
      }
      await manager.getRepository(AuditLog).insert({
        actorId: actor.id,
        action: 'compliance.retention',
        targetType: null,
        targetId: null,
        metadata: {
          days: input.days,
          scope: input.scope,
          deletedMessages,
          expiredAttachments,
        },
      });
      return {
        days: input.days,
        scope: input.scope,
        deletedMessages,
        expiredAttachments,
        executedAt: new Date().toISOString(),
        objectKeysToRemove,
      };
    });
    for (const key of result.objectKeysToRemove)
      await this.files?.remove(key).catch(() => undefined);
    return {
      days: result.days,
      scope: result.scope,
      deletedMessages: result.deletedMessages,
      expiredAttachments: result.expiredAttachments,
      executedAt: result.executedAt,
    };
  }
  async sessions(userId: string, currentId: string) {
    const rows = await this.db.getRepository(Session).find({
      where: { userId, revokedAt: IsNull(), expiresAt: MoreThan(new Date()) },
      order: { createdAt: 'DESC' },
    });

    const lastUsedMap = new Map<string, Date>();
    if (rows.length > 0 && typeof this.db.query === 'function') {
      const ids = rows.map((r) => r.id.toLowerCase());
      const activityRows = await this.db.query<
        { sessionId: string; lastUsedAt: Date | string }[]
      >(
        `SELECT
           LOWER(CAST(session_id AS NVARCHAR(36))) AS "sessionId",
           MAX(created_at) AS "lastUsedAt"
         FROM session_refresh_tokens
         WHERE session_id IN (${ids.map((_, i) => `@${i}`).join(', ')})
         GROUP BY session_id`,
        ids,
      );
      if (Array.isArray(activityRows)) {
        for (const r of activityRows) {
          if (r && typeof r.sessionId === 'string' && r.lastUsedAt) {
            const parsed = new Date(r.lastUsedAt);
            if (!Number.isNaN(parsed.getTime())) {
              lastUsedMap.set(r.sessionId.toLowerCase(), parsed);
            }
          }
        }
      }
    }

    const now = new Date();
    const items = rows.map((s) => {
      const current = s.id.toLowerCase() === currentId.toLowerCase();
      const createdTime = new Date(s.createdAt).getTime();
      const refreshedAt = lastUsedMap.get(s.id.toLowerCase());
      const lastUsedAt = current
        ? now
        : refreshedAt && refreshedAt.getTime() > createdTime
          ? refreshedAt
          : s.createdAt;
      return {
        id: s.id,
        deviceName: s.deviceName,
        createdAt: s.createdAt,
        lastUsedAt,
        expiresAt: s.expiresAt,
        current,
      };
    });

    items.sort((a, b) => {
      if (a.current !== b.current) return a.current ? -1 : 1;
      const diff =
        new Date(b.lastUsedAt).getTime() - new Date(a.lastUsedAt).getTime();
      if (diff !== 0) return diff;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    return { items };
  }

  async revoke(userId: string, id: string) {
    const repo = this.db.getRepository(Session);
    if (!(await repo.existsBy({ id, userId })))
      throw new HttpException({ code: 'SESSION_NOT_FOUND' }, 404);
    await repo
      .createQueryBuilder()
      .update()
      .set({
        revokedAt: () =>
          'CASE WHEN SYSDATETIMEOFFSET() > created_at THEN SYSDATETIMEOFFSET() ELSE created_at END',
      })
      .where({ id, userId, revokedAt: IsNull() })
      .execute();
    this.events.accessChanged(userId);
    return { success: true };
  }

  async revokeOtherSessions(userId: string, currentId: string) {
    const result = await this.db
      .getRepository(Session)
      .createQueryBuilder()
      .update()
      .set({
        revokedAt: () =>
          'CASE WHEN SYSDATETIMEOFFSET() > created_at THEN SYSDATETIMEOFFSET() ELSE created_at END',
      })
      .where('user_id = :userId AND id <> :currentId AND revoked_at IS NULL', {
        userId,
        currentId,
      })
      .execute();
    const revokedCount = Number(result.affected ?? 0);
    if (revokedCount > 0) {
      this.events.accessChanged(userId);
    }
    return { success: true, revokedCount };
  }

  async businessOrders(actor: User, input: AdminBusinessOrdersDto) {
    this.admin(actor);
    await cleanupExpiredPendingOrders(this.db);
    const limit = Math.min(Math.max(Number(input.limit || 100), 1), 200);
    const where: string[] = [];
    const params: unknown[] = [];

    if (input.status === 'paid') where.push('o.transaction_id IS NOT NULL');
    else if (input.status === 'pending') where.push('o.transaction_id IS NULL');

    if (input.plan === 'lite') {
      where.push("LEFT(o.plan_id, 4) <> 'pro_'");
    } else if (input.plan === 'pro') {
      where.push("LEFT(o.plan_id, 4) = 'pro_'");
    } else if (input.plan === 'monthly') {
      where.push("o.plan_id IN ('monthly', 'lite_monthly', 'pro_monthly')");
    } else if (input.plan === 'yearly') {
      where.push("o.plan_id IN ('yearly', 'lite_yearly', 'pro_yearly')");
    } else if (
      input.plan === 'lite_monthly' ||
      input.plan === 'lite_yearly' ||
      input.plan === 'pro_monthly' ||
      input.plan === 'pro_yearly'
    ) {
      if (input.plan === 'lite_monthly') {
        where.push("o.plan_id IN ('lite_monthly', 'monthly')");
      } else if (input.plan === 'lite_yearly') {
        where.push("o.plan_id IN ('lite_yearly', 'yearly')");
      } else {
        where.push(`o.plan_id = @${params.length}`);
        params.push(input.plan);
      }
    }

    if (input.query) {
      const escaped = input.query.replace(/[\\%_]/g, '\\$&');
      const idx = params.length;
      where.push(
        `(o.code LIKE @${idx} ESCAPE '\\' OR u.display_name LIKE @${idx} ESCAPE '\\' OR u.email LIKE @${idx} ESCAPE '\\' OR ISNULL(o.transaction_id, '') LIKE @${idx} ESCAPE '\\')`,
      );
      params.push(`%${escaped}%`);
    }

    if (input.from) {
      const fromDate = new Date(input.from);
      if (!Number.isNaN(fromDate.getTime())) {
        where.push(`o.created_at >= @${params.length}`);
        params.push(fromDate);
      }
    }

    if (input.to) {
      const toDate = new Date(input.to);
      if (!Number.isNaN(toDate.getTime())) {
        where.push(`o.created_at <= @${params.length}`);
        params.push(toDate);
      }
    }

    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const filterParams = [...params];
    const limitIdx = params.length;
    const orderParams = [...params, limit];

    const [summaryRows, planBreakdownRows, filteredSummaryRows, orderRows] =
      await Promise.all([
        this.db.query<
          {
            totalRevenue: string | number | null;
            paidOrders: number;
            pendingOrders: number;
            activeSubscribers: number;
            activeProSubscribers: number;
            monthlyRevenue: string | number | null;
            yearlyRevenue: string | number | null;
            monthlyPaid: number;
            yearlyPaid: number;
            liteRevenue: string | number | null;
            proRevenue: string | number | null;
            litePaid: number;
            proPaid: number;
          }[]
        >(
          `SELECT
            COALESCE(SUM(CASE WHEN transaction_id IS NOT NULL THEN CAST(amount AS BIGINT) ELSE 0 END), 0) AS totalRevenue,
            SUM(CASE WHEN transaction_id IS NOT NULL THEN 1 ELSE 0 END) AS paidOrders,
            SUM(CASE WHEN transaction_id IS NULL THEN 1 ELSE 0 END) AS pendingOrders,
            COUNT(DISTINCT CASE WHEN active_until > SYSUTCDATETIME() THEN user_id END) AS activeSubscribers,
            COUNT(DISTINCT CASE WHEN active_until > SYSUTCDATETIME() AND LEFT(plan_id, 4) = 'pro_' THEN user_id END) AS activeProSubscribers,
            COALESCE(SUM(CASE WHEN transaction_id IS NOT NULL AND plan_id IN ('monthly', 'lite_monthly', 'pro_monthly') THEN CAST(amount AS BIGINT) ELSE 0 END), 0) AS monthlyRevenue,
            COALESCE(SUM(CASE WHEN transaction_id IS NOT NULL AND plan_id IN ('yearly', 'lite_yearly', 'pro_yearly') THEN CAST(amount AS BIGINT) ELSE 0 END), 0) AS yearlyRevenue,
            SUM(CASE WHEN transaction_id IS NOT NULL AND plan_id IN ('monthly', 'lite_monthly', 'pro_monthly') THEN 1 ELSE 0 END) AS monthlyPaid,
            SUM(CASE WHEN transaction_id IS NOT NULL AND plan_id IN ('yearly', 'lite_yearly', 'pro_yearly') THEN 1 ELSE 0 END) AS yearlyPaid,
            COALESCE(SUM(CASE WHEN transaction_id IS NOT NULL AND LEFT(plan_id, 4) <> 'pro_' THEN CAST(amount AS BIGINT) ELSE 0 END), 0) AS liteRevenue,
            COALESCE(SUM(CASE WHEN transaction_id IS NOT NULL AND LEFT(plan_id, 4) = 'pro_' THEN CAST(amount AS BIGINT) ELSE 0 END), 0) AS proRevenue,
            SUM(CASE WHEN transaction_id IS NOT NULL AND LEFT(plan_id, 4) <> 'pro_' THEN 1 ELSE 0 END) AS litePaid,
            SUM(CASE WHEN transaction_id IS NOT NULL AND LEFT(plan_id, 4) = 'pro_' THEN 1 ELSE 0 END) AS proPaid
          FROM business_orders`,
        ),
        this.db.query<
          {
            planId:
              'pro_yearly' | 'pro_monthly' | 'lite_yearly' | 'lite_monthly';
            revenue: string | number | null;
            paidOrders: number;
            pendingOrders: number;
            activeSubscribers: number;
          }[]
        >(
          `SELECT
            CASE
              WHEN plan_id = 'monthly' THEN 'lite_monthly'
              WHEN plan_id = 'yearly' THEN 'lite_yearly'
              ELSE plan_id
            END AS planId,
            COALESCE(SUM(CASE WHEN transaction_id IS NOT NULL THEN CAST(amount AS BIGINT) ELSE 0 END), 0) AS revenue,
            SUM(CASE WHEN transaction_id IS NOT NULL THEN 1 ELSE 0 END) AS paidOrders,
            SUM(CASE WHEN transaction_id IS NULL THEN 1 ELSE 0 END) AS pendingOrders,
            COUNT(DISTINCT CASE WHEN active_until > SYSUTCDATETIME() THEN user_id END) AS activeSubscribers
          FROM business_orders
          GROUP BY
            CASE
              WHEN plan_id = 'monthly' THEN 'lite_monthly'
              WHEN plan_id = 'yearly' THEN 'lite_yearly'
              ELSE plan_id
            END`,
        ),
        this.db.query<
          {
            totalRevenue: string | number | null;
            paidOrders: number;
            pendingOrders: number;
            activeSubscribers: number;
          }[]
        >(
          `SELECT
            COALESCE(SUM(CASE WHEN o.transaction_id IS NOT NULL THEN CAST(o.amount AS BIGINT) ELSE 0 END), 0) AS totalRevenue,
            SUM(CASE WHEN o.transaction_id IS NOT NULL THEN 1 ELSE 0 END) AS paidOrders,
            SUM(CASE WHEN o.transaction_id IS NULL THEN 1 ELSE 0 END) AS pendingOrders,
            COUNT(DISTINCT CASE WHEN o.active_until > SYSUTCDATETIME() THEN o.user_id END) AS activeSubscribers
          FROM business_orders o
          INNER JOIN users u ON u.id = o.user_id
          ${whereClause}`,
          filterParams,
        ),
        this.db.query<
          {
            code: string;
            userId: string;
            displayName: string;
            email: string;
            planId:
              | 'lite_monthly'
              | 'lite_yearly'
              | 'pro_monthly'
              | 'pro_yearly'
              | 'monthly'
              | 'yearly';
            amount: number;
            days: number;
            createdAt: Date | string;
            transactionId: string | null;
            activeUntil: Date | string | null;
          }[]
        >(
          `SELECT TOP (@${limitIdx})
            o.code,
            o.user_id AS userId,
            u.display_name AS displayName,
            u.email AS email,
            o.plan_id AS planId,
            o.amount,
            o.days,
            o.created_at AS createdAt,
            o.transaction_id AS transactionId,
            o.active_until AS activeUntil
          FROM business_orders o
          INNER JOIN users u ON u.id = o.user_id
          ${whereClause}
          ORDER BY o.created_at DESC`,
          orderParams,
        ),
      ]);

    const s = summaryRows[0];
    const fs = filteredSummaryRows[0];
    const activeSubscribers = Number(s?.activeSubscribers ?? 0);
    const activeProSubscribers = Number(s?.activeProSubscribers ?? 0);
    const planMap = new Map(planBreakdownRows.map((row) => [row.planId, row]));
    const canonicalPlans = [
      'pro_yearly',
      'pro_monthly',
      'lite_yearly',
      'lite_monthly',
    ] as const;

    return {
      summary: {
        totalRevenue: Number(s?.totalRevenue ?? 0),
        paidOrders: Number(s?.paidOrders ?? 0),
        pendingOrders: Number(s?.pendingOrders ?? 0),
        activeSubscribers,
        activeProSubscribers,
        activeLiteSubscribers: Math.max(
          0,
          activeSubscribers - activeProSubscribers,
        ),
        monthlyRevenue: Number(s?.monthlyRevenue ?? 0),
        yearlyRevenue: Number(s?.yearlyRevenue ?? 0),
        monthlyPaid: Number(s?.monthlyPaid ?? 0),
        yearlyPaid: Number(s?.yearlyPaid ?? 0),
        liteRevenue: Number(s?.liteRevenue ?? 0),
        proRevenue: Number(s?.proRevenue ?? 0),
        litePaid: Number(s?.litePaid ?? 0),
        proPaid: Number(s?.proPaid ?? 0),
      },
      filteredSummary: {
        totalRevenue: Number(fs?.totalRevenue ?? 0),
        paidOrders: Number(fs?.paidOrders ?? 0),
        pendingOrders: Number(fs?.pendingOrders ?? 0),
        activeSubscribers: Number(fs?.activeSubscribers ?? 0),
      },
      byPlan: canonicalPlans.map((planId) => {
        const row = planMap.get(planId);
        return {
          planId,
          revenue: Number(row?.revenue ?? 0),
          paidOrders: Number(row?.paidOrders ?? 0),
          pendingOrders: Number(row?.pendingOrders ?? 0),
          activeSubscribers: Number(row?.activeSubscribers ?? 0),
        };
      }),
      items: orderRows.map((row) => ({
        code: row.code,
        userId: row.userId,
        displayName: row.displayName,
        email: row.email,
        planId: row.planId,
        amount: Number(row.amount),
        days: Number(row.days),
        createdAt:
          row.createdAt instanceof Date
            ? row.createdAt.toISOString()
            : String(row.createdAt),
        transactionId: row.transactionId,
        activeUntil:
          row.activeUntil instanceof Date
            ? row.activeUntil.toISOString()
            : row.activeUntil
              ? String(row.activeUntil)
              : null,
        status: row.transactionId ? ('paid' as const) : ('pending' as const),
      })),
    };
  }
}
