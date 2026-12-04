import { useEffect, useState } from 'react';

export type BusinessTier = 'lite' | 'pro';
export type BusinessBilling = 'monthly' | 'yearly';
export type PlanId =
  'lite_monthly' | 'lite_yearly' | 'pro_monthly' | 'pro_yearly';

export interface BusinessPlan {
  id: PlanId;
  tier: BusinessTier;
  billing: BusinessBilling;
  amount: number;
  days: number;
  communityLimit: number;
  maxFileMb: number;
  quickReplyLimit: number;
}

export interface BusinessStatus {
  plans: BusinessPlan[];
  tier: BusinessTier | null;
  expiresAt: string | null;
  liteExpiresAt: string | null;
  proExpiresAt: string | null;
  communitiesUsed: number;
  communityLimit: number;
  maxFileMb: number;
  quickReplyLimit: number;
  orderPaid: boolean;
}

export function maxFileMbForTier(tier?: BusinessTier | null): number {
  if (tier === 'pro') return 50;
  if (tier === 'lite') return 25;
  return 10;
}

export function quickReplyLimitForTier(tier?: BusinessTier | null): number {
  if (tier === 'pro') return 50;
  if (tier === 'lite') return 15;
  return 3;
}

export interface Order {
  code: string;
  planId?: PlanId;
  tier?: BusinessTier;
  amount: number;
  account: string;
  bank: string;
  qrUrl: string;
}

export function useBusinessCheckout(
  request: <T>(path: string, body?: object) => Promise<T>,
  describeError: (e: unknown) => string,
) {
  const [status, setStatus] = useState<BusinessStatus>();
  const [order, setOrder] = useState<Order>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [paid, setPaid] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const next = await request<BusinessStatus>(
          order
            ? '/business?order=' + encodeURIComponent(order.code)
            : '/business',
        );
        if (!live) return;
        setStatus(next);
        setError('');
        if (order && next.orderPaid) {
          setOrder(undefined);
          setPaid(true);
          return;
        }
      } catch (e) {
        if (live) setError(describeError(e));
      }
      if (live && order) timer = setTimeout(refresh, 5000);
    }
    void refresh();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [request, describeError, order, revision]);

  async function select(id: PlanId) {
    if (busy) return;
    setBusy(true);
    setPaid(false);
    setError('');
    try {
      setOrder(await request<Order>('/business/orders', { plan: id }));
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }
  return {
    status,
    order,
    busy,
    error,
    paid,
    select,
    back: () => setOrder(undefined),
    retry: () => setRevision((v) => v + 1),
  };
}

export const tierLabel = (tier: BusinessTier) =>
  tier === 'pro' ? 'Business Pro' : 'Business Lite';

export const planLabel = (plan: PlanId) => {
  switch (plan) {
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
