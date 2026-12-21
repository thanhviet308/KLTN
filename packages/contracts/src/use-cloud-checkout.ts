import { useEffect, useRef, useState } from 'react';
import type { CloudAccess, CloudPlan, CloudRequest } from './cloud';
import type { DemoInvoice } from './use-business-checkout';

type Status = CloudAccess & { plans: CloudPlan[]; orderPaid: boolean };
interface CloudOrder {
  code: string;
  amount: number;
  bank: string;
  account: string;
  qrUrl: string;
  expiresAt: string;
}

export function useCloudCheckout(
  api: { authenticated: CloudRequest; errorMessage: (e: unknown) => string },
  onPaid: () => void,
) {
  const [status, setStatus] = useState<Status>();
  const [billing, setBilling] = useState<CloudPlan['billing']>('monthly');
  const [order, setOrder] = useState<CloudOrder>();
  const [remaining, setRemaining] = useState(0);
  const [paid, setPaid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [invoiceError, setInvoiceError] = useState('');
  const [invoices, setInvoices] = useState<DemoInvoice[]>([]);
  const callback = useRef(onPaid);
  callback.current = onPaid;
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const next = await api.authenticated<Status>(
          '/cloud/plans' + (order ? '?order=' + order.code : ''),
        );
        if (!live) return;
        setStatus(next);
        setError('');
        if (order && next.orderPaid) {
          setPaid(true);
          setOrder(undefined);
          callback.current();
          return;
        }
      } catch (e) {
        if (live) setError(api.errorMessage(e));
      }
      if (live && order && Date.parse(order.expiresAt) + 300000 > Date.now())
        timer = setTimeout(refresh, 3000);
    }
    void refresh();
    if (!order)
      void api
        .authenticated<DemoInvoice[]>('/cloud/invoices')
        .then((rows) => {
          if (live) {
            setInvoices(rows);
            setInvoiceError('');
          }
        })
        .catch(() => {
          if (live) setInvoiceError('Không tải được hóa đơn Cloud.');
        });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [api, order, attempt]);
  useEffect(() => {
    if (!order) return;
    const timer = setInterval(
      () =>
        setRemaining(
          Math.max(
            0,
            Math.ceil((Date.parse(order.expiresAt) - Date.now()) / 1000),
          ),
        ),
      1000,
    );
    return () => clearInterval(timer);
  }, [order]);
  async function buy(plan: CloudPlan) {
    if (busy) return;
    setBusy(true);
    setError('');
    setPaid(false);
    try {
      const next = await api.authenticated<CloudOrder>('/cloud/orders', {
        plan: plan.id,
        revision: plan.revision,
      });
      setRemaining(
        Math.max(
          0,
          Math.ceil((Date.parse(next.expiresAt) - Date.now()) / 1000),
        ),
      );
      setOrder(next);
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return {
    status,
    billing,
    setBilling,
    plans: status?.plans.filter((p) => p.billing === billing) ?? [],
    order,
    remaining,
    paid,
    busy,
    error: error || (!order ? invoiceError : ''),
    invoices,
    buy,
    back: () => setOrder(undefined),
    retry: () => setAttempt((n) => n + 1),
  };
}
