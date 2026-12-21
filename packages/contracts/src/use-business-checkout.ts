import { useEffect, useRef, useState } from 'react';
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

export interface InvoiceBuyer {
  kind: 'personal' | 'business';
  name: string;
  address: string;
  identifier: string;
}
export interface DemoInvoice {
  number: string;
  issuedAt: string;
  planId: PlanId | import('./cloud').CloudPlanId;
  buyer: InvoiceBuyer | null;
  net: number;
  rate: number;
  tax: number;
  total: number;
}
export function invoiceLines(invoice: DemoInvoice) {
  const { buyer } = invoice;
  return [
    ['Số hóa đơn', invoice.number],
    [
      'Ngày lập',
      new Date(invoice.issuedAt).toLocaleString('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
      }),
    ],
    ['Bên bán', 'PingPong (mô phỏng)'],
    ['Người mua', buyer?.name ?? 'Bán cho người tiêu dùng'],
    ...(buyer
      ? [
          [
            buyer.kind === 'personal' ? 'Số định danh' : 'Mã số thuế',
            buyer.identifier,
          ],
          ['Địa chỉ', buyer.address],
        ]
      : []),
    ['Dịch vụ', planLabel(invoice.planId)],
    ['Tiền trước thuế', formatVnd(invoice.net)],
    [`Thuế GTGT minh họa (${invoice.rate}%)`, formatVnd(invoice.tax)],
    ['Tổng thanh toán', formatVnd(invoice.total)],
  ];
}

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
  const [buyer, setBuyer] = useState<InvoiceBuyer>();
  const [invoices, setInvoices] = useState<DemoInvoice[]>();
  const [invoiceError, setInvoiceError] = useState('');
  const [history, setHistory] = useState(false);
  function chooseBuyer(kind?: InvoiceBuyer['kind']) {
    setBuyer(
      kind ? { kind, name: '', identifier: '', address: '' } : undefined,
    );
  }
  const personal = buyer?.kind === 'personal';
  const fields = [
    {
      key: 'name',
      label: personal ? 'Họ và tên' : 'Tên doanh nghiệp',
      max: 160,
    },
    {
      key: 'identifier',
      label: personal
        ? 'Số định danh (12 chữ số)'
        : 'Mã số thuế (10 số hoặc 10 số-3 số)',
      max: personal ? 12 : 14,
    },
    { key: 'address', label: 'Địa chỉ', max: 300 },
  ] as const;
  useEffect(() => {
    if (paid) {
      setBuyer(undefined);
      setHistory(true);
    }
  }, [paid]);
  useEffect(() => {
    if (!history || order) return;
    let live = true;
    setInvoiceError('');
    setInvoices(undefined);
    request<DemoInvoice[]>('/business/invoices')
      .then((rows) => {
        if (live) setInvoices(rows);
      })
      .catch((e) => {
        if (live) setInvoiceError(describeError(e));
      });
    return () => {
      live = false;
    };
  }, [history, order, paid, request, describeError]);
  const [revision, setRevision] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const preserveErrorRef = useRef(false);

  useEffect(() => {
    if (!signal || signal.seq <= 0) return;
    if (
      order &&
      signal.orderCode &&
      signal.orderCode.toUpperCase() === order.code.toUpperCase()
    ) {
      preserveErrorRef.current = false;
      setError('');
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
        preserveErrorRef.current = true;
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
    const initialPreserveError = preserveErrorRef.current;
    preserveErrorRef.current = false;
    async function refresh(options?: { preserveError?: boolean }) {
      try {
        const next = await request<BusinessStatus>(
          order
            ? '/business?order=' + encodeURIComponent(order.code)
            : '/business',
        );
        if (!live) return;
        setStatus(next);
        if (!options?.preserveError) setError('');
        if (order && next.orderPaid) {
          setOrder(undefined);
          setPaid(true);
          return;
        }
      } catch (e) {
        if (live) setError(describeError(e));
      }
      if (live && order)
        timer = setTimeout(() => void refresh(), ORDER_POLL_INTERVAL_MS);
    }
    void refresh({ preserveError: initialPreserveError });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [request, describeError, order, revision]);

  async function select(id: PlanId) {
    if (busy) return;
    if (
      buyer &&
      (!buyer.name.trim() ||
        !buyer.address.trim() ||
        !(personal ? /^\d{12}$/ : /^\d{10}(-\d{3})?$/).test(
          buyer.identifier.trim(),
        ))
    ) {
      setError(
        'Hãy điền đủ thông tin hóa đơn và kiểm tra ' +
          fields[1].label.toLowerCase() +
          '.',
      );
      return;
    }
    preserveErrorRef.current = false;
    setHistory(false);
    setBusy(true);
    setPaid(false);
    setError('');
    try {
      setOrder(
        await request<Order>(
          '/business/orders',
          buyer ? { plan: id, buyer } : { plan: id },
        ),
      );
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
    invoice: {
      buyer,
      setBuyer,
      chooseBuyer,
      fields,
      history,
      setHistory,
      invoices,
      invoiceError,
    },
    select,
    back: () => {
      preserveErrorRef.current = false;
      setError('');
      setOrder(undefined);
    },
    retry: () => {
      preserveErrorRef.current = false;
      setError('');
      setRevision((v) => v + 1);
    },
  };
}
