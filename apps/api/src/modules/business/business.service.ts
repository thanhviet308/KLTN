import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  cloudConfigs,
  cloudOffers,
  cloudTermEnd,
  deferCloudPlus,
} from '../conversations/cloud-storage';
import { demoInvoice, serializeBuyer, type InvoiceRow } from './demo-invoice';
import type { User } from '../database/entities/user.entity';
import { AiProviderService } from '../ai/ai-provider.service';
import { RealtimeEvents } from '../realtime/realtime-events.module';
import {
  activeBusinessTier,
  BUSINESS_PLANS,
  communityLimitForTier,
  maxFileMbForTier,
  planTier,
  quickReplyLimitForTier,
  type BusinessPlanId,
  type BusinessTier,
} from './business-access';
import {
  composeBusinessReceptionistReply,
  loadAutoReplyConfig,
  parseAutoReplySchedule,
  saveAutoReplyConfig,
  toAutoReplyView,
} from './business-auto-reply';

const legacyPlanMap: Record<string, BusinessPlanId> = {
  monthly: 'lite_monthly',
  yearly: 'lite_yearly',
};

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

export const PENDING_ORDER_TTL_MINUTES = 15;
export const PENDING_ORDER_GRACE_MINUTES = 5;
export const PENDING_ORDER_CLEANUP_MINUTES =
  PENDING_ORDER_TTL_MINUTES + PENDING_ORDER_GRACE_MINUTES;
export const ORDER_RATE_LIMIT_PER_MINUTE = 5;
export const PREVIEW_RATE_LIMIT_PER_HOUR = 15;
const ORDER_RATE_WINDOW_MS = 60_000;
const PREVIEW_RATE_WINDOW_MS = 60 * 60_000;
const MAX_RATE_LIMIT_ENTRIES = 10_000;
const CLEANUP_INTERVAL_MS = 2 * 60_000;

export async function cleanupExpiredPendingOrders(db: {
  query?: (sql: string, params?: unknown[]) => Promise<unknown>;
}) {
  if (!db || typeof db.query !== 'function') return;
  await db.query(
    `DELETE FROM business_orders
     WHERE transaction_id IS NULL
       AND created_at <= DATEADD(minute, -@0, SYSUTCDATETIME())`,
    [PENDING_ORDER_CLEANUP_MINUTES],
  );
}

@Injectable()
export class BusinessService implements OnModuleInit, OnModuleDestroy {
  private cleanupTimer?: ReturnType<typeof setInterval>;
  private readonly orderAttempts = new Map<string, number[]>();
  private readonly previewAttempts = new Map<string, number[]>();

  constructor(
    @Inject(DataSource) private readonly db: DataSource,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Optional()
    @Inject(AiProviderService)
    private readonly aiProvider?: AiProviderService,
    @Optional()
    @Inject(RealtimeEvents)
    private readonly events?: RealtimeEvents,
  ) {}

  onModuleInit() {
    void cleanupExpiredPendingOrders(this.db).catch(() => {});
    this.cleanupTimer = setInterval(() => {
      void cleanupExpiredPendingOrders(this.db).catch(() => {});
    }, CLEANUP_INTERVAL_MS);
    this.cleanupTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
  }

  private pruneRateLimitMap(
    map: Map<string, number[]>,
    windowMs: number,
    now: number,
  ) {
    if (map.size < MAX_RATE_LIMIT_ENTRIES) return;
    for (const [entryKey, list] of map) {
      const active = list.filter((ts) => now - ts < windowMs);
      if (active.length) map.set(entryKey, active);
      else map.delete(entryKey);
    }
    while (map.size >= MAX_RATE_LIMIT_ENTRIES) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
  }

  private checkOrderRateLimit(userId: string, now = Date.now()) {
    const key = userId.toLowerCase();
    if (!this.orderAttempts.has(key)) {
      this.pruneRateLimitMap(this.orderAttempts, ORDER_RATE_WINDOW_MS, now);
    }
    const recent = (this.orderAttempts.get(key) ?? []).filter(
      (ts) => now - ts < ORDER_RATE_WINDOW_MS,
    );
    if (recent.length >= ORDER_RATE_LIMIT_PER_MINUTE) {
      this.orderAttempts.set(key, recent);
      throw new HttpException(
        {
          code: 'ORDER_RATE_LIMITED',
          message:
            'Bạn thao tác đổi mã thanh toán quá nhanh. Vui lòng đợi 1 phút rồi thử lại.',
        },
        429,
      );
    }
    recent.push(now);
    this.orderAttempts.set(key, recent);
  }

  private checkPreviewRateLimit(userId: string, now = Date.now()) {
    const key = userId.toLowerCase();
    if (!this.previewAttempts.has(key)) {
      this.pruneRateLimitMap(this.previewAttempts, PREVIEW_RATE_WINDOW_MS, now);
    }
    const recent = (this.previewAttempts.get(key) ?? []).filter(
      (ts) => now - ts < PREVIEW_RATE_WINDOW_MS,
    );
    if (recent.length >= PREVIEW_RATE_LIMIT_PER_HOUR) {
      this.previewAttempts.set(key, recent);
      throw new HttpException(
        {
          code: 'AI_QUOTA_EXCEEDED',
          message:
            'Bạn đã thử nghiệm Lễ tân AI quá nhiều lần trong giờ qua. Vui lòng thử lại sau ít phút.',
        },
        429,
      );
    }
    recent.push(now);
    this.previewAttempts.set(key, recent);
  }

  async status(user: User, order?: string) {
    const [row] = await this.db.query<
      {
        liteExpiresAt: Date | string | null;
        proExpiresAt: Date | string | null;
      }[]
    >(
      `SELECT
        MAX(CASE WHEN LEFT(plan_id, 4) <> 'pro_' THEN active_until END) AS liteExpiresAt,
        MAX(CASE WHEN LEFT(plan_id, 4) = 'pro_' THEN active_until END) AS proExpiresAt
       FROM business_orders
       WHERE user_id=@0`,
      [user.id],
    );
    const [communityRow] = await this.db.query<{ cnt: number }[]>(
      `SELECT COUNT(*) AS cnt
       FROM conversations
       WHERE business_sponsor=@0 AND deleted_at IS NULL`,
      [user.id],
    );
    const paid =
      typeof order === 'string' && /^PPG[A-F0-9]{16}$/.test(order)
        ? await this.db.query(
            'SELECT code FROM business_orders WHERE code=@0 AND user_id=@1 AND transaction_id IS NOT NULL',
            [order, user.id],
          )
        : [];
    const now = Date.now();
    const liteExpiresAt = toIso(row?.liteExpiresAt);
    const proExpiresAt = toIso(row?.proExpiresAt);
    const liteMs = liteExpiresAt ? Date.parse(liteExpiresAt) : NaN;
    const proMs = proExpiresAt ? Date.parse(proExpiresAt) : NaN;
    const proActive = Number.isFinite(proMs) && proMs > now;
    const liteActive = Number.isFinite(liteMs) && liteMs > now;

    const tier: BusinessTier | null = proActive
      ? 'pro'
      : liteActive
        ? 'lite'
        : null;

    let expiresAt: string | null;
    if (proActive) expiresAt = proExpiresAt;
    else if (liteActive) expiresAt = liteExpiresAt;
    else if (Number.isFinite(proMs) && Number.isFinite(liteMs))
      expiresAt = proMs >= liteMs ? proExpiresAt : liteExpiresAt;
    else expiresAt = proExpiresAt ?? liteExpiresAt;

    return {
      plans: BUSINESS_PLANS,
      tier,
      expiresAt,
      liteExpiresAt,
      proExpiresAt,
      communitiesUsed: Number(communityRow?.cnt ?? 0),
      communityLimit: communityLimitForTier(tier),
      maxFileMb: maxFileMbForTier(tier),
      quickReplyLimit: quickReplyLimitForTier(tier),
      orderPaid: paid.length > 0,
    };
  }

  async getAutoReply(user: User) {
    const [config, tier] = await Promise.all([
      loadAutoReplyConfig(this.db, user.id),
      activeBusinessTier(this.db, user.id),
    ]);
    return { autoReply: toAutoReplyView(config, tier === 'pro') };
  }

  async updateAutoReply(user: User, body: Record<string, unknown>) {
    const autoReply = await saveAutoReplyConfig(this.db, user.id, body);
    return { autoReply };
  }

  async previewAutoReply(user: User, body: Record<string, unknown>) {
    const tier = await activeBusinessTier(this.db, user.id);
    if (tier !== 'pro') {
      throw new HttpException(
        {
          code: 'BUSINESS_PRO_REQUIRED',
          message: 'Active Business Pro subscription required',
        },
        403,
      );
    }
    const question =
      typeof body.question === 'string' ? body.question.trim() : '';
    if (!question || question.length > 500) {
      throw new BadRequestException(
        'Vui lòng nhập câu hỏi giả định của khách hàng (1–500 ký tự).',
      );
    }
    this.checkPreviewRateLimit(user.id);
    const knowledgeBase =
      typeof body.knowledgeBase === 'string'
        ? body.knowledgeBase.trim().slice(0, 3000)
        : '';
    const fallbackBody =
      typeof body.body === 'string' && body.body.trim()
        ? body.body.trim().slice(0, 500)
        : 'Xin chào! Mình sẽ phản hồi ngay khi quay lại nhé.';
    const businessName =
      typeof body.businessName === 'string'
        ? body.businessName.trim().slice(0, 120)
        : '';
    const mode = body.mode === 'always' ? 'always' : 'outside_hours';
    const { startMinute, endMinute, timezoneOffset } =
      body.startTime === undefined && body.endTime === undefined
        ? await loadAutoReplyConfig(this.db, user.id)
        : parseAutoReplySchedule(body, mode);

    const preview = await composeBusinessReceptionistReply({
      config: {
        aiEnabled: true,
        businessName,
        knowledgeBase,
        body: fallbackBody,
        startMinute,
        endMinute,
        timezoneOffset,
      },
      customerName: 'Khách hàng',
      incomingText: question,
      aiProvider: this.aiProvider,
    });
    return {
      reply: preview.body,
      aiGenerated: preview.aiGenerated,
    };
  }

  async adminInvoice(code: string) {
    const [row] = await this.db.query<InvoiceRow[]>(
      `SELECT code, plan_id AS planId, amount,
      invoice_buyer AS invoiceBuyer, invoice_issued_at AS issuedAt, invoice_demo_rate AS demoRate
      FROM business_orders WHERE code=@0 AND transaction_id IS NOT NULL`,
      [code],
    );
    return { invoice: row ? demoInvoice(row) : null };
  }

  async invoices(user: User, cloud = false) {
    const rows = await this.db.query<InvoiceRow[]>(
      `SELECT code, plan_id AS planId, amount,
      invoice_buyer AS invoiceBuyer, invoice_issued_at AS issuedAt, invoice_demo_rate AS demoRate
      FROM ${cloud ? 'cloud_orders' : 'business_orders'} WHERE user_id=@0 AND transaction_id IS NOT NULL AND invoice_issued_at IS NOT NULL
      ORDER BY invoice_issued_at DESC`,
      [user.id],
    );
    return rows.map(demoInvoice).filter(Boolean);
  }

  async order(
    user: User,
    id: unknown,
    buyer?: unknown,
    cloud = false,
    revision?: unknown,
  ) {
    const table = cloud ? 'cloud_orders' : 'business_orders';
    const invoiceBuyer = serializeBuyer(buyer);
    const normalized =
      typeof id === 'string' ? (legacyPlanMap[id] ?? id) : undefined;
    const plan = cloud
      ? cloudOffers(await cloudConfigs(this.db.manager)).find(
          (item) => item.id === id,
        )
      : BUSINESS_PLANS.find((item) => item.id === normalized);
    if (
      cloud &&
      (!plan ||
        (revision !== undefined &&
          'revision' in plan &&
          revision !== plan.revision))
    )
      throw new HttpException(
        { code: 'CLOUD_PLAN_CHANGED', message: 'Cloud plan changed' },
        409,
      );
    if (!plan) throw new BadRequestException('Invalid plan');
    const bank = this.config.get<string>('SEPAY_BANK');
    const account = this.config.get<string>('SEPAY_ACCOUNT');
    if (!bank || !account || !this.config.get('SEPAY_WEBHOOK_KEY'))
      throw new ServiceUnavailableException({
        code: 'PAYMENT_UNAVAILABLE',
        message: 'Payments are not configured',
      });
    const { code, expiresAt, created } = await this.db.transaction(
      async (manager) => {
        await manager.query(
          'SELECT id FROM users WITH (UPDLOCK,HOLDLOCK) WHERE id=@0',
          [user.id],
        );
        if (cloud && 'revision' in plan) {
          const [valid] = await manager.query(
            'SELECT tier FROM cloud_plans WITH(HOLDLOCK) WHERE tier=@0 AND enabled=1 AND revision=@1',
            [plan.tier, plan.revision],
          );
          if (!valid)
            throw new HttpException(
              { code: 'CLOUD_PLAN_CHANGED', message: 'Cloud plan changed' },
              409,
            );
        }
        if (plan.tier === 'lite' || plan.tier === 'plus') {
          const [activePro] = await manager.query<
            { proUntil: Date | string | null }[]
          >(
            `SELECT MAX(active_until) AS proUntil
           FROM ${cloud ? 'cloud_terms' : 'business_orders'}
           WHERE user_id=@0
             AND ${cloud ? "tier='max' AND revoked_at IS NULL" : "LEFT(plan_id, 4) = 'pro_'"}
             AND active_until > SYSUTCDATETIME()`,
            [user.id],
          );
          if (activePro?.proUntil) {
            throw new HttpException(
              {
                code: 'HIGHER_TIER_ACTIVE',
                message: cloud
                  ? 'Bạn đang sử dụng Cloud+ Max.'
                  : 'Tài khoản đang sử dụng gói Business Pro. Vui lòng gia hạn gói Pro hoặc chờ hết hạn hiện tại.',
              },
              409,
            );
          }
        }
        await cleanupExpiredPendingOrders(manager);
        const [existing] = await manager.query<
          {
            code: string;
            planId: string;
            createdAt: Date | string;
            invoiceBuyer: string | null;
          }[]
        >(
          `SELECT TOP 1 code, plan_id AS planId, created_at AS createdAt, invoice_buyer AS invoiceBuyer
         FROM ${table}
         WHERE user_id=@0
           AND transaction_id IS NULL
           ${cloud ? 'AND plan_id=@2 AND amount=@3' : ''}
           AND created_at > DATEADD(minute, -@1, SYSUTCDATETIME())
         ORDER BY created_at DESC`,
          [
            user.id,
            PENDING_ORDER_TTL_MINUTES,
            ...(cloud ? [plan.id, plan.amount] : []),
          ],
        );
        if (
          existing &&
          existing.planId === plan.id &&
          (existing.invoiceBuyer ?? null) === invoiceBuyer
        ) {
          const createdMs =
            existing.createdAt instanceof Date
              ? existing.createdAt.getTime()
              : Date.parse(String(existing.createdAt));
          const expiryMs = Number.isFinite(createdMs)
            ? createdMs + PENDING_ORDER_TTL_MINUTES * 60_000
            : Date.now() + PENDING_ORDER_TTL_MINUTES * 60_000;
          return {
            code: String(existing.code),
            expiresAt: new Date(expiryMs).toISOString(),
            created: false,
          };
        }
        this.checkOrderRateLimit(user.id);
        // Keep Cloud QR codes valid through the webhook grace period even
        // when the user changes plan while their bank is processing payment.
        if (!cloud)
          await manager.query(
            'DELETE FROM business_orders WHERE user_id=@0 AND transaction_id IS NULL',
            [user.id],
          );
        const newCode =
          (cloud ? 'PPGC' : 'PPG') +
          randomBytes(8).toString('hex').toUpperCase();
        await manager.query(
          `INSERT INTO ${table}(code,user_id,plan_id,amount,days,invoice_buyer) VALUES (@0,@1,@2,@3,@4,@5)`,
          [newCode, user.id, plan.id, plan.amount, plan.days, invoiceBuyer],
        );
        return {
          code: newCode,
          expiresAt: new Date(
            Date.now() + PENDING_ORDER_TTL_MINUTES * 60_000,
          ).toISOString(),
          created: true,
        };
      },
    );
    if (created) {
      this.events?.adminChanged({
        scope: cloud ? 'cloud' : 'business',
        action: 'order_created',
        orderCode: code,
        planId: plan.id,
      });
    }
    const query = new URLSearchParams({
      bank,
      acc: account,
      amount: String(plan.amount),
      des: code,
    });
    return {
      code,
      planId: plan.id,
      tier: plan.tier,
      amount: plan.amount,
      bank,
      account,
      qrUrl: 'https://vietqr.app/img?' + query,
      expiresAt,
    };
  }

  async receive(
    authorization: string | undefined,
    body: Record<string, unknown>,
  ) {
    const key = this.config.get<string>('SEPAY_WEBHOOK_KEY')?.trim();
    const digest = (value: string) =>
      createHash('sha256').update(value).digest();
    const authMatch =
      typeof authorization === 'string'
        ? authorization.trim().match(/^apikey\s+(\S+)$/i)
        : null;
    const providedKey = authMatch?.[1];
    if (
      !key ||
      !providedKey ||
      !timingSafeEqual(digest(providedKey), digest(key))
    )
      throw new UnauthorizedException();
    const account = this.config.get<string>('SEPAY_ACCOUNT')?.trim();
    const incomingAccount = String(body.accountNumber ?? '').trim();
    const incomingSubAccount = String(body.subAccount ?? '').trim();
    if (
      !account ||
      body.transferType !== 'in' ||
      (incomingAccount !== account && incomingSubAccount !== account)
    )
      return { success: true };
    const transactionId = String(body.id ?? '').trim();
    if (!/^\d{1,40}$/.test(transactionId))
      throw new BadRequestException('Invalid transaction');
    const code =
      typeof body.code === 'string' && /^PPGC?[A-F0-9]{16}$/i.test(body.code)
        ? body.code.toUpperCase()
        : String(body.content ?? '')
            .toUpperCase()
            .match(/\bPPGC?[A-F0-9]{16}\b/)?.[0];
    if (!code) return { success: true };
    const cloud = /^PPGC[A-F0-9]{16}$/.test(code);
    const table = cloud ? 'cloud_orders' : 'business_orders';
    const premium = cloud ? 'max_' : 'pro_';
    const rawAmount =
      typeof body.transferAmount === 'number'
        ? body.transferAmount
        : typeof body.transferAmount === 'string' &&
            /^\d+$/.test(body.transferAmount.trim())
          ? Number(body.transferAmount.trim())
          : -1;
    const transferAmount = Number.isSafeInteger(rawAmount) ? rawAmount : -1;
    const activatedOrder = await this.db.transaction(async (manager) => {
      const [order] = await manager.query<
        { user_id: string; plan_id: string; days?: number }[]
      >(`SELECT user_id, plan_id, days FROM ${table} WHERE code=@0`, [code]);
      if (!order) return null;
      // Serialize renewals for this account before extending its existing tier term.
      await manager.query(
        'SELECT id FROM users WITH (UPDLOCK,HOLDLOCK) WHERE id=@0',
        [order.user_id],
      );
      // A transfer may settle exactly one order across both product lines.
      await manager.query(
        `DECLARE @rc int; EXEC @rc=sp_getapplock @Resource=@0, @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=10000;
        IF @rc<0 THROW 51000,'Payment lock unavailable',1;`,
        ['sepay:' + transactionId],
      );
      const isPremium = order.plan_id.startsWith(premium);
      const tierPredicate = `LEFT(plan_id, 4) ${isPremium ? '=' : '<>'} 'pro_'`;
      const termEnd = cloud
        ? cloudTermEnd(isPremium ? 'max' : 'plus', 'days', '@3')
        : `DATEADD(day,days,COALESCE((SELECT MAX(active_until) FROM business_orders WHERE user_id=@3 AND ${tierPredicate} AND active_until>SYSUTCDATETIME()),SYSUTCDATETIME()))`;
      const activated = await manager.query<{ days: number }[]>(
        `UPDATE ${table} SET transaction_id=@1,
        invoice_issued_at=SYSUTCDATETIME(), invoice_demo_rate=10,
        active_until=${termEnd}
        OUTPUT INSERTED.days AS days
        WHERE code=@0 AND transaction_id IS NULL AND amount=@2
        AND NOT EXISTS (SELECT 1 FROM business_orders WHERE transaction_id=@1)
        AND NOT EXISTS (SELECT 1 FROM cloud_orders WHERE transaction_id=@1)
        ${cloud ? `AND created_at > DATEADD(minute,-${PENDING_ORDER_CLEANUP_MINUTES},SYSUTCDATETIME())` : ''}`,
        [code, transactionId, transferAmount, order.user_id],
      );
      const addedDays = Number(activated?.[0]?.days ?? 0);
      if (addedDays <= 0) return null;
      // Defer any remaining Lite or Plus time while the higher tier is active.
      if (isPremium && cloud) {
        await deferCloudPlus(manager, order.user_id, addedDays);
      } else if (isPremium) {
        await manager.query(
          `UPDATE ${table}
           SET active_until = DATEADD(day, @1, active_until)
           WHERE user_id = @0
             AND LEFT(plan_id, 4) <> '${premium}'
             AND transaction_id IS NOT NULL
             AND active_until > SYSUTCDATETIME()`,
          [order.user_id, addedDays],
        );
      }
      if (!cloud)
        await manager.query(
          `DELETE FROM business_orders
         WHERE user_id=@0
           AND transaction_id IS NULL
           AND code<>@1
           AND EXISTS (
             SELECT 1 FROM business_orders
             WHERE code=@1 AND transaction_id IS NOT NULL
           )`,
          [order.user_id, code],
        );
      return {
        userId: String(order.user_id),
        planId: String(order.plan_id),
      };
    });
    if (activatedOrder && cloud) {
      this.events?.adminChanged({
        scope: 'cloud',
        action: 'order_paid',
        orderCode: code,
        planId: activatedOrder.planId,
      });
    } else if (activatedOrder) {
      const resolvedTier =
        typeof this.db.query === 'function'
          ? await activeBusinessTier(this.db, activatedOrder.userId).catch(
              () => null,
            )
          : null;
      const tier = resolvedTier ?? planTier(activatedOrder.planId);
      this.events?.businessChanged({
        userId: activatedOrder.userId,
        tier,
        isBusiness: tier === 'pro',
        orderCode: code,
        planId: activatedOrder.planId,
      });
      this.events?.adminChanged({
        scope: 'business',
        action: 'order_paid',
        orderCode: code,
        planId: activatedOrder.planId,
      });
    }
    return { success: true };
  }
}
