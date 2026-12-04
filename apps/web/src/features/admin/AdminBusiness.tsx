import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  CheckCircle2,
  Clock,
  Crown,
  Printer,
  QrCode,
  ReceiptText,
  RotateCw,
  Search,
  ShieldCheck,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import * as api from '../../lib/api';
import { formatDateTime } from './admin-export';
import { toCsvDocument } from './admin-report-builder';

export type AdminBusinessPlanId =
  | 'lite_monthly'
  | 'lite_yearly'
  | 'pro_monthly'
  | 'pro_yearly'
  | 'monthly'
  | 'yearly';

type AdminPlanFilter = 'all' | 'lite' | 'pro';

export interface AdminBusinessFilteredSummary {
  totalRevenue: number;
  paidOrders: number;
  pendingOrders: number;
  activeSubscribers: number;
}

export interface AdminBusinessSummary {
  totalRevenue: number;
  paidOrders: number;
  pendingOrders: number;
  activeSubscribers: number;
  activeProSubscribers: number;
  activeLiteSubscribers: number;
  monthlyRevenue: number;
  yearlyRevenue: number;
  monthlyPaid: number;
  yearlyPaid: number;
  liteRevenue: number;
  proRevenue: number;
  litePaid: number;
  proPaid: number;
}

export interface AdminBusinessOrderItem {
  code: string;
  userId: string;
  displayName: string;
  email: string;
  planId: AdminBusinessPlanId;
  amount: number;
  days: number;
  createdAt: string;
  transactionId: string | null;
  activeUntil: string | null;
  status: 'paid' | 'pending';
}

interface AdminBusinessResponse {
  summary: AdminBusinessSummary;
  filteredSummary?: AdminBusinessFilteredSummary;
  items: AdminBusinessOrderItem[];
}

const TIER_META: readonly {
  id: 'lite' | 'pro';
  label: string;
  short: string;
  tone: string;
}[] = [
  {
    id: 'lite',
    label: 'Business Lite',
    short: 'Lite',
    tone: 'tone-sage',
  },
  {
    id: 'pro',
    label: 'Business Pro',
    short: 'Pro',
    tone: 'tone-accent',
  },
];

function filterPlanLabel(plan: AdminPlanFilter) {
  switch (plan) {
    case 'all':
      return 'Tất cả gói';
    case 'lite':
      return 'Business Lite';
    case 'pro':
      return 'Business Pro';
  }
}

const avatarTones = ['peach', 'sage', 'lilac', 'sand'] as const;
function avatarTone(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return avatarTones[Math.abs(hash) % avatarTones.length];
}

function formatVnd(value: number) {
  return `${value.toLocaleString('vi-VN')}đ`;
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function isProPlan(planId: AdminBusinessPlanId) {
  return planId === 'pro_monthly' || planId === 'pro_yearly';
}

function isYearlyPlan(planId: AdminBusinessPlanId) {
  return (
    planId === 'yearly' || planId === 'lite_yearly' || planId === 'pro_yearly'
  );
}

function planName(planId: AdminBusinessPlanId) {
  const tier = isProPlan(planId) ? 'Business Pro' : 'Business Lite';
  return isYearlyPlan(planId)
    ? `PingPong ${tier} · Gói năm (365 ngày)`
    : `PingPong ${tier} · Gói tháng (30 ngày)`;
}

function shortPlanLabel(planId: AdminBusinessPlanId) {
  const tier = isProPlan(planId) ? 'Pro' : 'Lite';
  return isYearlyPlan(planId) ? `${tier} · Gói năm` : `${tier} · Gói tháng`;
}

function exportBusinessOrdersCsv(
  items: AdminBusinessOrderItem[],
  planFilter: AdminPlanFilter,
) {
  const rows: (string | number)[][] = [
    [
      'Mã đơn hàng',
      'Khách hàng',
      'Email',
      'Gói dịch vụ',
      'Số tiền (VNĐ)',
      'Số ngày',
      'Trạng thái',
      'Mã GD ngân hàng',
      'Ngày tạo',
      'Hiệu lực đến',
    ],
    ...items.map((item) => [
      item.code,
      item.displayName,
      item.email,
      planName(item.planId),
      item.amount,
      item.days,
      item.status === 'paid' ? 'Đã thanh toán' : 'Chờ thanh toán',
      item.transactionId ?? '',
      formatDateTime(item.createdAt),
      item.activeUntil ? formatDateTime(item.activeUntil) : '',
    ]),
  ];
  const csv = toCsvDocument(rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const suffix = planFilter === 'all' ? '' : `-${planFilter}`;
  link.download = `pingpong-business-orders${suffix}-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function printBusinessInvoice(
  order: AdminBusinessOrderItem,
  adminName: string,
) {
  const win = window.open('', '_blank', 'width=820,height=920');
  if (!win) return false;
  const issuedAt = formatDateTime(new Date().toISOString());
  const statusLabel =
    order.status === 'paid' ? 'ĐÃ THANH TOÁN' : 'CHỜ THANH TOÁN';
  const statusColor = order.status === 'paid' ? '#1e6f4c' : '#9c5b14';
  const statusBg = order.status === 'paid' ? '#e6f4ec' : '#fef1df';
  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>Hóa đơn ${escapeHtml(order.code)} - PingPong Business</title>
  <style>
    body { font-family: "Be Vietnam Pro", "Segoe UI", system-ui, -apple-system, sans-serif; color: #2c1e14; margin: 32px; background: #fff; }
    .invoice { max-width: 720px; margin: 0 auto; border: 1px solid #e6dacb; border-radius: 16px; padding: 32px; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid #efe6db; padding-bottom: 20px; margin-bottom: 24px; }
    .brand { font-size: 22px; font-weight: 800; color: #b75020; }
    .sub { color: #766250; font-size: 13px; margin-top: 4px; }
    .status { display: inline-block; padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; background: ${statusBg}; color: ${statusColor}; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 24px; font-size: 14px; }
    .box { background: #faf5ed; border: 1px solid #ece2d4; padding: 14px 16px; border-radius: 12px; }
    .box h4 { margin: 0 0 8px; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.05em; color: #766250; }
    .box p { margin: 4px 0; }
    table { width: 100%; border-collapse: collapse; margin: 16px 0 24px; font-size: 14px; }
    th, td { text-align: left; padding: 12px; border-bottom: 1px solid #efe6db; }
    th { background: #faf5ed; color: #766250; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.05em; }
    .right { text-align: right; }
    .total { font-size: 18px; font-weight: 800; color: #b75020; }
    .foot { display: flex; justify-content: space-between; font-size: 12.5px; color: #766250; border-top: 1px solid #efe6db; padding-top: 16px; }
    @media print { body { margin: 0; } .invoice { border: 0; } }
  </style>
</head>
<body>
  <div class="invoice">
    <div class="head">
      <div>
        <div class="brand">PingPong Business</div>
        <div class="sub">Chứng từ xác nhận thanh toán dịch vụ số</div>
      </div>
      <div class="right">
        <div class="status">${statusLabel}</div>
        <div class="sub">Mã đơn: <strong>${escapeHtml(order.code)}</strong></div>
      </div>
    </div>
    <div class="grid">
      <div class="box">
        <h4>Thông tin khách hàng</h4>
        <p><strong>${escapeHtml(order.displayName)}</strong></p>
        <p>${escapeHtml(order.email)}</p>
      </div>
      <div class="box">
        <h4>Thông tin đối soát SePay</h4>
        <p>Ngày tạo đơn: ${escapeHtml(formatDateTime(order.createdAt))}</p>
        <p>Mã GD ngân hàng: <strong>${escapeHtml(order.transactionId ?? 'Chưa ghi nhận')}</strong></p>
        <p>Hiệu lực đến: ${escapeHtml(order.activeUntil ? formatDateTime(order.activeUntil) : '—')}</p>
      </div>
    </div>
    <table>
      <thead>
        <tr>
          <th>Dịch vụ</th>
          <th>Thời hạn</th>
          <th class="right">Thành tiền</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>${escapeHtml(planName(order.planId))}</td>
          <td>${order.days} ngày</td>
          <td class="right"><strong>${escapeHtml(formatVnd(order.amount))}</strong></td>
        </tr>
        <tr>
          <td colspan="2" class="right"><strong>Tổng thanh toán (VNĐ)</strong></td>
          <td class="right total">${escapeHtml(formatVnd(order.amount))}</td>
        </tr>
      </tbody>
    </table>
    <div class="foot">
      <span>Người xuất chứng từ: ${escapeHtml(adminName)}</span>
      <span>Thời điểm xuất: ${escapeHtml(issuedAt)}</span>
    </div>
  </div>
  <script>window.onload = function () { window.print(); };</script>
</body>
</html>`;
  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}

function printBusinessRevenueReport(
  scoped: AdminBusinessFilteredSummary,
  overall: AdminBusinessSummary,
  items: AdminBusinessOrderItem[],
  scopeDescription: string,
  showTierTable: boolean,
  adminName: string,
) {
  const win = window.open('', '_blank', 'width=960,height=920');
  if (!win) return false;
  const issuedAt = formatDateTime(new Date().toISOString());
  const tierRows = [
    {
      label: 'Business Lite',
      revenue: overall.liteRevenue,
      paidOrders: overall.litePaid,
      activeSubscribers: overall.activeLiteSubscribers,
    },
    {
      label: 'Business Pro',
      revenue: overall.proRevenue,
      paidOrders: overall.proPaid,
      activeSubscribers: overall.activeProSubscribers,
    },
  ];
  const planRowsHtml = showTierTable
    ? `<h2>Cơ cấu doanh thu theo gói</h2>
      <table>
        <thead>
          <tr>
            <th>Gói dịch vụ</th>
            <th class="right">Đơn đã thanh toán</th>
            <th class="right">Hội viên còn hạn</th>
            <th class="right">Doanh thu</th>
            <th class="right">Tỷ trọng</th>
          </tr>
        </thead>
        <tbody>
          ${tierRows
            .map((entry) => {
              const share =
                overall.totalRevenue > 0
                  ? Math.round((entry.revenue / overall.totalRevenue) * 100)
                  : 0;
              return `<tr>
                <td><strong>${escapeHtml(entry.label)}</strong></td>
                <td class="right">${entry.paidOrders}</td>
                <td class="right">${entry.activeSubscribers}</td>
                <td class="right"><strong>${escapeHtml(formatVnd(entry.revenue))}</strong></td>
                <td class="right">${share}%</td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>`
    : '';

  const rowsHtml = items
    .map(
      (item, index) => `<tr>
        <td>${index + 1}</td>
        <td><code>${escapeHtml(item.code)}</code></td>
        <td><strong>${escapeHtml(item.displayName)}</strong><br /><small>${escapeHtml(item.email)}</small></td>
        <td>${escapeHtml(shortPlanLabel(item.planId))} (${item.days} ngày)</td>
        <td class="right"><strong>${escapeHtml(formatVnd(item.amount))}</strong></td>
        <td>${item.status === 'paid' ? 'Đã thanh toán' : 'Chờ thanh toán'}</td>
        <td>${escapeHtml(item.transactionId ?? '—')}</td>
        <td>${escapeHtml(formatDateTime(item.createdAt))}</td>
      </tr>`,
    )
    .join('');

  const shareOfTotal =
    overall.totalRevenue > 0
      ? Math.round((scoped.totalRevenue / overall.totalRevenue) * 100)
      : 0;

  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>Báo cáo doanh thu PingPong Business</title>
  <style>
    body { font-family: "Be Vietnam Pro", "Segoe UI", system-ui, sans-serif; color: #2c1e14; margin: 28px; background: #fff; font-size: 13px; }
    .report { max-width: 900px; margin: 0 auto; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #b75020; padding-bottom: 16px; margin-bottom: 20px; }
    h1 { margin: 0; font-size: 22px; color: #2c1e14; }
    h2 { margin: 20px 0 8px; font-size: 14px; color: #2c1e14; text-transform: uppercase; letter-spacing: 0.04em; }
    .eyebrow { font-size: 11px; font-weight: 700; color: #b75020; text-transform: uppercase; letter-spacing: 0.08em; margin-bottom: 4px; }
    .scope { margin-top: 6px; font-size: 12.5px; color: #766250; }
    .meta { text-align: right; color: #766250; font-size: 12px; line-height: 1.6; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 22px; }
    .kpi { background: #faf5ed; border: 1px solid #e6dacb; border-radius: 10px; padding: 12px 14px; }
    .kpi span { display: block; font-size: 11px; color: #766250; text-transform: uppercase; font-weight: 700; }
    .kpi strong { display: block; font-size: 18px; margin-top: 4px; color: #2c1e14; }
    .kpi small { display: block; font-size: 11px; color: #766250; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12px; }
    th, td { padding: 9px 10px; border-bottom: 1px solid #ece2d4; text-align: left; vertical-align: top; }
    th { background: #faf5ed; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.05em; color: #766250; }
    .right { text-align: right; }
    small { color: #766250; }
    .foot { margin-top: 24px; padding-top: 12px; border-top: 1px solid #e6dacb; display: flex; justify-content: space-between; color: #766250; font-size: 12px; }
    @media print { body { margin: 12mm; } }
  </style>
</head>
<body>
  <div class="report">
    <div class="head">
      <div>
        <div class="eyebrow">PingPong Admin · Báo cáo tài chính</div>
        <h1>Thống kê Doanh thu &amp; Giao dịch Business</h1>
        <div class="scope">Phạm vi báo cáo: <strong>${escapeHtml(scopeDescription)}</strong></div>
      </div>
      <div class="meta">
        <div>Người lập: <strong>${escapeHtml(adminName)}</strong></div>
        <div>Thời điểm xuất: ${escapeHtml(issuedAt)}</div>
      </div>
    </div>
    <div class="kpis">
      <div class="kpi">
        <span>Doanh thu (theo bộ lọc)</span>
        <strong>${escapeHtml(formatVnd(scoped.totalRevenue))}</strong>
        <small>${showTierTable ? `Pro: ${escapeHtml(formatVnd(overall.proRevenue))} · Lite: ${escapeHtml(formatVnd(overall.liteRevenue))}` : `Chiếm ${shareOfTotal}% tổng (${escapeHtml(formatVnd(overall.totalRevenue))})`}</small>
      </div>
      <div class="kpi">
        <span>Đơn thành công</span>
        <strong>${scoped.paidOrders}</strong>
        <small>${showTierTable ? `${overall.proPaid} Pro · ${overall.litePaid} Lite` : `Trong phạm vi đang lọc`}</small>
      </div>
      <div class="kpi">
        <span>Hội viên hoạt động</span>
        <strong>${scoped.activeSubscribers}</strong>
        <small>${showTierTable ? `${overall.activeProSubscribers} Pro · ${overall.activeLiteSubscribers} Lite` : `Còn hạn thuộc gói đang lọc`}</small>
      </div>
      <div class="kpi">
        <span>Đơn chờ thanh toán</span>
        <strong>${scoped.pendingOrders}</strong>
        <small>Chưa phát sinh GD</small>
      </div>
    </div>
    ${planRowsHtml}
    <h2>Danh sách giao dịch chi tiết</h2>
    <table>
      <thead>
        <tr>
          <th>#</th>
          <th>Mã đơn</th>
          <th>Khách hàng</th>
          <th>Gói dịch vụ</th>
          <th class="right">Số tiền</th>
          <th>Trạng thái</th>
          <th>Mã GD ngân hàng</th>
          <th>Ngày tạo</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || '<tr><td colspan="8">Không có giao dịch nào trong danh sách hiện tại.</td></tr>'}
      </tbody>
    </table>
    <div class="foot">
      <span>Nguồn dữ liệu: Bảng đối soát business_orders (VietQR SePay)</span>
      <span>Tổng số dòng kết xuất: ${items.length}</span>
    </div>
  </div>
  <script>window.onload = function () { window.print(); };</script>
</body>
</html>`;
  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}

export function AdminBusiness({
  adminName,
  onNotify,
  onExpired,
}: {
  adminName: string;
  onNotify: (message: string) => void;
  onExpired: () => void;
}) {
  const [data, setData] = useState<AdminBusinessResponse>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [queryInput, setQueryInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'pending'>(
    'all',
  );
  const [planFilter, setPlanFilter] = useState<AdminPlanFilter>('all');

  const load = useCallback(
    async (
      nextQuery = appliedQuery,
      nextStatus = statusFilter,
      nextPlan = planFilter,
    ) => {
      setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams({
          status: nextStatus,
          plan: nextPlan,
          limit: '100',
        });
        if (nextQuery.trim()) params.set('query', nextQuery.trim());
        const result = await api.authenticated<AdminBusinessResponse>(
          `/admin/business/orders?${params.toString()}`,
        );
        setData(result);
      } catch (e) {
        if (e instanceof api.ApiError && e.status === 401) {
          onExpired();
          return;
        }
        setError(api.errorMessage(e));
      } finally {
        setLoading(false);
      }
    },
    [appliedQuery, statusFilter, planFilter, onExpired],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const summary: AdminBusinessSummary = data?.summary ?? {
    totalRevenue: 0,
    paidOrders: 0,
    pendingOrders: 0,
    activeSubscribers: 0,
    activeProSubscribers: 0,
    activeLiteSubscribers: 0,
    monthlyRevenue: 0,
    yearlyRevenue: 0,
    monthlyPaid: 0,
    yearlyPaid: 0,
    liteRevenue: 0,
    proRevenue: 0,
    litePaid: 0,
    proPaid: 0,
  };
  const filteredSummary: AdminBusinessFilteredSummary =
    data?.filteredSummary ?? {
      totalRevenue: summary.totalRevenue,
      paidOrders: summary.paidOrders,
      pendingOrders: summary.pendingOrders,
      activeSubscribers: summary.activeSubscribers,
    };
  const tierStats = {
    lite: {
      revenue: summary.liteRevenue,
      paidOrders: summary.litePaid,
    },
    pro: {
      revenue: summary.proRevenue,
      paidOrders: summary.proPaid,
    },
  };
  const items = data?.items ?? [];
  const isFiltered = Boolean(
    appliedQuery.trim() || statusFilter !== 'all' || planFilter !== 'all',
  );
  const activeSummary = isFiltered ? filteredSummary : summary;
  const totalOrders = activeSummary.paidOrders + activeSummary.pendingOrders;
  const conversionRate =
    totalOrders > 0
      ? Math.round((activeSummary.paidOrders / totalOrders) * 100)
      : 0;
  const avgOrderValue =
    activeSummary.paidOrders > 0
      ? Math.round(activeSummary.totalRevenue / activeSummary.paidOrders)
      : 0;
  const filteredRevenueShare =
    summary.totalRevenue > 0
      ? Math.round((activeSummary.totalRevenue / summary.totalRevenue) * 100)
      : 0;
  const hasFilters = Boolean(
    queryInput.trim() ||
    appliedQuery.trim() ||
    statusFilter !== 'all' ||
    planFilter !== 'all',
  );

  const selectPlanFilter = (next: AdminPlanFilter) => {
    setPlanFilter(next);
    void load(appliedQuery, statusFilter, next);
  };

  const scopeParts = [filterPlanLabel(planFilter)];
  if (statusFilter === 'paid') scopeParts.push('Đã thanh toán');
  else if (statusFilter === 'pending') scopeParts.push('Chờ thanh toán');
  if (appliedQuery.trim()) scopeParts.push(`Từ khóa "${appliedQuery.trim()}"`);
  const scopeDescription = scopeParts.join(' · ');

  const kpiCards = [
    {
      title:
        planFilter === 'all'
          ? 'Tổng doanh thu Business'
          : `Doanh thu · ${filterPlanLabel(planFilter)}`,
      value: loading && !data ? '…' : formatVnd(activeSummary.totalRevenue),
      badge:
        activeSummary.paidOrders > 0
          ? `${activeSummary.paidOrders} GD thành công`
          : 'VietQR SePay',
      tone: 'positive' as const,
      icon: Wallet,
      color: 'peach',
      foot: isFiltered
        ? `Chiếm ${filteredRevenueShare}% tổng doanh thu (${formatVnd(summary.totalRevenue)})`
        : `Pro: ${formatVnd(summary.proRevenue)} · Lite: ${formatVnd(summary.liteRevenue)}`,
    },
    {
      title: 'Đơn đã thanh toán',
      value:
        loading && !data
          ? '…'
          : activeSummary.paidOrders.toLocaleString('vi-VN'),
      badge:
        totalOrders > 0 ? `Hoàn tất ${conversionRate}%` : 'Sẵn sàng đối soát',
      tone: 'positive' as const,
      icon: CheckCircle2,
      color: 'sage',
      foot: isFiltered
        ? `Trong phạm vi: ${filterPlanLabel(planFilter)}`
        : `${summary.proPaid} đơn Pro · ${summary.litePaid} đơn Lite`,
    },
    {
      title: 'Business đang hoạt động',
      value:
        loading && !data
          ? '…'
          : activeSummary.activeSubscribers.toLocaleString('vi-VN'),
      badge:
        activeSummary.activeSubscribers > 0
          ? 'Đang hiệu lực'
          : '0 hội viên active',
      tone: 'neutral' as const,
      icon: Crown,
      color: 'lilac',
      foot: isFiltered
        ? 'Hội viên còn hạn của gói đang lọc'
        : `${summary.activeProSubscribers} hội viên Pro · ${summary.activeLiteSubscribers} hội viên Lite`,
    },
    {
      title: 'Đơn chờ thanh toán',
      value:
        loading && !data
          ? '…'
          : activeSummary.pendingOrders.toLocaleString('vi-VN'),
      badge:
        activeSummary.pendingOrders > 0
          ? 'Chờ chuyển khoản'
          : 'Không có đơn treo',
      tone:
        activeSummary.pendingOrders > 0
          ? ('warning' as const)
          : ('positive' as const),
      icon: Clock,
      color: 'sand',
      foot: 'Đơn đã khởi tạo mã QR chưa ghi nhận tiền vào',
    },
  ];

  return (
    <>
      <div
        className="admin-plan-bar"
        role="group"
        aria-label="Lọc nhanh theo gói Business"
      >
        <button
          type="button"
          className={`admin-plan-chip ${planFilter === 'all' ? 'is-active' : ''}`}
          onClick={() => selectPlanFilter('all')}
        >
          <span>Tất cả gói</span>
          <small>{summary.paidOrders}</small>
        </button>
        {TIER_META.map((meta) => {
          const entry = tierStats[meta.id];
          return (
            <button
              key={meta.id}
              type="button"
              className={`admin-plan-chip ${planFilter === meta.id ? 'is-active' : ''}`}
              onClick={() =>
                selectPlanFilter(planFilter === meta.id ? 'all' : meta.id)
              }
            >
              <span>{meta.label}</span>
              <small>{entry.paidOrders}</small>
            </button>
          );
        })}
      </div>

      <div className="admin-metrics">
        {kpiCards.map((card) => (
          <article className="admin-metric" key={card.title}>
            <div>
              <span>{card.title}</span>
              <span className={`admin-metric-icon ${card.color}`}>
                <card.icon size={19} aria-hidden="true" />
              </span>
            </div>
            <strong>{card.value}</strong>
            <p>
              <span className={`admin-${card.tone}`}>{card.badge}</span>{' '}
              <span>{card.foot}</span>
            </p>
          </article>
        ))}
      </div>

      <div className="admin-breakdown-grid">
        <section
          className="admin-panel"
          aria-label="Cơ cấu doanh thu theo từng gói"
        >
          <div className="admin-panel-heading">
            <div>
              <h2>Cơ cấu doanh thu từng gói</h2>
              <p>
                Bấm trực tiếp vào từng gói để lọc danh sách giao dịch, xem KPI
                và in báo cáo riêng cho gói đó.
              </p>
            </div>
          </div>
          <div className="admin-breakdown-body">
            <div className="admin-stacked-bar" aria-hidden="true">
              {TIER_META.map((meta) => {
                const rev = tierStats[meta.id].revenue;
                const width =
                  summary.totalRevenue > 0
                    ? (rev / summary.totalRevenue) * 100
                    : 50;
                return (
                  <span
                    key={meta.id}
                    className={meta.tone}
                    style={{ width: `${width}%` }}
                  />
                );
              })}
            </div>
            <ul className="admin-dist-list">
              {TIER_META.map((meta) => {
                const entry = tierStats[meta.id];
                const rev = entry.revenue;
                const paidCount = entry.paidOrders;
                const share =
                  summary.totalRevenue > 0
                    ? Math.round((rev / summary.totalRevenue) * 100)
                    : 0;
                const isSelected = planFilter === meta.id;
                return (
                  <li
                    key={meta.id}
                    className={`is-clickable ${isSelected ? 'is-selected' : ''}`}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isSelected}
                    onClick={() =>
                      selectPlanFilter(isSelected ? 'all' : meta.id)
                    }
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        selectPlanFilter(isSelected ? 'all' : meta.id);
                      }
                    }}
                  >
                    <span className="admin-dist-label">
                      <i className={meta.tone} />
                      {meta.label}
                    </span>
                    <div className="admin-dist-bar" aria-hidden="true">
                      <span
                        className={meta.tone}
                        style={{ width: `${share}%` }}
                      />
                    </div>
                    <span className="admin-dist-val">
                      <strong>{formatVnd(rev)}</strong>
                      <small>
                        {paidCount} đơn · {share}%
                      </small>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        <section
          className="admin-panel"
          aria-label="Chỉ số đối soát thanh toán"
        >
          <div className="admin-panel-heading">
            <div>
              <h2>Hiệu suất &amp; Đối soát SePay</h2>
              <p>
                Theo dõi giá trị đơn hàng trung bình và cơ chế xác thực giao
                dịch tự động.
              </p>
            </div>
          </div>
          <div className="admin-ops-grid">
            <div className="admin-ops-card">
              <div className="admin-ops-head">
                <TrendingUp size={15} aria-hidden="true" />
                <span>Giá trị đơn TB (AOV)</span>
              </div>
              <strong>{formatVnd(avgOrderValue)}</strong>
              <small>
                Trung bình trên mỗi đơn đã nhận tiền thành công qua ngân hàng.
              </small>
            </div>
            <div className="admin-ops-card">
              <div className="admin-ops-head">
                <QrCode size={15} aria-hidden="true" />
                <span>Tỷ lệ chuyển đổi QR</span>
              </div>
              <strong>{conversionRate}%</strong>
              <small>
                {activeSummary.paidOrders}/{totalOrders} mã đơn PPG khởi tạo đã
                hoàn tất chuyển khoản.
              </small>
            </div>
            <div className="admin-ops-card">
              <div className="admin-ops-head">
                <ShieldCheck size={15} aria-hidden="true" />
                <span>Chống ghi trùng GD</span>
              </div>
              <strong>Idempotent</strong>
              <small>
                Khóa dòng UPDLOCK + ràng buộc duy nhất theo mã transaction_id.
              </small>
            </div>
            <div className="admin-ops-card">
              <div className="admin-ops-head">
                <ReceiptText size={15} aria-hidden="true" />
                <span>Chứng từ &amp; Báo cáo</span>
              </div>
              <strong>CSV · A4 PDF</strong>
              <small>
                Hỗ trợ kết xuất bảng kê Excel và in chứng từ cho từng đơn lẻ.
              </small>
            </div>
          </div>
        </section>
      </div>

      <section
        className="admin-panel"
        aria-label="Danh sách giao dịch và hóa đơn Business"
      >
        <div className="admin-panel-heading">
          <div>
            <h2>
              Danh sách giao dịch &amp; hóa đơn{' '}
              <span className="admin-total">{items.length}</span>
            </h2>
            <p>
              Đối soát đơn thanh toán SePay theo mã PPG, xuất bảng kê CSV hoặc
              in hóa đơn chứng từ cho từng khách hàng.
            </p>
          </div>
          <div className="admin-heading-actions">
            <button
              type="button"
              className="admin-button"
              disabled={loading}
              onClick={() => void load()}
            >
              <RotateCw size={15} aria-hidden="true" />
              Làm mới
            </button>
            <button
              type="button"
              className="admin-button"
              disabled={loading}
              onClick={() => {
                const ok = printBusinessRevenueReport(
                  activeSummary,
                  summary,
                  items,
                  scopeDescription,
                  !isFiltered,
                  adminName,
                );
                if (!ok) {
                  onNotify(
                    'Trình duyệt đã chặn cửa sổ in. Hãy cho phép popup rồi thử lại.',
                  );
                }
              }}
            >
              <Printer size={15} aria-hidden="true" />
              {planFilter === 'all' ? 'In báo cáo A4' : 'In báo cáo gói này'}
            </button>
            <button
              type="button"
              className="admin-button primary"
              disabled={!items.length}
              onClick={() => {
                exportBusinessOrdersCsv(items, planFilter);
                onNotify(
                  `Đã xuất ${items.length} đơn hàng (${filterPlanLabel(planFilter)}) ra CSV.`,
                );
              }}
            >
              <ArrowDownToLine size={15} aria-hidden="true" />
              Xuất bảng kê CSV
            </button>
          </div>
        </div>

        <form
          className="admin-filters"
          onSubmit={(event) => {
            event.preventDefault();
            setAppliedQuery(queryInput);
            void load(queryInput, statusFilter, planFilter);
          }}
        >
          <label className="admin-search">
            <Search size={17} aria-hidden="true" />
            <span className="admin-sr">
              Tìm mã đơn PPG, tên khách hàng, email hoặc mã giao dịch
            </span>
            <input
              type="search"
              maxLength={100}
              placeholder="Tìm mã đơn PPG..., tên, email hoặc mã GD ngân hàng…"
              value={queryInput}
              onChange={(event) => setQueryInput(event.target.value)}
            />
          </label>
          <select
            aria-label="Lọc trạng thái thanh toán"
            value={statusFilter}
            onChange={(event) => {
              const next = event.target.value as 'all' | 'paid' | 'pending';
              setStatusFilter(next);
              void load(appliedQuery, next, planFilter);
            }}
          >
            <option value="all">Tất cả trạng thái</option>
            <option value="paid">Đã thanh toán</option>
            <option value="pending">Chờ thanh toán</option>
          </select>
          <select
            aria-label="Lọc theo gói dịch vụ"
            value={planFilter}
            onChange={(event) => {
              const next = event.target.value as AdminPlanFilter;
              setPlanFilter(next);
              void load(appliedQuery, statusFilter, next);
            }}
          >
            <option value="all">Tất cả gói</option>
            <option value="lite">Business Lite</option>
            <option value="pro">Business Pro</option>
          </select>
          <button
            type="submit"
            className="admin-button primary"
            disabled={loading}
          >
            Tìm kiếm
          </button>
          {hasFilters && (
            <button
              type="button"
              className="admin-button"
              disabled={loading}
              onClick={() => {
                setQueryInput('');
                setAppliedQuery('');
                setStatusFilter('all');
                setPlanFilter('all');
                void load('', 'all', 'all');
              }}
            >
              Đặt lại
            </button>
          )}
        </form>

        {error && (
          <div className="admin-inline-alert danger" role="alert">
            {error}
          </div>
        )}

        <div className="admin-table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">MÃ ĐƠN &amp; MÃ GD</th>
                <th scope="col">KHÁCH HÀNG</th>
                <th scope="col">GÓI ĐĂNG KÝ</th>
                <th scope="col">SỐ TIỀN</th>
                <th scope="col">TRẠNG THÁI</th>
                <th scope="col">THỜI GIAN &amp; HIỆU LỰC</th>
                <th scope="col">CHỨNG TỪ</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.code}>
                  <td>
                    <code className="admin-uuid">{item.code}</code>
                    <small>
                      GD: {item.transactionId ? item.transactionId : 'Chưa có'}
                    </small>
                  </td>
                  <td>
                    <div className="admin-person">
                      <span
                        className={`admin-avatar ${avatarTone(item.userId)}`}
                      >
                        {item.displayName.slice(0, 1).toUpperCase()}
                      </span>
                      <div>
                        <strong>{item.displayName}</strong>
                        <small>{item.email}</small>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span
                      className={`admin-role-pill ${isProPlan(item.planId) ? 'is-admin' : ''}`}
                    >
                      {shortPlanLabel(item.planId)} · {item.days}d
                    </span>
                  </td>
                  <td>
                    <strong>{formatVnd(item.amount)}</strong>
                  </td>
                  <td>
                    <span
                      className={`admin-status ${item.status === 'paid' ? 'active' : 'open'}`}
                    >
                      <i />
                      {item.status === 'paid'
                        ? 'Đã thanh toán'
                        : 'Chờ thanh toán'}
                    </span>
                  </td>
                  <td>
                    <div>Tạo: {formatDateTime(item.createdAt)}</div>
                    <small>
                      Hạn:{' '}
                      {item.activeUntil
                        ? formatDateTime(item.activeUntil)
                        : 'Chưa kích hoạt'}
                    </small>
                  </td>
                  <td>
                    <div className="admin-row-actions">
                      <button
                        type="button"
                        className="admin-mini-btn"
                        onClick={() => {
                          const ok = printBusinessInvoice(item, adminName);
                          if (!ok) {
                            onNotify(
                              'Trình duyệt đã chặn cửa sổ in. Hãy cho phép popup rồi thử lại.',
                            );
                          }
                        }}
                      >
                        <Printer size={14} aria-hidden="true" />
                        In hóa đơn
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {!loading && !items.length && (
            <div className="admin-empty">
              <ReceiptText size={26} aria-hidden="true" />
              <h3>Chưa có đơn hàng Business nào khớp bộ lọc</h3>
              <p>
                Khi người dùng khởi tạo mã VietQR hoặc hoàn tất thanh toán qua
                SePay, giao dịch sẽ tự động hiển thị tại đây để đối soát và xuất
                hóa đơn.
              </p>
            </div>
          )}
        </div>

        <div className="admin-table-footer">
          <span>
            {loading && !data
              ? 'Đang đồng bộ danh sách giao dịch Business…'
              : `Đang hiển thị ${items.length} giao dịch (${activeSummary.paidOrders} đã thanh toán · ${activeSummary.pendingOrders} chờ thanh toán)`}
          </span>
          <span>Cổng đối soát: SePay VietQR</span>
        </div>
      </section>
    </>
  );
}
