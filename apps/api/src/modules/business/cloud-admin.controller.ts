import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { DatabaseIdPipe } from '../../common/database-id';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import type { User } from '../database/entities/user.entity';
import { AuditLog } from '../database/entities/audit-log.entity';
import { RealtimeEvents } from '../realtime/realtime-events.module';
import {
  cloudAccess,
  cloudConfigs,
  cloudTermEnd,
  deferCloudPlus,
  CLOUD_LIMIT_BYTES,
  type CloudConfig,
} from '../conversations/cloud-storage';
import { demoInvoice, type InvoiceRow } from './demo-invoice';
import { PENDING_ORDER_TTL_MINUTES } from './business.service';

// Aggregate live personal attachments only. Never load bodies, names or object keys.
const members = `WITH usage_totals AS (
  SELECT a.uploader_id, SUM(a.size) AS bytes FROM attachments a
  JOIN conversations c ON c.id=a.conversation_id AND c.type='self' AND c.creator_id=a.uploader_id
  JOIN messages m ON m.id=a.message_id AND m.deleted_at IS NULL
  WHERE a.status='attached' GROUP BY a.uploader_id
), ranked AS (
  SELECT *, ROW_NUMBER() OVER(PARTITION BY user_id ORDER BY
    CASE WHEN revoked_at IS NULL AND active_until>SYSUTCDATETIME() THEN 0 ELSE 1 END,
    CASE WHEN revoked_at IS NULL AND active_until>SYSUTCDATETIME() AND tier='max' THEN 0 ELSE 1 END,
    COALESCE(revoked_at,active_until) DESC, started_at DESC) AS rn
  FROM cloud_terms
), members AS (
  SELECT u.id,u.email,u.display_name AS displayName,u.status,
    COALESCE(p.tier,'free') AS tier, t.tier AS lastTier,t.started_at AS startedAt,
    t.active_until AS expiresAt,t.revoked_at AS revokedAt,t.source,
    COALESCE(a.bytes,0) AS usedBytes,COALESCE(CAST(p.quota_gb AS bigint)*1073741824,${CLOUD_LIMIT_BYTES}) AS limitBytes
  FROM users u
  LEFT JOIN usage_totals a ON a.uploader_id=u.id
  LEFT JOIN ranked t ON t.user_id=u.id AND t.rn=1
  LEFT JOIN cloud_plans p ON p.tier=t.tier AND t.revoked_at IS NULL AND t.active_until>SYSUTCDATETIME()
  WHERE u.status<>'deleted'
)`;

const changed = () =>
  new ConflictException({
    code: 'CLOUD_ADMIN_CHANGED',
    message: 'Data changed',
  });
function numberIn(v: unknown, min: number, max: number) {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
    throw new BadRequestException();
  return v;
}
function filters(query: Record<string, unknown>, allowed: string[]) {
  const { q = '', filter = 'all', page = '1' } = query;
  if (
    typeof q !== 'string' ||
    q.length > 100 ||
    typeof filter !== 'string' ||
    !['all', ...allowed].includes(filter) ||
    typeof page !== 'string' ||
    !/^[1-9][0-9]{0,6}$/.test(page)
  )
    throw new BadRequestException();
  return [q.trim(), filter, (Number(page) - 1) * 20];
}

@Controller('cloud/admin')
@Roles('admin')
export class CloudAdminController {
  constructor(
    @Inject(DataSource) private readonly db: DataSource,
    @Inject(RealtimeEvents) private readonly events: RealtimeEvents,
  ) {}

  @Get('overview')
  async overview() {
    const [totals] = await this.db.query(`${members}
      SELECT COUNT(*) AS accounts,
       COUNT(CASE WHEN usedBytes>0 THEN 1 END) AS storing,
       COUNT(CASE WHEN tier='plus' THEN 1 END) AS plus,
       COUNT(CASE WHEN tier='max' THEN 1 END) AS max,
       COALESCE(SUM(usedBytes),0) AS usedBytes,
       COUNT(CASE WHEN usedBytes*10>=limitBytes*9 THEN 1 END) AS nearFull,
       COUNT(CASE WHEN tier<>'free' AND expiresAt<=DATEADD(day,7,SYSUTCDATETIME()) THEN 1 END) AS expiring,
       (SELECT COALESCE(SUM(CAST(amount AS bigint)),0) FROM cloud_orders WHERE transaction_id IS NOT NULL) AS revenue,
       (SELECT COUNT(*) FROM cloud_orders WHERE transaction_id IS NOT NULL) AS paid
      FROM members`);
    return { ...totals, plans: await cloudConfigs(this.db.manager) };
  }

  @Get('members')
  async members(@Query() query: Record<string, unknown>) {
    const rows = await this.db.query(
      `${members}
      SELECT * FROM members WHERE
        (@0='' OR CHARINDEX(@0,displayName)>0 OR CHARINDEX(@0,email)>0 OR CONVERT(varchar(36),id)=@0)
        AND (@1='all' OR tier=@1 OR (@1='near' AND usedBytes*10>=limitBytes*9)
          OR (@1='active' AND tier<>'free')
          OR (@1='ended' AND tier='free' AND lastTier IS NOT NULL)
          OR (@1='expiring' AND tier<>'free' AND expiresAt<=DATEADD(day,7,SYSUTCDATETIME())))
      ORDER BY CASE WHEN @1='expiring' THEN expiresAt END,
       CASE WHEN @1 IN ('near','all','free') THEN CAST(usedBytes AS float)/limitBytes END DESC,
       startedAt DESC,id OFFSET @2 ROWS FETCH NEXT 21 ROWS ONLY`,
      filters(query, [
        'near',
        'free',
        'plus',
        'max',
        'active',
        'ended',
        'expiring',
      ]),
    );
    return { items: rows.slice(0, 20), more: rows.length > 20 };
  }

  @Get('orders')
  async orders(@Query() query: Record<string, unknown>) {
    const rows = await this.db.query(
      `WITH history AS (
      SELECT o.code,u.email,u.display_name AS displayName,o.plan_id AS planId,o.amount,
        o.transaction_id AS transactionId,o.created_at AS createdAt,o.invoice_issued_at AS paidAt,
        CASE WHEN o.transaction_id IS NOT NULL THEN 'paid'
        WHEN o.created_at<=DATEADD(minute,-${PENDING_ORDER_TTL_MINUTES},SYSUTCDATETIME()) THEN 'expired'
        ELSE 'pending' END AS state
      FROM cloud_orders o JOIN users u ON u.id=o.user_id
    ) SELECT * FROM history WHERE (@1='all' OR state=@1)
      AND (@0='' OR CHARINDEX(@0,email)>0 OR CHARINDEX(@0,displayName)>0 OR CHARINDEX(@0,code)>0 OR transactionId=@0)
      ORDER BY createdAt DESC,code OFFSET @2 ROWS FETCH NEXT 21 ROWS ONLY`,
      filters(query, ['paid', 'pending', 'expired']),
    );
    return { items: rows.slice(0, 20), more: rows.length > 20 };
  }

  @Get('invoices/:code')
  async invoice(@Param('code') code: string) {
    if (!/^PPGC[A-F0-9]{16}$/.test(code)) throw new BadRequestException();
    const [row] = await this.db.query<InvoiceRow[]>(
      `SELECT code,plan_id AS planId,amount,invoice_buyer AS invoiceBuyer,
      invoice_issued_at AS issuedAt,invoice_demo_rate AS demoRate FROM cloud_orders
      WHERE code=@0 AND transaction_id IS NOT NULL`,
      [code],
    );
    const invoice = row && demoInvoice(row);
    if (!invoice) throw new NotFoundException();
    return invoice;
  }

  @Put('plans/:tier')
  async edit(
    @CurrentUser() actor: User,
    @Param('tier') tier: string,
    @Body() input: CloudConfig,
  ) {
    if (
      !input ||
      typeof input.enabled !== 'boolean' ||
      (tier !== 'plus' && tier !== 'max')
    )
      throw new BadRequestException();
    const next: CloudConfig = {
      tier,
      monthly: numberIn(input.monthly, 1000, 100000000),
      yearly: numberIn(input.yearly, 1000, 100000000),
      quotaGb: numberIn(input.quotaGb, 1, 10240),
      maxFileMb: numberIn(input.maxFileMb, 21, 1024),
      trashDays: numberIn(input.trashDays, 1, 365),
      enabled: input.enabled,
      revision: numberIn(input.revision, 1, 2147483646) + 1,
    };
    await this.db.transaction(async (manager) => {
      const plans = await cloudConfigs(manager, true);
      const before = plans.find((p) => p.tier === tier);
      if (!before || before.revision !== input.revision) throw changed();
      const plus =
        tier === 'plus' ? next : plans.find((p) => p.tier === 'plus')!;
      const max = tier === 'max' ? next : plans.find((p) => p.tier === 'max')!;
      if (
        plus.quotaGb > max.quotaGb ||
        plus.maxFileMb > max.maxFileMb ||
        plus.trashDays > max.trashDays
      )
        throw new BadRequestException({
          code: 'CLOUD_PLAN_LIMITS',
          message: 'Max benefits must cover Plus',
        });
      await manager.query(
        `UPDATE cloud_plans SET monthly=@1,yearly=@2,quota_gb=@3,max_file_mb=@4,trash_days=@5,enabled=@6,revision=revision+1 WHERE tier=@0`,
        [
          tier,
          next.monthly,
          next.yearly,
          next.quotaGb,
          next.maxFileMb,
          next.trashDays,
          next.enabled,
        ],
      );
      await manager.getRepository(AuditLog).insert({
        actorId: actor.id,
        action: 'cloud.plan_updated',
        targetType: null,
        targetId: null,
        metadata: { tier, before, after: next },
      });
    });
    this.events.adminChanged({ scope: 'cloud', action: 'cloud_changed' });
    return next;
  }

  @Post('members/:id')
  async change(
    @CurrentUser() actor: User,
    @Param('id', new DatabaseIdPipe()) id: string,
    @Body() input: Record<string, unknown>,
  ) {
    const { action, tier, reason, expectedUntil } = input ?? {};
    if (
      (tier !== 'plus' && tier !== 'max') ||
      (action !== 'grant' && action !== 'extend' && action !== 'revoke') ||
      typeof reason !== 'string' ||
      !reason.trim() ||
      reason.length > 300
    )
      throw new BadRequestException();
    const days = action === 'revoke' ? 0 : numberIn(input.days, 1, 3650);
    const result = await this.db.transaction(async (manager) => {
      const [user] = await manager.query(
        "SELECT status FROM users WITH(UPDLOCK,HOLDLOCK) WHERE id=@0 AND status<>'deleted'",
        [id],
      );
      if (!user) throw new NotFoundException();
      const before = await cloudAccess(manager, id);
      if (
        (before.expiresAt?.toISOString() ?? null) !== expectedUntil ||
        input.expectedTier !== before.tier ||
        (action === 'grant'
          ? before.tier !== 'free' &&
            !(before.tier === 'plus' && tier === 'max')
          : before.tier !== tier)
      )
        throw changed();
      if (action === 'revoke') {
        // Resume any deferred Plus time immediately when Max is ended early.
        await manager.query(
          `DECLARE @now datetime2=SYSUTCDATETIME();
          IF @1='max' BEGIN
            DECLARE @until datetime2=(SELECT MAX(active_until) FROM cloud_terms WHERE user_id=@0 AND tier='max' AND revoked_at IS NULL AND active_until>@now);
            DECLARE @d int=DATEDIFF(day,@until,@now);
            DECLARE @ms int=DATEDIFF(millisecond,DATEADD(day,@d,@until),@now);
            UPDATE cloud_orders SET active_until=DATEADD(millisecond,@ms,DATEADD(day,@d,active_until))
              WHERE user_id=@0 AND LEFT(plan_id,5)='plus_' AND revoked_at IS NULL AND active_until>@until;
            UPDATE cloud_grants SET active_until=DATEADD(millisecond,@ms,DATEADD(day,@d,active_until))
              WHERE user_id=@0 AND tier='plus' AND revoked_at IS NULL AND active_until>@until;
          END;
          UPDATE cloud_orders SET revoked_at=@now WHERE user_id=@0 AND LEFT(plan_id,LEN(@1)+1)=@1+'_' AND revoked_at IS NULL AND active_until>@now;
          UPDATE cloud_grants SET revoked_at=@now WHERE user_id=@0 AND tier=@1 AND revoked_at IS NULL AND active_until>@now;`,
          [id, tier],
        );
      } else {
        if (user.status !== 'active') throw new BadRequestException();
        await manager.query(
          `INSERT INTO cloud_grants(user_id,tier,days,actor_id,active_until)
          SELECT @0,@1,@2,@3,${cloudTermEnd(tier, '@2', '@0')}`,
          [id, tier, days, actor.id],
        );
        if (tier === 'max') await deferCloudPlus(manager, id, days);
      }
      const after = await cloudAccess(manager, id);
      await manager.getRepository(AuditLog).insert({
        actorId: actor.id,
        action: 'cloud.' + action,
        targetType: 'user',
        targetId: id,
        metadata: {
          tier,
          reason: reason.trim(),
          days,
          previousExpiry: before.expiresAt?.toISOString() ?? '',
          newExpiry: after.expiresAt?.toISOString() ?? '',
          newTier: after.tier,
        },
      });
      return after;
    });
    this.events.adminChanged({ scope: 'cloud', action: 'cloud_changed' });
    return result;
  }
}
