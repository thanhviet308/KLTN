import { useCallback, useEffect, useRef, useState } from 'react';
import { InvoiceDialog } from '../home/DemoInvoiceView';
import { planLabel } from '@chat/contracts/business-rules';
import type { CloudPlanId } from '@chat/contracts/cloud';
import type { DemoInvoice } from '@chat/contracts';
import {
  ArrowDownToLine,
  Calendar,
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
type AdminPeriodPreset =
  'all' | 'today' | 'week' | 'month' | 'quarter' | 'year' | 'custom';

const PERIOD_PRESETS: readonly { id: AdminPeriodPreset; label: string }[] = [
  { id: 'all', label: 'Toàn thời gian' },
  { id: 'today', label: 'Hôm nay' },
  { id: 'week', label: 'Tuần này' },
  { id: 'month', label: 'Tháng này' },
  { id: 'quarter', label: 'Quý này' },
  { id: 'year', label: 'Năm nay' },
];

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

function vnDateParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = Number(parts.find((p) => p.type === 'year')?.value ?? 2026);
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? 1);
  const day = Number(parts.find((p) => p.type === 'day')?.value ?? 1);
  return { year, month, day };
}

function toVnIsoBound(
  year: number,
  month: number,
  day: number,
  endOfDay: boolean,
) {
  const time = endOfDay ? '23:59:59.999' : '00:00:00.000';
  return new Date(
    `${year}-${pad2(month)}-${pad2(day)}T${time}+07:00`,
  ).toISOString();
}

function formatIsoDayVn(isoDay: string) {
  const m = isoDay.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : isoDay;
}

function resolveBusinessPeriodRange(
  preset: AdminPeriodPreset,
  customFrom: string,
  customTo: string,
): {
  from?: string;
  to?: string;
  fromDay: string;
  toDay: string;
  label: string;
} {
  if (preset === 'all') {
    return { fromDay: '', toDay: '', label: 'Toàn thời gian' };
  }
  const now = new Date();
  const { year, month, day } = vnDateParts(now);

  if (preset === 'today') {
    const todayStr = `${year}-${pad2(month)}-${pad2(day)}`;
    return {
      from: toVnIsoBound(year, month, day, false),
      to: toVnIsoBound(year, month, day, true),
      fromDay: todayStr,
      toDay: todayStr,
      label: `Hôm nay (${pad2(day)}/${pad2(month)}/${year})`,
    };
  }
  if (preset === 'week') {
    const anchor = new Date(Date.UTC(year, month - 1, day));
    const dow = (anchor.getUTCDay() + 6) % 7; // Monday = 0
    const start = new Date(Date.UTC(year, month - 1, day - dow));
    const end = new Date(Date.UTC(year, month - 1, day - dow + 6));
    const sy = start.getUTCFullYear();
    const sm = start.getUTCMonth() + 1;
    const sd = start.getUTCDate();
    const ey = end.getUTCFullYear();
    const em = end.getUTCMonth() + 1;
    const ed = end.getUTCDate();
    return {
      from: toVnIsoBound(sy, sm, sd, false),
      to: toVnIsoBound(ey, em, ed, true),
      fromDay: `${sy}-${pad2(sm)}-${pad2(sd)}`,
      toDay: `${ey}-${pad2(em)}-${pad2(ed)}`,
      label: `Tuần này (${pad2(sd)}/${pad2(sm)} – ${pad2(ed)}/${pad2(em)}/${ey})`,
    };
  }
  if (preset === 'month') {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return {
      from: toVnIsoBound(year, month, 1, false),
      to: toVnIsoBound(year, month, lastDay, true),
      fromDay: `${year}-${pad2(month)}-01`,
      toDay: `${year}-${pad2(month)}-${pad2(lastDay)}`,
      label: `Tháng ${pad2(month)}/${year}`,
    };
  }
  if (preset === 'quarter') {
    const q = Math.floor((month - 1) / 3) + 1;
    const startMonth = (q - 1) * 3 + 1;
    const endMonth = startMonth + 2;
    const lastDay = new Date(Date.UTC(year, endMonth, 0)).getUTCDate();
    return {
      from: toVnIsoBound(year, startMonth, 1, false),
      to: toVnIsoBound(year, endMonth, lastDay, true),
      fromDay: `${year}-${pad2(startMonth)}-01`,
      toDay: `${year}-${pad2(endMonth)}-${pad2(lastDay)}`,
      label: `Quý ${q}/${year}`,
    };
  }
  if (preset === 'year') {
    return {
      from: toVnIsoBound(year, 1, 1, false),
      to: toVnIsoBound(year, 12, 31, true),
      fromDay: `${year}-01-01`,
      toDay: `${year}-12-31`,
      label: `Năm ${year}`,
    };
  }
  // custom
  const fromMatch = customFrom.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const toMatch = customTo.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const from = fromMatch
    ? toVnIsoBound(
        Number(fromMatch[1]),
        Number(fromMatch[2]),
        Number(fromMatch[3]),
        false,
      )
    : undefined;
  const to = toMatch
    ? toVnIsoBound(
        Number(toMatch[1]),
        Number(toMatch[2]),
        Number(toMatch[3]),
        true,
      )
    : undefined;
  if (customFrom && customTo) {
    return {
      from,
      to,
      fromDay: customFrom,
      toDay: customTo,
      label: `Từ ${formatIsoDayVn(customFrom)} đến ${formatIsoDayVn(customTo)}`,
    };
  }
  if (customFrom) {
    return {
      from,
      fromDay: customFrom,
      toDay: '',
      label: `Từ ${formatIsoDayVn(customFrom)}`,
    };
  }
  if (customTo) {
    return {
      to,
      fromDay: '',
      toDay: customTo,
      label: `Đến ${formatIsoDayVn(customTo)}`,
    };
  }
  return { fromDay: '', toDay: '', label: 'Tùy chọn ngày' };
}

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

function compactPlanLabel(planId: AdminBusinessPlanId) {
  const tier = isProPlan(planId) ? 'Pro' : 'Lite';
  return isYearlyPlan(planId) ? `${tier} · Năm` : `${tier} · Tháng`;
}

function formatCompactDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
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

function readThreeDigits(n: number, showLeadingZero: boolean) {
  const digits = [
    'không',
    'một',
    'hai',
    'ba',
    'bốn',
    'năm',
    'sáu',
    'bảy',
    'tám',
    'chín',
  ];
  const h = Math.floor(n / 100);
  const t = Math.floor((n % 100) / 10);
  const u = n % 10;
  const parts: string[] = [];
  if (h > 0 || showLeadingZero) parts.push(`${digits[h]} trăm`);
  if (t > 1) {
    parts.push(`${digits[t]} mươi`);
    if (u === 1) parts.push('mốt');
    else if (u === 5) parts.push('lăm');
    else if (u > 0) parts.push(digits[u]);
  } else if (t === 1) {
    parts.push('mười');
    if (u === 5) parts.push('lăm');
    else if (u > 0) parts.push(digits[u]);
  } else if (u > 0) {
    if (h > 0 || showLeadingZero) parts.push('linh');
    parts.push(digits[u]);
  }
  return parts.join(' ');
}

function vndToWords(amount: number) {
  const value = Math.max(0, Math.round(amount));
  if (value === 0) return 'Không đồng';
  const units = ['', 'nghìn', 'triệu', 'tỷ'];
  const groups: number[] = [];
  let remaining = value;
  while (remaining > 0) {
    groups.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }
  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const group = groups[i];
    if (group === 0) continue;
    const text = readThreeDigits(group, i < groups.length - 1);
    parts.push(units[i] ? `${text} ${units[i]}` : text);
  }
  const sentence = `${parts.join(' ')} đồng`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

function printBusinessInvoice(
  order: AdminBusinessOrderItem,
  adminName: string,
) {
  const win = window.open('', '_blank');
  if (!win) return false;
  const issuedAt = formatDateTime(new Date().toISOString());
  const isPaid = order.status === 'paid';
  const statusLabel = isPaid ? 'ĐÃ THANH TOÁN' : 'CHỜ THANH TOÁN';
  const amountWords = vndToWords(order.amount);
  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>Hóa đơn ${escapeHtml(order.code)} - PingPong</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: "Segoe UI", "Be Vietnam Pro", system-ui, -apple-system, sans-serif;
      color: #111;
      margin: 0;
      background: #e9e9e9;
      font-size: 15px;
      line-height: 1.5;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      padding: 12px 24px;
      background: #fff;
      border-bottom: 1px solid #d4d4d4;
    }
    .toolbar-title { font-size: 14px; font-weight: 700; color: #111; }
    .toolbar-actions { display: flex; align-items: center; gap: 8px; }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 8px 16px;
      border-radius: 6px;
      font-size: 13.5px;
      font-weight: 600;
      cursor: pointer;
      border: 1px solid #111;
      background: #fff;
      color: #111;
    }
    .btn:hover { background: #f2f2f2; }
    .btn-primary { background: #111; color: #fff; }
    .btn-primary:hover { background: #333; }
    .stage { padding: 32px 16px 56px; }
    .receipt {
      width: 100%;
      max-width: 480px;
      margin: 0 auto;
      background: #fff;
      color: #111;
      padding: 32px 28px 28px;
      border: 1px solid #cfcfcf;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.1);
    }
    .center { text-align: center; }
    .brand {
      font-size: 22px;
      font-weight: 800;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      margin: 0;
    }
    .brand-sub { font-size: 13px; color: #444; margin-top: 3px; }
    .dash { border: 0; border-top: 1px dashed #222; margin: 16px 0; }
    .solid { border: 0; border-top: 1px solid #111; margin: 12px 0; }
    .doc-title {
      font-size: 17px;
      font-weight: 800;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      margin: 0;
    }
    .doc-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 14px;
      font-weight: 700;
      margin-top: 4px;
    }
    .stamp {
      display: inline-block;
      margin-top: 10px;
      padding: 3px 12px;
      font-size: 12px;
      font-weight: 800;
      letter-spacing: 0.08em;
      border: ${isPaid ? '1.5px solid #111' : '1.5px dashed #444'};
      color: #111;
    }
    .kv { width: 100%; border-collapse: collapse; font-size: 14px; }
    .kv td { padding: 4px 0; vertical-align: top; }
    .kv td:first-child { color: #444; white-space: nowrap; padding-right: 12px; }
    .kv td:last-child { text-align: right; font-weight: 600; word-break: break-word; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    .items { width: 100%; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }
    .items th {
      text-align: left;
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      padding: 6px 0;
      border-top: 1px solid #111;
      border-bottom: 1px solid #111;
    }
    .items td { padding: 10px 0; vertical-align: top; border-bottom: 1px dashed #666; }
    .items .num { text-align: right; white-space: nowrap; }
    .items .qty { text-align: center; width: 42px; }
    .item-sub { display: block; font-size: 12.5px; color: #444; margin-top: 2px; }
    .totals { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 14px; font-variant-numeric: tabular-nums; }
    .totals td { padding: 4px 0; }
    .totals td:last-child { text-align: right; white-space: nowrap; }
    .totals tr.grand td {
      padding-top: 10px;
      padding-bottom: 8px;
      border-top: 1px solid #111;
      border-bottom: 3px double #111;
      font-size: 18px;
      font-weight: 800;
    }
    .words { font-size: 12.5px; font-style: italic; color: #333; margin: 10px 0 0; text-align: right; }
    .meta-foot { font-size: 12.5px; color: #444; line-height: 1.55; }
    .thanks { margin-top: 14px; font-size: 13px; font-weight: 700; text-align: center; }
    .note { margin-top: 3px; font-size: 11.5px; color: #555; text-align: center; }
    @page { size: auto; margin: 8mm; }
    @media print {
      body { background: #fff; color: #000; font-size: 11px; line-height: 1.35; }
      .toolbar { display: none !important; }
      .stage { padding: 0; }
      .receipt {
        width: 80mm;
        max-width: 100%;
        padding: 4mm 3mm;
        border: 0;
        box-shadow: none;
      }
      .brand { font-size: 16px; }
      .brand-sub { font-size: 10px; }
      .dash { margin: 10px 0; border-top-color: #000; }
      .doc-title { font-size: 13px; }
      .doc-code { font-size: 10.5px; }
      .stamp { font-size: 9.5px; padding: 2px 8px; margin-top: 6px; border-color: #000; color: #000; }
      .kv, .items, .totals { font-size: 10.5px; }
      .kv td { padding: 2px 0; }
      .kv td:first-child, .item-sub, .meta-foot, .words, .note, .brand-sub { color: #000; }
      .items th { font-size: 9.5px; padding: 4px 0; }
      .items td { padding: 6px 0; }
      .item-sub { font-size: 9.5px; }
      .totals td { padding: 2px 0; }
      .totals tr.grand td { font-size: 13px; padding: 6px 0 5px; }
      .words { font-size: 9.5px; margin-top: 6px; }
      .meta-foot { font-size: 9.5px; }
      .thanks { font-size: 10.5px; margin-top: 8px; }
      .note { font-size: 9px; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <span class="toolbar-title">Phiếu thanh toán ${escapeHtml(order.code)} · PingPong</span>
    <div class="toolbar-actions">
      <button type="button" class="btn btn-primary" onclick="window.print()">In hóa đơn</button>
      <button type="button" class="btn" onclick="window.close()">Đóng</button>
    </div>
  </div>
  <div class="stage">
    <article class="receipt">
      <div class="center">
        <h1 class="brand">PINGPONG</h1>
        <div class="brand-sub">Dịch vụ PingPong Business · www.pingpong.id.vn</div>
      </div>
      <hr class="dash" />
      <div class="center">
        <div class="doc-title">Hóa đơn thanh toán</div>
        <div class="doc-code">Số: ${escapeHtml(order.code)}</div>
        <div class="stamp">${statusLabel}</div>
      </div>
      <hr class="dash" />
      <table class="kv">
        <tbody>
          <tr><td>Khách hàng</td><td>${escapeHtml(order.displayName)}</td></tr>
          <tr><td>Email</td><td>${escapeHtml(order.email)}</td></tr>
          <tr><td>Thanh toán</td><td>VietQR · SePay</td></tr>
          <tr><td>Mã GD NH</td><td class="mono">${escapeHtml(order.transactionId ?? 'Chưa ghi nhận')}</td></tr>
          <tr><td>Ngày tạo</td><td>${escapeHtml(formatDateTime(order.createdAt))}</td></tr>
          <tr><td>Hiệu lực đến</td><td>${escapeHtml(order.activeUntil ? formatDateTime(order.activeUntil) : 'Chưa kích hoạt')}</td></tr>
        </tbody>
      </table>
      <hr class="dash" />
      <table class="items">
        <thead>
          <tr>
            <th>Dịch vụ</th>
            <th class="qty">SL</th>
            <th class="num">Thành tiền</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <strong>${escapeHtml(planName(order.planId))}</strong>
              <span class="item-sub">Chu kỳ sử dụng: ${order.days} ngày</span>
            </td>
            <td class="qty">1</td>
            <td class="num"><strong>${escapeHtml(formatVnd(order.amount))}</strong></td>
          </tr>
        </tbody>
      </table>
      <table class="totals">
        <tbody>
          <tr><td>Tạm tính</td><td>${escapeHtml(formatVnd(order.amount))}</td></tr>
          <tr><td>Thuế GTGT</td><td>Đã bao gồm</td></tr>
          <tr class="grand"><td>TỔNG CỘNG</td><td>${escapeHtml(formatVnd(order.amount))}</td></tr>
        </tbody>
      </table>
      <p class="words">Bằng chữ: ${escapeHtml(amountWords)}.</p>
      <hr class="dash" />
      <div class="meta-foot">
        <div>Người lập phiếu: <strong>${escapeHtml(adminName)}</strong></div>
        <div>Thời điểm in: ${escapeHtml(issuedAt)}</div>
      </div>
      <div class="thanks">Cảm ơn Quý khách đã sử dụng PingPong!</div>
      <div class="note">Chứng từ điện tử đối soát tự động qua SePay VietQR</div>
    </article>
  </div>
</body>
</html>`;
  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}

interface CloudRevenueRow {
  planId: CloudPlanId;
  orders: number;
  revenue: string;
}

function printBusinessRevenueReport(
  scoped: AdminBusinessFilteredSummary,
  overall: AdminBusinessSummary,
  items: AdminBusinessOrderItem[],
  scopeDescription: string,
  showTierTable: boolean,
  adminName: string,
  cloudRows: CloudRevenueRow[] = [],
) {
  const win = window.open('', '_blank');
  if (!win) return false;
  const issuedAt = formatDateTime(new Date().toISOString());
  const cloudRevenue = cloudRows.reduce(
    (total, row) => total + Number(row.revenue),
    0,
  );
  const cloudPaidOrders = cloudRows.reduce(
    (total, row) => total + Number(row.orders),
    0,
  );
  const combinedRevenue = overall.totalRevenue + cloudRevenue;
  const combinedPaidOrders = overall.paidOrders + cloudPaidOrders;
  const tierRows = [
    {
      label: 'Business Lite',
      revenue: overall.liteRevenue,
      paidOrders: overall.litePaid,
      activeSubscribers: String(overall.activeLiteSubscribers),
    },
    {
      label: 'Business Pro',
      revenue: overall.proRevenue,
      paidOrders: overall.proPaid,
      activeSubscribers: String(overall.activeProSubscribers),
    },
    ...(cloudRows.length > 0
      ? cloudRows.map((row) => ({
          label: `PingPong Cloud · ${planLabel(row.planId)}`,
          revenue: Number(row.revenue),
          paidOrders: Number(row.orders),
          activeSubscribers: '—',
        }))
      : [
          {
            label: 'PingPong Cloud',
            revenue: 0,
            paidOrders: 0,
            activeSubscribers: '—',
          },
        ]),
  ];
  const planRowsHtml = showTierTable
    ? `<h2>Cơ cấu tổng doanh thu theo gói (Business &amp; Cloud)</h2>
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
                combinedRevenue > 0
                  ? Math.round((entry.revenue / combinedRevenue) * 100)
                  : 0;
              return `<tr>
                <td><strong>${escapeHtml(entry.label)}</strong></td>
                <td class="right">${entry.paidOrders}</td>
                <td class="right">${escapeHtml(entry.activeSubscribers)}</td>
                <td class="right"><strong>${escapeHtml(formatVnd(entry.revenue))}</strong></td>
                <td class="right">${share}%</td>
              </tr>`;
            })
            .join('')}
          <tr>
            <td><strong>Tổng cộng hệ thống</strong></td>
            <td class="right"><strong>${combinedPaidOrders}</strong></td>
            <td class="right"><strong>${overall.activeSubscribers}</strong></td>
            <td class="right"><strong>${escapeHtml(formatVnd(combinedRevenue))}</strong></td>
            <td class="right"><strong>${combinedRevenue > 0 ? '100%' : '0%'}</strong></td>
          </tr>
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
  <title>Báo cáo tổng doanh thu PingPong</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: "Segoe UI", "Be Vietnam Pro", system-ui, sans-serif; color: #111; margin: 0; background: #e9e9e9; font-size: 14.5px; line-height: 1.5; }
    .toolbar { position: sticky; top: 0; z-index: 10; display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 12px 24px; background: #fff; border-bottom: 1px solid #d4d4d4; }
    .toolbar-title { font-size: 14px; font-weight: 700; color: #111; }
    .toolbar-actions { display: flex; align-items: center; gap: 8px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; padding: 8px 16px; border-radius: 6px; font-size: 13.5px; font-weight: 600; cursor: pointer; border: 1px solid #111; background: #fff; color: #111; }
    .btn:hover { background: #f2f2f2; }
    .btn-primary { background: #111; color: #fff; }
    .btn-primary:hover { background: #333; }
    .stage { padding: 32px 20px 52px; }
    .report { max-width: 1020px; margin: 0 auto; background: #fff; border: 1px solid #cfcfcf; padding: 36px 40px; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.08); }
    .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 16px; margin-bottom: 22px; }
    h1 { margin: 0; font-size: 22px; color: #111; text-transform: uppercase; letter-spacing: 0.03em; }
    h2 { margin: 22px 0 8px; font-size: 13.5px; color: #111; text-transform: uppercase; letter-spacing: 0.05em; }
    .eyebrow { font-size: 11.5px; font-weight: 700; color: #444; text-transform: uppercase; letter-spacing: 0.08em; margin-bottom: 4px; }
    .scope { margin-top: 6px; font-size: 13.5px; color: #333; }
    .meta { text-align: right; color: #333; font-size: 13px; line-height: 1.6; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 22px; }
    .kpi { background: #fff; border: 1px solid #111; padding: 12px 14px; }
    .kpi span { display: block; font-size: 11px; color: #444; text-transform: uppercase; font-weight: 700; }
    .kpi strong { display: block; font-size: 20px; margin-top: 4px; color: #111; font-variant-numeric: tabular-nums; }
    .kpi small { display: block; font-size: 11.5px; color: #444; margin-top: 3px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 13.5px; font-variant-numeric: tabular-nums; }
    th, td { padding: 10px 10px; border-bottom: 1px solid #ccc; text-align: left; vertical-align: top; }
    th { background: #f5f5f5; border-top: 1px solid #111; border-bottom: 1px solid #111; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #111; }
    .right { text-align: right; }
    small { color: #444; }
    .foot { margin-top: 24px; padding-top: 12px; border-top: 1px dashed #111; display: flex; justify-content: space-between; color: #333; font-size: 12.5px; }
    @page { size: A4 portrait; margin: 12mm; }
    @media print {
      body { background: #fff; color: #000; font-size: 11.5px; line-height: 1.38; }
      .toolbar { display: none !important; }
      .stage { padding: 0; }
      .report { max-width: 100%; border: 0; padding: 0; box-shadow: none; }
      .head { padding-bottom: 12px; margin-bottom: 14px; }
      h1 { font-size: 18px; }
      h2 { margin: 14px 0 6px; font-size: 12px; }
      .eyebrow, .scope, .meta, .kpi span, .kpi small, small, .foot { color: #000; }
      .kpis { gap: 8px; margin-bottom: 14px; }
      .kpi { padding: 8px 10px; }
      .kpi strong { font-size: 15px; }
      table { font-size: 10.5px; }
      th, td { padding: 6px 8px; border-bottom-color: #999; }
      th { background: #fff; font-size: 9.5px; }
      .foot { margin-top: 16px; padding-top: 8px; font-size: 10.5px; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <span class="toolbar-title">Báo cáo tổng doanh thu · ${escapeHtml(scopeDescription)}</span>
    <div class="toolbar-actions">
      <button type="button" class="btn btn-primary" onclick="window.print()">In / Lưu PDF (A4)</button>
      <button type="button" class="btn" onclick="window.close()">Đóng</button>
    </div>
  </div>
  <div class="stage">
    <div class="report">
    <div class="head">
      <div>
        <div class="eyebrow">PingPong Admin · Báo cáo tài chính tổng hợp</div>
        <h1>${showTierTable ? 'Báo cáo Tổng Doanh thu &amp; Giao dịch PingPong' : 'Thống kê Doanh thu &amp; Giao dịch Business'}</h1>
        <div class="scope">Phạm vi báo cáo: <strong>${escapeHtml(scopeDescription)}</strong></div>
      </div>
      <div class="meta">
        <div>Người lập: <strong>${escapeHtml(adminName)}</strong></div>
        <div>Thời điểm xuất: ${escapeHtml(issuedAt)}</div>
      </div>
    </div>
    <div class="kpis">
      <div class="kpi">
        <span>${showTierTable ? 'Tổng doanh thu hệ thống' : 'Doanh thu (theo bộ lọc)'}</span>
        <strong>${escapeHtml(formatVnd(showTierTable ? combinedRevenue : scoped.totalRevenue))}</strong>
        <small>${showTierTable ? `Business: ${escapeHtml(formatVnd(overall.totalRevenue))} · Cloud: ${escapeHtml(formatVnd(cloudRevenue))}` : `Chiếm ${shareOfTotal}% tổng Business (${escapeHtml(formatVnd(overall.totalRevenue))})`}</small>
      </div>
      <div class="kpi">
        <span>${showTierTable ? 'Tổng đơn thành công' : 'Đơn thành công'}</span>
        <strong>${showTierTable ? combinedPaidOrders : scoped.paidOrders}</strong>
        <small>${showTierTable ? `${overall.paidOrders} Business · ${cloudPaidOrders} Cloud` : `Trong phạm vi đang lọc`}</small>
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
        <span>Nguồn dữ liệu: Hệ thống đối soát thanh toán PingPong (VietQR SePay)</span>
        <span>Tổng số dòng kết xuất: ${items.length}</span>
      </div>
    </div>
  </div>
</body>
</html>`;
  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}

export function AdminBusiness({
  adminName,
  refreshSeq,
  onNotify,
  onExpired,
}: {
  adminName: string;
  refreshSeq?: number;
  onNotify: (message: string) => void;
  onExpired: () => void;
}) {
  const [data, setData] = useState<AdminBusinessResponse>();
  const [invoice, setInvoice] = useState<DemoInvoice>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [queryInput, setQueryInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'pending'>(
    'paid',
  );
  const [planFilter, setPlanFilter] = useState<AdminPlanFilter>('all');
  const [periodPreset, setPeriodPreset] = useState<AdminPeriodPreset>('all');
  const [cloud, setCloud] =
    useState<{ planId: CloudPlanId; orders: number; revenue: string }[]>();
  const [cloudError, setCloudError] = useState(false);
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const requestSeq = useRef(0);
  const onExpiredRef = useRef(onExpired);
  onExpiredRef.current = onExpired;

  const load = useCallback(
    async (
      nextQuery = appliedQuery,
      nextStatus = statusFilter,
      nextPlan = planFilter,
      silent = false,
      nextPeriod = periodPreset,
      nextCustomFrom = customFrom,
      nextCustomTo = customTo,
    ) => {
      if (
        nextPeriod === 'custom' &&
        nextCustomFrom &&
        nextCustomTo &&
        nextCustomFrom > nextCustomTo
      ) {
        setError('Ngày bắt đầu không được lớn hơn ngày kết thúc.');
        return;
      }
      const req = ++requestSeq.current;
      if (!silent) {
        setLoading(true);
        setError('');
      }
      try {
        const params = new URLSearchParams({
          status: nextStatus,
          plan: nextPlan,
          limit: '100',
        });
        if (nextQuery.trim()) params.set('query', nextQuery.trim());
        const range = resolveBusinessPeriodRange(
          nextPeriod,
          nextCustomFrom,
          nextCustomTo,
        );
        if (range.from) params.set('from', range.from);
        if (range.to) params.set('to', range.to);
        const bounds = new URLSearchParams();
        if (range.from) bounds.set('from', range.from);
        if (range.to) bounds.set('to', range.to);
        if (!silent) setCloud(undefined);
        void api
          .authenticated<typeof cloud>('/cloud/admin/revenue?' + bounds)
          .then((rows) => {
            if (req === requestSeq.current) {
              setCloud(rows);
              setCloudError(false);
            }
          })
          .catch(() => {
            if (req === requestSeq.current) {
              setCloud(undefined);
              setCloudError(true);
            }
          });
        const result = await api.authenticated<AdminBusinessResponse>(
          `/admin/business/orders?${params.toString()}`,
        );
        if (req !== requestSeq.current) return;
        setData(result);
        if (silent) setError('');
      } catch (e) {
        if (req !== requestSeq.current) return;
        if (e instanceof api.ApiError && e.status === 401) {
          onExpiredRef.current();
          return;
        }
        if (!silent) setError(api.errorMessage(e));
      } finally {
        if (req === requestSeq.current && !silent) {
          setLoading(false);
        }
      }
    },
    [
      appliedQuery,
      statusFilter,
      planFilter,
      periodPreset,
      customFrom,
      customTo,
    ],
  );

  const silentLoadRef = useRef(load);
  silentLoadRef.current = load;

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!refreshSeq) return;
    void silentLoadRef.current(undefined, undefined, undefined, true);
  }, [refreshSeq]);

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
  const activePeriod = resolveBusinessPeriodRange(
    periodPreset,
    customFrom,
    customTo,
  );
  const hasPeriodFilter = Boolean(activePeriod.from || activePeriod.to);
  const isFiltered = Boolean(
    appliedQuery.trim() || planFilter !== 'all' || hasPeriodFilter,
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
  const paidItemsInView = items.filter((item) => item.status === 'paid');
  const reconciledInView = paidItemsInView.filter((item) =>
    Boolean(item.transactionId?.trim()),
  ).length;
  const latestPaidOrder = paidItemsInView[0];
  const hasFilters = Boolean(
    queryInput.trim() ||
    appliedQuery.trim() ||
    statusFilter !== 'paid' ||
    planFilter !== 'all' ||
    periodPreset !== 'all',
  );

  const selectPlanFilter = (next: AdminPlanFilter) => {
    setPlanFilter(next);
  };

  const selectPeriodPreset = (next: AdminPeriodPreset) => {
    setPeriodPreset(next);
    if (next !== 'custom') {
      setCustomFrom('');
      setCustomTo('');
    }
  };

  const scopeParts = [filterPlanLabel(planFilter)];
  if (hasPeriodFilter) scopeParts.push(activePeriod.label);
  if (statusFilter === 'paid') scopeParts.push('Đã thanh toán');
  else if (statusFilter === 'pending') scopeParts.push('Chờ thanh toán');
  if (appliedQuery.trim()) scopeParts.push(`Từ khóa "${appliedQuery.trim()}"`);
  const scopeDescription = scopeParts.join(' · ');

  const cloudRows = cloud ?? [];
  const cloudRevenue = cloudRows.reduce(
    (total, row) => total + Number(row.revenue),
    0,
  );
  const cloudPaidOrders = cloudRows.reduce(
    (total, row) => total + Number(row.orders),
    0,
  );
  const combinedRevenue = summary.totalRevenue + cloudRevenue;
  const combinedPaidOrders = summary.paidOrders + cloudPaidOrders;
  const showCombined = planFilter === 'all';
  const kpiCards = [
    {
      title: hasPeriodFilter
        ? `Tổng doanh thu · ${activePeriod.label}`
        : showCombined
          ? 'Tổng doanh thu hệ thống'
          : `Doanh thu · ${filterPlanLabel(planFilter)}`,
      value:
        loading && !data
          ? '…'
          : formatVnd(
              showCombined ? combinedRevenue : activeSummary.totalRevenue,
            ),
      badge:
        (showCombined ? combinedPaidOrders : activeSummary.paidOrders) > 0
          ? `${showCombined ? combinedPaidOrders : activeSummary.paidOrders} GD thành công`
          : 'VietQR SePay',
      tone: 'positive' as const,
      icon: Wallet,
      color: 'peach',
      foot: !showCombined
        ? `Chiếm ${filteredRevenueShare}% doanh thu Business (${formatVnd(summary.totalRevenue)})`
        : cloudError
          ? `Business: ${formatVnd(summary.totalRevenue)} · Cloud: không tải được`
          : `Business: ${formatVnd(summary.totalRevenue)} · Cloud: ${formatVnd(cloudRevenue)}`,
    },
    {
      title: 'Đơn đã thanh toán',
      value:
        loading && !data
          ? '…'
          : (showCombined
              ? combinedPaidOrders
              : activeSummary.paidOrders
            ).toLocaleString('vi-VN'),
      badge:
        totalOrders > 0 ? `Hoàn tất ${conversionRate}%` : 'Sẵn sàng đối soát',
      tone: 'positive' as const,
      icon: CheckCircle2,
      color: 'sage',
      foot: !showCombined
        ? `Trong phạm vi: ${filterPlanLabel(planFilter)}`
        : `Business: ${summary.paidOrders} đơn · Cloud: ${cloudPaidOrders} đơn`,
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
      {invoice && (
        <InvoiceDialog invoice={invoice} close={() => setInvoice(undefined)} />
      )}
      <div
        className="admin-overview-period-bar"
        role="region"
        aria-label="Lọc kỳ thống kê doanh thu"
      >
        <div
          className="admin-overview-presets"
          role="group"
          aria-label="Chọn nhanh kỳ thống kê doanh thu"
        >
          <span className="admin-period-label">
            <Calendar size={15} aria-hidden="true" />
            Kỳ thống kê:
          </span>
          {PERIOD_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`admin-plan-chip ${periodPreset === preset.id ? 'is-active' : ''}`}
              onClick={() => selectPeriodPreset(preset.id)}
            >
              <span>{preset.label}</span>
            </button>
          ))}
        </div>
        <div
          className={`admin-overview-range ${periodPreset === 'custom' ? 'is-active' : ''}`}
        >
          <input
            type="date"
            aria-label="Từ ngày"
            value={
              periodPreset === 'custom' ? customFrom : activePeriod.fromDay
            }
            max={
              (periodPreset === 'custom' ? customTo : activePeriod.toDay) ||
              undefined
            }
            onChange={(event) => {
              const nextFrom = event.target.value;
              const currentTo =
                periodPreset === 'custom' ? customTo : activePeriod.toDay;
              const nextTo =
                nextFrom && currentTo && nextFrom > currentTo
                  ? nextFrom
                  : currentTo;
              setPeriodPreset('custom');
              setCustomFrom(nextFrom);
              setCustomTo(nextTo);
            }}
          />
          <span>→</span>
          <input
            type="date"
            aria-label="Đến ngày"
            value={periodPreset === 'custom' ? customTo : activePeriod.toDay}
            min={
              (periodPreset === 'custom' ? customFrom : activePeriod.fromDay) ||
              undefined
            }
            onChange={(event) => {
              const currentFrom =
                periodPreset === 'custom' ? customFrom : activePeriod.fromDay;
              const nextTo = event.target.value;
              const nextFrom =
                currentFrom && nextTo && currentFrom > nextTo
                  ? nextTo
                  : currentFrom;
              setPeriodPreset('custom');
              setCustomFrom(nextFrom);
              setCustomTo(nextTo);
            }}
          />
        </div>
      </div>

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
                  combinedRevenue > 0 ? (rev / combinedRevenue) * 100 : 34;
                return (
                  <span
                    key={meta.id}
                    className={meta.tone}
                    style={{ width: `${width}%` }}
                  />
                );
              })}
              <span
                className="tone-cloud"
                style={{
                  width: `${combinedRevenue > 0 ? (cloudRevenue / combinedRevenue) * 100 : 32}%`,
                }}
              />
            </div>
            <ul className="admin-dist-list">
              {TIER_META.map((meta) => {
                const entry = tierStats[meta.id];
                const rev = entry.revenue;
                const paidCount = entry.paidOrders;
                const share =
                  combinedRevenue > 0
                    ? Math.round((rev / combinedRevenue) * 100)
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
              <li>
                <span className="admin-dist-label">
                  <i className="tone-cloud" />
                  PingPong Cloud
                </span>
                <div className="admin-dist-bar" aria-hidden="true">
                  <span
                    className="tone-cloud"
                    style={{
                      width: `${combinedRevenue > 0 ? Math.round((cloudRevenue / combinedRevenue) * 100) : 0}%`,
                    }}
                  />
                </div>
                <span className="admin-dist-val">
                  <strong>
                    {cloud ? formatVnd(cloudRevenue) : cloudError ? 'Lỗi' : '…'}
                  </strong>
                  <small>
                    {cloud
                      ? `${cloudPaidOrders} đơn · ${combinedRevenue > 0 ? Math.round((cloudRevenue / combinedRevenue) * 100) : 0}%`
                      : cloudError
                        ? 'Không tải được'
                        : 'Đang tải…'}
                  </small>
                </span>
              </li>
            </ul>
          </div>
        </section>

        <section
          className="admin-panel"
          aria-label="Chỉ số thanh toán và đối soát"
        >
          <div className="admin-panel-heading">
            <div>
              <h2>Chỉ số thanh toán &amp; Đối soát</h2>
              <p>
                Theo dõi giá trị đơn trung bình, tỷ lệ hoàn tất QR, chu kỳ đăng
                ký và trạng thái khớp mã ngân hàng.
              </p>
            </div>
          </div>
          <div className="admin-ops-grid">
            <div className="admin-ops-card">
              <div className="admin-ops-head">
                <TrendingUp size={15} aria-hidden="true" />
                <span>Giá trị đơn TB (AOV)</span>
              </div>
              <strong>
                {loading && !data ? '…' : formatVnd(avgOrderValue)}
              </strong>
              <small>
                Trung bình trên mỗi giao dịch thanh toán thành công qua ngân
                hàng.
              </small>
            </div>
            <div className="admin-ops-card">
              <div className="admin-ops-head">
                <QrCode size={15} aria-hidden="true" />
                <span>Tỷ lệ hoàn tất QR</span>
              </div>
              <strong>{loading && !data ? '…' : `${conversionRate}%`}</strong>
              <small>
                {activeSummary.paidOrders}/{totalOrders} mã đơn PPG khởi tạo đã
                hoàn tất chuyển khoản.
              </small>
            </div>
            <div className="admin-ops-card">
              <div className="admin-ops-head">
                <Calendar size={15} aria-hidden="true" />
                <span>Chu kỳ đăng ký</span>
              </div>
              <strong>
                {loading && !data
                  ? '…'
                  : `${summary.monthlyPaid} Tháng · ${summary.yearlyPaid} Năm`}
              </strong>
              <small>
                Gói tháng: {formatVnd(summary.monthlyRevenue)} · Gói năm:{' '}
                {formatVnd(summary.yearlyRevenue)}.
              </small>
            </div>
            <div className="admin-ops-card">
              <div className="admin-ops-head">
                <ShieldCheck size={15} aria-hidden="true" />
                <span>Đối soát ngân hàng</span>
              </div>
              <strong>
                {loading && !data
                  ? '…'
                  : activeSummary.paidOrders > 0
                    ? `${paidItemsInView.length > 0 ? `${reconciledInView}/${paidItemsInView.length}` : activeSummary.paidOrders} đơn khớp mã`
                    : 'Chưa phát sinh'}
              </strong>
              <small>
                {latestPaidOrder?.transactionId
                  ? `GD gần nhất: mã NH #${latestPaidOrder.transactionId} (${formatCompactDateTime(latestPaidOrder.createdAt)}).`
                  : activeSummary.paidOrders > 0
                    ? `Tất cả ${activeSummary.paidOrders} đơn thành công đều khớp mã tham chiếu ngân hàng.`
                    : 'Tự động đối chiếu mã tham chiếu chuyển khoản thực tế từ ngân hàng.'}
              </small>
            </div>
          </div>
        </section>
      </div>

      <section
        className="admin-panel admin-business-panel"
        aria-label="Danh sách giao dịch và hóa đơn Business"
      >
        <div className="admin-panel-heading">
          <div>
            <h2>
              Danh sách giao dịch &amp; hóa đơn{' '}
              <span className="admin-total">{items.length}</span>
            </h2>
            <p>
              Đối soát giao dịch SePay VietQR theo mã PPG, xuất CSV hoặc in hóa
              đơn từng đơn.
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
                  cloudRows,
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
            const trimmed = queryInput.trim();
            if (trimmed === appliedQuery) {
              void load(trimmed, statusFilter, planFilter);
            } else {
              setAppliedQuery(trimmed);
            }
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
            }}
          >
            <option value="paid">Đã thanh toán</option>
            <option value="pending">Chờ thanh toán (15 phút)</option>
            <option value="all">Tất cả trạng thái</option>
          </select>
          <select
            aria-label="Lọc theo gói dịch vụ"
            value={planFilter}
            onChange={(event) => {
              const next = event.target.value as AdminPlanFilter;
              setPlanFilter(next);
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
                setStatusFilter('paid');
                setPlanFilter('all');
                setPeriodPreset('all');
                setCustomFrom('');
                setCustomTo('');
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

        <div className="admin-table-wrap admin-business-table-wrap">
          <table className="admin-business-table">
            <thead>
              <tr>
                <th scope="col">MÃ ĐƠN &amp; GD</th>
                <th scope="col">KHÁCH HÀNG</th>
                <th scope="col">GÓI DỊCH VỤ</th>
                <th scope="col">SỐ TIỀN</th>
                <th scope="col">TRẠNG THÁI</th>
                <th scope="col">THỜI GIAN</th>
                <th scope="col" className="is-right">
                  CHỨNG TỪ
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.code}>
                  <td>
                    <code className="admin-uuid" title={item.code}>
                      {item.code}
                    </code>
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
                      <div className="admin-person-meta">
                        <strong title={item.displayName}>
                          {item.displayName}
                        </strong>
                        <small title={item.email}>{item.email}</small>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span
                      className={`admin-role-pill ${isProPlan(item.planId) ? 'is-admin' : ''}`}
                      title={planName(item.planId)}
                    >
                      {compactPlanLabel(item.planId)}
                    </span>
                    <small>{item.days} ngày</small>
                  </td>
                  <td className="admin-amount-cell">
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
                  <td
                    className="admin-time-cell"
                    title={`Tạo: ${formatDateTime(item.createdAt)}${item.activeUntil ? ` · Hạn: ${formatDateTime(item.activeUntil)}` : ''}`}
                  >
                    <div>Tạo: {formatCompactDateTime(item.createdAt)}</div>
                    <small>
                      Hạn:{' '}
                      {item.activeUntil
                        ? formatCompactDateTime(item.activeUntil)
                        : 'Chưa kích hoạt'}
                    </small>
                  </td>
                  <td className="is-right">
                    <div className="admin-row-actions is-right">
                      {item.status === 'paid' ? (
                        <>
                          <button
                            type="button"
                            className="admin-mini-btn"
                            onClick={async () => {
                              try {
                                const result = await api.authenticated<{
                                  invoice: DemoInvoice | null;
                                }>(
                                  '/business/admin/invoices/' +
                                    encodeURIComponent(item.code),
                                );
                                if (result.invoice) setInvoice(result.invoice);
                                else
                                  onNotify(
                                    'Giao dịch này chưa có hóa đơn GTGT mô phỏng.',
                                  );
                              } catch (e) {
                                onNotify(api.errorMessage(e));
                              }
                            }}
                          >
                            GTGT demo
                          </button>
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
                            In biên lai
                          </button>
                        </>
                      ) : (
                        <span className="admin-role-pill">Chờ quét QR</span>
                      )}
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
