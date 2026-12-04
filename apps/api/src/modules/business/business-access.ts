import type { DataSource, EntityManager } from 'typeorm';

export type BusinessTier = 'lite' | 'pro';
export type BusinessBilling = 'monthly' | 'yearly';
export type BusinessPlanId =
  'lite_monthly' | 'lite_yearly' | 'pro_monthly' | 'pro_yearly';

export const LITE_COMMUNITY_LIMIT = 1;
export const PRO_COMMUNITY_LIMIT = 5;

export const FREE_MAX_FILE_MB = 10;
export const LITE_MAX_FILE_MB = 25;
export const PRO_MAX_FILE_MB = 50;

export const FREE_QUICK_REPLY_LIMIT = 3;
export const LITE_QUICK_REPLY_LIMIT = 15;
export const PRO_QUICK_REPLY_LIMIT = 50;

export interface BusinessPlanSpec {
  readonly id: BusinessPlanId;
  readonly tier: BusinessTier;
  readonly billing: BusinessBilling;
  readonly amount: number;
  readonly days: number;
  readonly communityLimit: number;
  readonly maxFileMb: number;
  readonly quickReplyLimit: number;
}

export const BUSINESS_PLANS: readonly BusinessPlanSpec[] = [
  {
    id: 'lite_monthly',
    tier: 'lite',
    billing: 'monthly',
    amount: 29000,
    days: 30,
    communityLimit: LITE_COMMUNITY_LIMIT,
    maxFileMb: LITE_MAX_FILE_MB,
    quickReplyLimit: LITE_QUICK_REPLY_LIMIT,
  },
  {
    id: 'lite_yearly',
    tier: 'lite',
    billing: 'yearly',
    amount: 290000,
    days: 365,
    communityLimit: LITE_COMMUNITY_LIMIT,
    maxFileMb: LITE_MAX_FILE_MB,
    quickReplyLimit: LITE_QUICK_REPLY_LIMIT,
  },
  {
    id: 'pro_monthly',
    tier: 'pro',
    billing: 'monthly',
    amount: 59000,
    days: 30,
    communityLimit: PRO_COMMUNITY_LIMIT,
    maxFileMb: PRO_MAX_FILE_MB,
    quickReplyLimit: PRO_QUICK_REPLY_LIMIT,
  },
  {
    id: 'pro_yearly',
    tier: 'pro',
    billing: 'yearly',
    amount: 590000,
    days: 365,
    communityLimit: PRO_COMMUNITY_LIMIT,
    maxFileMb: PRO_MAX_FILE_MB,
    quickReplyLimit: PRO_QUICK_REPLY_LIMIT,
  },
] as const;

export function planTier(planId: string): BusinessTier {
  return planId.startsWith('pro_') ? 'pro' : 'lite';
}

export function communityLimitForTier(tier: BusinessTier | null): number {
  if (tier === 'pro') return PRO_COMMUNITY_LIMIT;
  if (tier === 'lite') return LITE_COMMUNITY_LIMIT;
  return 0;
}

export function maxFileMbForTier(tier: BusinessTier | null): number {
  if (tier === 'pro') return PRO_MAX_FILE_MB;
  if (tier === 'lite') return LITE_MAX_FILE_MB;
  return FREE_MAX_FILE_MB;
}

export function maxFileBytesForTier(tier: BusinessTier | null): number {
  return maxFileMbForTier(tier) * 1024 * 1024;
}

export function quickReplyLimitForTier(tier: BusinessTier | null): number {
  if (tier === 'pro') return PRO_QUICK_REPLY_LIMIT;
  if (tier === 'lite') return LITE_QUICK_REPLY_LIMIT;
  return FREE_QUICK_REPLY_LIMIT;
}

type Queryable = Pick<DataSource | EntityManager, 'query'>;

export async function activeBusinessTier(
  db: Partial<Queryable> | undefined,
  userId: string,
): Promise<BusinessTier | null> {
  if (!db || typeof db.query !== 'function') return null;
  const rows: { rank: number | null }[] = await db.query(
    `SELECT MAX(CASE WHEN LEFT(plan_id, 4) = 'pro_' THEN 2 ELSE 1 END) AS rank
     FROM business_orders
     WHERE user_id=@0 AND active_until>SYSUTCDATETIME()`,
    [userId],
  );
  const rank = Number(rows[0]?.rank ?? 0);
  if (rank >= 2) return 'pro';
  if (rank === 1) return 'lite';
  return null;
}

export async function isActiveBusiness(
  db: Partial<Queryable> | undefined,
  userId: string,
): Promise<boolean> {
  return (await activeBusinessTier(db, userId)) !== null;
}

export async function isActiveBusinessPro(
  db: Partial<Queryable> | undefined,
  userId: string,
): Promise<boolean> {
  return (await activeBusinessTier(db, userId)) === 'pro';
}

export async function activeBusinessTiers(
  db: Partial<Queryable> | undefined,
  userIds: string[],
): Promise<Map<string, BusinessTier>> {
  const result = new Map<string, BusinessTier>();
  if (!db || typeof db.query !== 'function' || !userIds.length) return result;
  const unique = [...new Set(userIds)];
  const rows: { userId: string; rank: number }[] = await db.query(
    `SELECT user_id AS "userId",
            MAX(CASE WHEN LEFT(plan_id, 4) = 'pro_' THEN 2 ELSE 1 END) AS rank
     FROM business_orders
     WHERE active_until > SYSUTCDATETIME()
       AND user_id IN (SELECT CAST([value] AS UNIQUEIDENTIFIER) FROM OPENJSON(@0))
     GROUP BY user_id`,
    [JSON.stringify(unique)],
  );
  for (const row of rows) {
    result.set(
      String(row.userId).toLowerCase(),
      Number(row.rank) >= 2 ? 'pro' : 'lite',
    );
  }
  return result;
}

export async function activeBusinessIds(
  db: Partial<Queryable> | undefined,
  userIds: string[],
): Promise<Set<string>> {
  const tiers = await activeBusinessTiers(db, userIds);
  const proIds = new Set<string>();
  for (const [id, tier] of tiers) {
    if (tier === 'pro') proIds.add(id);
  }
  return proIds;
}
