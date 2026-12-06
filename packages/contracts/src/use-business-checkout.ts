import { useEffect, useState } from 'react';
import {
  formatOrderCountdown,
  formatVnd,
  maxFileMbForTier,
  planLabel,
  quickReplyLimitForTier,
  tierLabel,
  type BusinessBilling,
  type BusinessPlan,
  type BusinessTier,
  type PlanId,
} from './business-rules';

export {
  formatOrderCountdown,
  formatVnd,
  maxFileMbForTier,
  planLabel,
  quickReplyLimitForTier,
  tierLabel,
  type BusinessBilling,
  type BusinessPlan,
  type BusinessTier,
  type PlanId,
};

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

export interface Order {
  code: string;
  planId?: PlanId;
  tier?: BusinessTier;
  amount: number;
  account: string;
  bank: string;
  qrUrl: string;
  expiresAt?: string;
}

export interface BusinessCheckoutSignal {
  seq: number;
  orderCode?: string;
}

const ORDER_POLL_INTERVAL_MS = 2500;

export function useBusinessCheckout(
  request: <T>(path: string, body?: object) => Promise<T>,
  describeError: (e: unknown) => string,
  signal?: BusinessCheckoutSignal,
) {
  const [status, setStatus] = useState<BusinessStatus>();
  const [order, setOrder] = useState<Order>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [paid, setPaid] = useState(false);
  const [revision, setRevision] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);

  useEffect(() => {
    if (!signal || signal.seq <= 0) return;
    if (
      order &&
      signal.orderCode &&
      signal.orderCode.toUpperCase() === order.code.toUpperCase()
    ) {
      setOrder(undefined);
      setPaid(true);
    }
    setRevision((v) => v + 1);
  }, [signal?.seq]);

  useEffect(() => {
    const root = globalThis as {
      addEventListener?: (type: string, listener: () => void) => void;
      removeEventListener?: (type: string, listener: () => void) => void;
      document?: {
        visibilityState?: string;
        addEventListener?: (type: string, listener: () => void) => void;
        removeEventListener?: (type: string, listener: () => void) => void;
      };
    };
    if (!order || typeof root.addEventListener !== 'function') {
      return;
    }
    const onWake = () => {
      if (
        root.document?.visibilityState &&
        root.document.visibilityState !== 'visible'
      ) {
        return;
      }
      setRevision((v) => v + 1);
    };
    root.addEventListener('focus', onWake);
    root.document?.addEventListener?.('visibilitychange', onWake);
    return () => {
      root.removeEventListener?.('focus', onWake);
      root.document?.removeEventListener?.('visibilitychange', onWake);
    };
  }, [order]);

  useEffect(() => {
    if (!order?.expiresAt) {
      setRemainingSeconds(null);
      return;
    }
    const expiryMs = Date.parse(order.expiresAt);
    if (!Number.isFinite(expiryMs)) {
      setRemainingSeconds(null);
      return;
    }
    const updateRemaining = () => {
      const left = Math.ceil((expiryMs - Date.now()) / 1000);
      if (left <= 0) {
        setRemainingSeconds(0);
        setOrder(undefined);
        setError(
          'Mã QR thanh toán đã hết hạn sau 15 phút. Vui lòng chọn lại gói để lấy mã mới.',
        );
        return false;
      }
      setRemainingSeconds(left);
      return true;
    };
    if (!updateRemaining()) return;
    const interval = setInterval(() => {
      if (!updateRemaining()) clearInterval(interval);
    }, 1000);
    return () => clearInterval(interval);
  }, [order]);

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
      if (live && order) timer = setTimeout(refresh, ORDER_POLL_INTERVAL_MS);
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
    remainingSeconds,
    busy,
    error,
    paid,
    select,
    back: () => setOrder(undefined),
    retry: () => setRevision((v) => v + 1),
  };
}
