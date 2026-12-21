export type BusinessTier = 'lite' | 'pro';
export type BusinessBilling = 'monthly' | 'yearly';
export type PlanId =
  'lite_monthly' | 'lite_yearly' | 'pro_monthly' | 'pro_yearly';

export const LITE_COMMUNITY_LIMIT = 1;
export const PRO_COMMUNITY_LIMIT = 5;

export const FREE_MAX_FILE_MB = 10;
export const LITE_MAX_FILE_MB = 25;
export const PRO_MAX_FILE_MB = 50;

export const FREE_QUICK_REPLY_LIMIT = 3;
export const LITE_QUICK_REPLY_LIMIT = 15;
export const PRO_QUICK_REPLY_LIMIT = 50;

export interface BusinessPlan {
  readonly id: PlanId;
  readonly tier: BusinessTier;
  readonly billing: BusinessBilling;
  readonly amount: number;
  readonly days: number;
  readonly communityLimit: number;
  readonly maxFileMb: number;
  readonly quickReplyLimit: number;
}

export const BUSINESS_PLANS: readonly BusinessPlan[] = [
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

export function communityLimitForTier(tier?: BusinessTier | null): number {
  if (tier === 'pro') return PRO_COMMUNITY_LIMIT;
  if (tier === 'lite') return LITE_COMMUNITY_LIMIT;
  return 0;
}

export function maxFileMbForTier(tier?: BusinessTier | null): number {
  if (tier === 'pro') return PRO_MAX_FILE_MB;
  if (tier === 'lite') return LITE_MAX_FILE_MB;
  return FREE_MAX_FILE_MB;
}

export function maxFileBytesForTier(tier?: BusinessTier | null): number {
  return maxFileMbForTier(tier) * 1024 * 1024;
}

export function quickReplyLimitForTier(tier?: BusinessTier | null): number {
  if (tier === 'pro') return PRO_QUICK_REPLY_LIMIT;
  if (tier === 'lite') return LITE_QUICK_REPLY_LIMIT;
  return FREE_QUICK_REPLY_LIMIT;
}

export function formatOrderCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const tierLabel = (tier: BusinessTier) =>
  tier === 'pro' ? 'Business Pro' : 'Business Lite';

export const planLabel = (plan: PlanId | import('./cloud').CloudPlanId) => {
  switch (plan) {
    case 'plus_monthly':
      return 'Cloud+ · Gói tháng';
    case 'plus_yearly':
      return 'Cloud+ · Gói năm';
    case 'max_monthly':
      return 'Cloud+ Max · Gói tháng';
    case 'max_yearly':
      return 'Cloud+ Max · Gói năm';
    case 'lite_monthly':
      return 'Business Lite · Gói tháng';
    case 'lite_yearly':
      return 'Business Lite · Gói năm';
    case 'pro_monthly':
      return 'Business Pro · Gói tháng';
    case 'pro_yearly':
      return 'Business Pro · Gói năm';
  }
};

export const formatVnd = (amount: number) =>
  amount.toLocaleString('vi-VN') + 'đ';

export interface SharedPeerProfile {
  id: string;
  displayName: string;
  avatarUrl?: string | null;
  isBusiness?: boolean;
  businessTier?: BusinessTier;
}

export interface SharedUserProfile extends SharedPeerProfile {
  email: string;
  role: string;
  status: string;
  createdAt: string;
}
