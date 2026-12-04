import { useEffect, useState } from 'react';

type PlanId = 'monthly' | 'yearly';
interface BusinessStatus {
  plans: { id: PlanId; amount: number; days: number }[];
  expiresAt: string | null;
  orderPaid: boolean;
}
interface Order {
  code: string;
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
export const planLabel = (plan: PlanId) =>
  plan === 'monthly' ? 'Gói tháng' : 'Gói năm';
export const formatVnd = (amount: number) =>
  amount.toLocaleString('vi-VN') + 'đ';
