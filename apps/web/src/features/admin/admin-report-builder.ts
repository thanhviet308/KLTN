export interface AdminUserAccount {
  id: string;
  displayName: string;
  email: string;
  role: 'user' | 'admin';
  status: 'active' | 'blocked' | 'deleted';
  lastActiveAt?: string | null;
  createdAt: string;
}

export interface UserOverviewData {
  user: AdminUserAccount & { updatedAt?: string };
  friends: {
    id: string;
    email: string;
    displayName: string;
    status: string;
    role: string;
    since: string;
  }[];
  conversations: {
    id: string;
    type: 'direct' | 'group';
    title: string | null;
    lastMessageSequence: string;
    createdAt: string;
    memberRole: string;
    joinedAt: string;
    memberCount: number;
  }[];
  uploads: {
    fileCount: number;
    totalBytes: string;
    recent: {
      id: string;
      fileName: string;
      mimeType: string;
      size: string;
      status: string;
      messageId: string | null;
      createdAt: string;
    }[];
  };
}

export interface AdminDashboardBreakdown {
  messageTypes: {
    text: number;
    image: number;
    file: number;
    voice: number;
    location: number;
    call: number;
  };
  calls: {
    audio: number;
    video: number;
    completed: number;
    missedOrRejected: number;
    totalDurationSeconds: number;
    aiSummaries: number;
  };
  aiJobs: {
    total: number;
    completed: number;
    chat: number;
    summary: number;
    replySuggestions: number;
  };
  reports: {
    total: number;
    open: number;
    reviewing: number;
    resolved: number;
    dismissed: number;
    byTarget: {
      user: number;
      message: number;
      attachment: number;
      call: number;
      conversation: number;
    };
  };
}

export interface AdminDashboardData {
  days: number;
  users: {
    total: number;
    active: number;
    blocked: number;
    deleted: number;
    admins: number;
    active24h?: number;
    active7d?: number;
    newPeriod?: number;
    newPreviousPeriod?: number;
  };
  totals: {
    messagesToday: number;
    messagesPeriod: number;
    messagesPreviousPeriod?: number;
    callsPeriod: number;
    callsPreviousPeriod?: number;
    gamesPeriod: number;
    gamesPreviousPeriod?: number;
    groupsTotal: number;
    directConversationsTotal?: number;
    pendingReports: number;
    spamDetectedPeriod?: number;
    recalledMessagesPeriod?: number;
    uploadFilesTotal: number;
    uploadBytesTotal: string;
    revenuePeriod?: number;
    revenuePreviousPeriod?: number;
    revenueTotal?: number;
    paidOrdersPeriod?: number;
    activeBusinessSubscribers?: number;
  };
  series: {
    date: string;
    newUsers: number;
    messages: number;
    calls: number;
    games: number;
    revenue?: number;
  }[];
  breakdown?: AdminDashboardBreakdown;
}

export interface AdminAuditLogItem {
  id: string;
  actorId: string | null;
  actor: { id: string; email: string; displayName: string } | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  requestId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AdminReportExportItem {
  id: string;
  reporterId: string;
  targetType: string;
  targetId: string;
  reason: string;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  reviewerId: string | null;
  resolution: string | null;
  createdAt: string;
  reporterProfile?: {
    displayName: string;
    email: string;
  } | null;
  reviewerProfile?: {
    displayName: string;
    email: string;
  } | null;
  subjectUser?: {
    id: string;
    displayName: string;
    email: string;
    status: 'active' | 'blocked' | 'deleted';
    totalReports?: number;
  } | null;
}

export function formatBytes(value: string | number | undefined) {
  const bytes = Number(value ?? 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDateTime(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
}

export function formatDurationSeconds(seconds?: number | null) {
  const total = Math.max(0, Math.round(Number(seconds ?? 0)));
  if (total <= 0) return '0 phút';
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}g ${String(mins).padStart(2, '0')}p`;
  if (mins > 0) return secs > 0 ? `${mins}p ${secs}s` : `${mins} phút`;
  return `${secs} giây`;
}

export function computeGrowthBadge(
  current: number | undefined,
  previous: number | undefined,
): {
  label: string;
  tone: 'positive' | 'warning' | 'neutral';
  direction: 'up' | 'down' | 'flat';
} {
  const cur = Number(current ?? 0);
  const prev = Number(previous ?? 0);
  if (prev <= 0) {
    if (cur <= 0) {
      return { label: 'Ổn định', tone: 'neutral', direction: 'flat' };
    }
    return {
      label: `+${cur.toLocaleString('vi-VN')} mới`,
      tone: 'positive',
      direction: 'up',
    };
  }
  const pct = ((cur - prev) / prev) * 100;
  if (Math.abs(pct) < 0.05) {
    return { label: '0% kỳ trước', tone: 'neutral', direction: 'flat' };
  }
  const formatted = Math.abs(pct).toLocaleString('vi-VN', {
    maximumFractionDigits: 1,
  });
  if (pct > 0) {
    return {
      label: `+${formatted}%`,
      tone: 'positive',
      direction: 'up',
    };
  }
  return {
    label: `-${formatted}%`,
    tone: 'warning',
    direction: 'down',
  };
}

export function computeChartAxisTicks(
  maxValue: number,
): [number, number, number, number] {
  const safeMax = Math.max(0, Math.ceil(Number(maxValue) || 0));
  const axisMax = Math.max(3, Math.ceil(safeMax / 3) * 3);
  return [axisMax, (axisMax * 2) / 3, axisMax / 3, 0];
}

export function escapeCsvCell(value: unknown) {
  const raw = value == null ? '' : String(value);
  const safe = /^[=@\t\r]|^[+-](?!\d)/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function toCsvDocument(rows: unknown[][]) {
  return (
    '\uFEFF' + rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n')
  );
}

function escapeHtml(value: unknown) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sharePercent(part: number, total: number) {
  if (total <= 0 || part <= 0) return '0%';
  return `${((part / total) * 100).toLocaleString('vi-VN', {
    maximumFractionDigits: 1,
  })}%`;
}

export function buildDashboardCsvContent(
  dashboard: AdminDashboardData,
  exportedBy?: { displayName?: string; email?: string },
  periodLabel?: string,
) {
  const b = dashboard.breakdown;
  const msgTypes = b?.messageTypes ?? {
    text: 0,
    image: 0,
    file: 0,
    voice: 0,
    location: 0,
    call: 0,
  };
  const msgTypeSum =
    msgTypes.text +
    msgTypes.image +
    msgTypes.file +
    msgTypes.voice +
    msgTypes.location +
    msgTypes.call;
  const reports = b?.reports ?? {
    total: dashboard.totals.pendingReports,
    open: dashboard.totals.pendingReports,
    reviewing: 0,
    resolved: 0,
    dismissed: 0,
    byTarget: { user: 0, message: 0, attachment: 0, call: 0, conversation: 0 },
  };
  const calls = b?.calls ?? {
    audio: 0,
    video: 0,
    completed: 0,
    missedOrRejected: 0,
    totalDurationSeconds: 0,
    aiSummaries: 0,
  };
  const ai = b?.aiJobs ?? {
    total: 0,
    completed: 0,
    chat: 0,
    summary: 0,
    replySuggestions: 0,
  };

  const userDelta = computeGrowthBadge(
    dashboard.users.newPeriod,
    dashboard.users.newPreviousPeriod,
  ).label;
  const msgDelta = computeGrowthBadge(
    dashboard.totals.messagesPeriod,
    dashboard.totals.messagesPreviousPeriod,
  ).label;
  const callDelta = computeGrowthBadge(
    dashboard.totals.callsPeriod,
    dashboard.totals.callsPreviousPeriod,
  ).label;

  const seriesTotals = dashboard.series.reduce(
    (acc, p) => ({
      newUsers: acc.newUsers + p.newUsers,
      messages: acc.messages + p.messages,
      calls: acc.calls + p.calls,
      revenue: acc.revenue + Number(p.revenue ?? 0),
    }),
    { newUsers: 0, messages: 0, calls: 0, revenue: 0 },
  );
  const dayCount = Math.max(1, dashboard.series.length || dashboard.days);
  const monthCount =
    dashboard.series.length || Math.max(1, Math.round(dashboard.days / 30));
  const periodSummaryLabel =
    periodLabel?.trim() ||
    (dashboard.days > 90
      ? `${monthCount} tháng gần nhất`
      : `${dashboard.days} ngày gần nhất`);

  const rows: unknown[][] = [
    ['BÁO CÁO THỐNG KÊ VẬN HÀNH HỆ THỐNG PINGPONG'],
    ['Thời điểm xuất báo cáo', formatDateTime(new Date().toISOString())],
    [
      'Người xuất báo cáo',
      exportedBy?.displayName
        ? `${exportedBy.displayName} (${exportedBy.email ?? ''})`
        : 'Quản trị viên hệ thống',
    ],
    ['Kỳ thống kê', periodSummaryLabel],
    [],
    ['I. TỔNG QUAN CHỈ SỐ HỆ THỐNG (KPI)', 'GIÁ TRỊ', 'SO SÁNH / GHI CHÚ'],
    ['Tổng tài khoản đăng ký', dashboard.users.total, 'Toàn hệ thống'],
    ['Tài khoản đang hoạt động', dashboard.users.active, 'Trạng thái active'],
    [
      'Tài khoản bị khóa / xóa mềm',
      `${dashboard.users.blocked} / ${dashboard.users.deleted}`,
      'Bị chặn hoặc thu hồi',
    ],
    ['Quản trị viên (Admin)', dashboard.users.admins, 'Quyền quản trị'],
    [
      'Người dùng hoạt động 24 giờ qua (DAU)',
      dashboard.users.active24h ?? 0,
      'Tương tác gần nhất',
    ],
    [
      'Người dùng hoạt động 7 ngày qua (WAU)',
      dashboard.users.active7d ?? 0,
      'Tương tác tuần',
    ],
    [
      `Đăng ký mới (${dashboard.days} ngày)`,
      dashboard.users.newPeriod ?? seriesTotals.newUsers,
      `So với kỳ trước: ${userDelta}`,
    ],
    [
      'Tin nhắn trong ngày hôm nay',
      dashboard.totals.messagesToday,
      'Từ 00:00 hôm nay',
    ],
    [
      `Tổng tin nhắn (${dashboard.days} ngày)`,
      dashboard.totals.messagesPeriod,
      `So với kỳ trước: ${msgDelta}`,
    ],
    [
      'Hội thoại trực tiếp (1-1) / Nhóm chat',
      `${dashboard.totals.directConversationsTotal ?? 0} / ${dashboard.totals.groupsTotal}`,
      'Đang hoạt động',
    ],
    [
      `Tổng cuộc gọi (${dashboard.days} ngày)`,
      dashboard.totals.callsPeriod,
      `So với kỳ trước: ${callDelta}`,
    ],
    [
      'Tổng thời lượng đàm thoại hoàn tất',
      formatDurationSeconds(calls.totalDurationSeconds),
      `${calls.completed} cuộc gọi hoàn tất`,
    ],
    [
      `Doanh thu Business (${dashboard.days} ngày)`,
      `${(dashboard.totals.revenuePeriod ?? seriesTotals.revenue).toLocaleString('vi-VN')}đ`,
      `${dashboard.totals.paidOrdersPeriod ?? 0} đơn thành công · ${dashboard.totals.activeBusinessSubscribers ?? 0} hội viên active`,
    ],
    [
      'Tệp đính kèm & Lưu trữ media',
      dashboard.totals.uploadFilesTotal,
      formatBytes(dashboard.totals.uploadBytesTotal),
    ],
    [
      'Tác vụ AI thông minh trong kỳ',
      ai.total,
      `Hoàn tất: ${ai.completed} (Chat: ${ai.chat}, Tóm tắt: ${ai.summary}, Gợi ý: ${ai.replySuggestions})`,
    ],
    [
      'Tin nhắn nghi vấn Spam (AI phát hiện)',
      dashboard.totals.spamDetectedPeriod ?? 0,
      `Tin đã thu hồi/xóa: ${dashboard.totals.recalledMessagesPeriod ?? 0}`,
    ],
    [],
    [
      `II. CƠ CẤU LOẠI TIN NHẮN (${dashboard.days} NGÀY)`,
      'SỐ LƯỢNG',
      'TỶ TRỌNG',
    ],
    [
      'Tin nhắn văn bản (Text)',
      msgTypes.text,
      sharePercent(msgTypes.text, msgTypeSum),
    ],
    [
      'Hình ảnh (Image)',
      msgTypes.image,
      sharePercent(msgTypes.image, msgTypeSum),
    ],
    [
      'Tệp tài liệu (File)',
      msgTypes.file,
      sharePercent(msgTypes.file, msgTypeSum),
    ],
    [
      'Tin nhắn thoại (Voice)',
      msgTypes.voice,
      sharePercent(msgTypes.voice, msgTypeSum),
    ],
    [
      'Chia sẻ vị trí (Location)',
      msgTypes.location,
      sharePercent(msgTypes.location, msgTypeSum),
    ],
    [
      'Sự kiện cuộc gọi (Call log)',
      msgTypes.call,
      sharePercent(msgTypes.call, msgTypeSum),
    ],
    [],
    ['III. THỐNG KÊ KIỂM DUYỆT & AN TOÀN CỘNG ĐỒNG', 'SỐ LƯỢNG', 'GHI CHÚ'],
    ['Tổng báo cáo vi phạm ghi nhận', reports.total, 'Toàn thời gian'],
    ['Đang chờ xử lý (Open)', reports.open, 'Cần quản trị viên tiếp nhận'],
    ['Đang xem xét (Reviewing)', reports.reviewing, 'Đang xác minh bằng chứng'],
    ['Đã giải quyết (Resolved)', reports.resolved, 'Đã xử lý vi phạm'],
    ['Đã bác bỏ (Dismissed)', reports.dismissed, 'Không đủ căn cứ vi phạm'],
    [
      'Phân loại theo đối tượng bị báo cáo',
      `Tin nhắn: ${reports.byTarget.message} | Người dùng: ${reports.byTarget.user} | Ảnh: ${reports.byTarget.attachment} | Cuộc gọi: ${reports.byTarget.call}`,
      sharePercent(reports.resolved + reports.dismissed, reports.total) +
        ' tỷ lệ hoàn tất xử lý',
    ],
    [],
    [
      dashboard.days > 90
        ? `IV. BIẾN ĐỘNG CHI TIẾT THEO THÁNG (${monthCount} THÁNG)`
        : `IV. BIẾN ĐỘNG CHI TIẾT THEO NGÀY (${dashboard.days} NGÀY)`,
      'ĐĂNG KÝ MỚI',
      'TIN NHẮN',
      'CUỘC GỌI',
      'DOANH THU (VND)',
    ],
    ...dashboard.series.map((point) => [
      point.date,
      point.newUsers,
      point.messages,
      point.calls,
      Number(point.revenue ?? 0),
    ]),
    [
      'TỔNG CỘNG TRONG KỲ',
      seriesTotals.newUsers,
      seriesTotals.messages,
      seriesTotals.calls,
      seriesTotals.revenue,
    ],
    [
      dashboard.days > 90 ? 'TRUNG BÌNH / THÁNG' : 'TRUNG BÌNH / NGÀY',
      (seriesTotals.newUsers / dayCount).toFixed(2),
      (seriesTotals.messages / dayCount).toFixed(2),
      (seriesTotals.calls / dayCount).toFixed(2),
      Math.round(seriesTotals.revenue / dayCount),
    ],
  ];

  return toCsvDocument(rows);
}

export function buildFormalReportHtml(
  dashboard: AdminDashboardData,
  exportedBy?: { displayName?: string; email?: string },
  periodLabel?: string,
) {
  const nowText = formatDateTime(new Date().toISOString());
  const firstDate = dashboard.series[0]?.date ?? '—';
  const lastDate = dashboard.series[dashboard.series.length - 1]?.date ?? '—';
  const adminLabel = exportedBy?.displayName
    ? `${exportedBy.displayName}${exportedBy.email ? ` (${exportedBy.email})` : ''}`
    : 'Quản trị viên Hệ thống';

  const b = dashboard.breakdown;
  const msgTypes = b?.messageTypes ?? {
    text: 0,
    image: 0,
    file: 0,
    voice: 0,
    location: 0,
    call: 0,
  };
  const msgTotal =
    msgTypes.text +
    msgTypes.image +
    msgTypes.file +
    msgTypes.voice +
    msgTypes.location +
    msgTypes.call;
  const calls = b?.calls ?? {
    audio: 0,
    video: 0,
    completed: 0,
    missedOrRejected: 0,
    totalDurationSeconds: 0,
    aiSummaries: 0,
  };
  const ai = b?.aiJobs ?? {
    total: 0,
    completed: 0,
    chat: 0,
    summary: 0,
    replySuggestions: 0,
  };
  const reports = b?.reports ?? {
    total: dashboard.totals.pendingReports,
    open: dashboard.totals.pendingReports,
    reviewing: 0,
    resolved: 0,
    dismissed: 0,
    byTarget: { user: 0, message: 0, attachment: 0, call: 0, conversation: 0 },
  };

  const seriesTotals = dashboard.series.reduce(
    (acc, p) => ({
      newUsers: acc.newUsers + p.newUsers,
      messages: acc.messages + p.messages,
      calls: acc.calls + p.calls,
      revenue: acc.revenue + Number(p.revenue ?? 0),
    }),
    { newUsers: 0, messages: 0, calls: 0, revenue: 0 },
  );
  const dayCount = Math.max(1, dashboard.series.length || dashboard.days);
  const monthCount =
    dashboard.series.length || Math.max(1, Math.round(dashboard.days / 30));
  const periodSummaryLabel =
    periodLabel?.trim() ||
    (dashboard.days > 90
      ? `${monthCount} tháng gần nhất`
      : `${dashboard.days} ngày gần nhất`);

  const userDelta = computeGrowthBadge(
    dashboard.users.newPeriod,
    dashboard.users.newPreviousPeriod,
  ).label;
  const msgDelta = computeGrowthBadge(
    dashboard.totals.messagesPeriod,
    dashboard.totals.messagesPreviousPeriod,
  ).label;
  const callDelta = computeGrowthBadge(
    dashboard.totals.callsPeriod,
    dashboard.totals.callsPreviousPeriod,
  ).label;
  const resolutionRate = sharePercent(
    reports.resolved + reports.dismissed,
    reports.total,
  );

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>Báo cáo thống kê hệ thống PingPong (${escapeHtml(dashboard.days)} ngày)</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px 36px 44px;
      font-family: "Times New Roman", "Be Vietnam Pro", Georgia, serif;
      color: #1c1917;
      background: #f5f2ed;
      line-height: 1.5;
      font-size: 13.5px;
    }
    .sheet {
      max-width: 920px;
      margin: 0 auto;
      background: #ffffff;
      padding: 36px 44px;
      border: 1px solid #d6cfc7;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.08);
    }
    .toolbar {
      max-width: 920px;
      margin: 0 auto 16px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .toolbar button {
      padding: 9px 18px;
      border-radius: 8px;
      border: 1px solid #9a3f17;
      background: #b75020;
      color: #fff;
      font-weight: 700;
      font-size: 13px;
      cursor: pointer;
    }
    .toolbar span { font-size: 13px; color: #57534e; }
    .doc-header {
      display: flex;
      justify-content: space-between;
      border-bottom: 2px solid #292524;
      padding-bottom: 14px;
      margin-bottom: 20px;
      gap: 16px;
    }
    .doc-org strong {
      display: block;
      font-size: 13px;
      text-transform: uppercase;
      letter-spacing: 0.6px;
    }
    .doc-org small { color: #57534e; font-size: 12px; }
    .doc-title {
      text-align: center;
      margin: 16px 0 22px;
    }
    .doc-title h1 {
      margin: 0 0 6px;
      font-size: 20px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .doc-title p {
      margin: 2px 0;
      color: #44403c;
      font-size: 13px;
    }
    h2 {
      font-size: 14.5px;
      text-transform: uppercase;
      margin: 22px 0 10px;
      padding-bottom: 4px;
      border-bottom: 1px solid #d6d3d1;
      color: #292524;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
      margin-bottom: 16px;
    }
    .kpi-box {
      border: 1px solid #d6d3d1;
      padding: 10px 12px;
      background: #fafaf9;
    }
    .kpi-box span { display: block; font-size: 11.5px; color: #57534e; }
    .kpi-box strong { display: block; font-size: 20px; margin: 3px 0; }
    .kpi-box small { font-size: 11.5px; color: #78716c; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
      font-size: 12.8px;
    }
    th, td {
      border: 1px solid #d6d3d1;
      padding: 7px 10px;
      text-align: left;
    }
    th {
      background: #f5f5f4;
      font-weight: 700;
    }
    td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
    tr.summary-row td {
      font-weight: 700;
      background: #fafaf9;
    }
    .two-col {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 16px;
    }
    .signatures {
      margin-top: 32px;
      display: grid;
      grid-template-columns: 1fr 1fr;
      text-align: center;
      gap: 24px;
    }
    .signatures p { margin: 4px 0 56px; font-style: italic; color: #57534e; font-size: 12.5px; }
    @media print {
      body { background: #ffffff; padding: 0; }
      .toolbar { display: none !important; }
      .sheet { border: 0; box-shadow: none; padding: 12px 18px; max-width: none; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <span>Bản xem trước báo cáo chuẩn A4 — Chọn <strong>In / Lưu dưới dạng PDF</strong> trong hộp thoại in.</span>
    <button type="button" onclick="window.print()">In báo cáo / Lưu PDF</button>
  </div>
  <div class="sheet">
    <div class="doc-header">
      <div class="doc-org">
        <strong>HỆ THỐNG TRÒ CHUYỆN TRỰC TUYẾN PINGPONG</strong>
        <small>Phân hệ Quản trị, Thống kê &amp; Tuân thủ An toàn Thông tin</small>
      </div>
      <div class="doc-org" style="text-align:right">
        <strong>BÁO CÁO SỐ LIỆU THỰC TẾ</strong>
        <small>Trích xuất lúc: ${escapeHtml(nowText)}</small>
      </div>
    </div>

    <div class="doc-title">
      <h1>Báo Cáo Thống Kê Vận Hành &amp; Kiểm Duyệt Hệ Thống</h1>
      <p>Kỳ thống kê: <strong>${escapeHtml(periodSummaryLabel)}</strong> (từ ${escapeHtml(firstDate)} đến ${escapeHtml(lastDate)})</p>
      <p>Người trích xuất: <strong>${escapeHtml(adminLabel)}</strong></p>
    </div>

    <h2>1. Chỉ số tổng quan hệ thống (KPI)</h2>
    <div class="kpi-grid">
      <div class="kpi-box">
        <span>Tổng tài khoản</span>
        <strong>${escapeHtml(dashboard.users.total.toLocaleString('vi-VN'))}</strong>
        <small>${escapeHtml(dashboard.users.active)} hoạt động · ${escapeHtml(userDelta)} kỳ này</small>
      </div>
      <div class="kpi-box">
        <span>Tin nhắn (${escapeHtml(dashboard.days)} ngày)</span>
        <strong>${escapeHtml(dashboard.totals.messagesPeriod.toLocaleString('vi-VN'))}</strong>
        <small>Hôm nay: ${escapeHtml(dashboard.totals.messagesToday)} · ${escapeHtml(msgDelta)}</small>
      </div>
      <div class="kpi-box">
        <span>Cuộc gọi &amp; Đàm thoại</span>
        <strong>${escapeHtml(dashboard.totals.callsPeriod.toLocaleString('vi-VN'))}</strong>
        <small>${escapeHtml(formatDurationSeconds(calls.totalDurationSeconds))} · ${escapeHtml(callDelta)}</small>
      </div>
      <div class="kpi-box">
        <span>Kiểm duyệt &amp; Lưu trữ</span>
        <strong>${escapeHtml(dashboard.totals.pendingReports)} chờ</strong>
        <small>Xử lý ${escapeHtml(resolutionRate)} · ${escapeHtml(formatBytes(dashboard.totals.uploadBytesTotal))}</small>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th>Hạng mục thống kê</th>
          <th class="num">Số liệu</th>
          <th>Chi tiết / Đánh giá</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>Người dùng hoạt động (DAU 24h / WAU 7 ngày)</td>
          <td class="num">${escapeHtml(dashboard.users.active24h ?? 0)} / ${escapeHtml(dashboard.users.active7d ?? 0)}</td>
          <td>Bị khóa: ${escapeHtml(dashboard.users.blocked)} · Xóa mềm: ${escapeHtml(dashboard.users.deleted)} · Quản trị viên: ${escapeHtml(dashboard.users.admins)}</td>
        </tr>
        <tr>
          <td>Không gian hội thoại đang hoạt động</td>
          <td class="num">${escapeHtml(((dashboard.totals.directConversationsTotal ?? 0) + dashboard.totals.groupsTotal).toLocaleString('vi-VN'))}</td>
          <td>Trò chuyện trực tiếp (1-1): ${escapeHtml(dashboard.totals.directConversationsTotal ?? 0)} · Nhóm trò chuyện: ${escapeHtml(dashboard.totals.groupsTotal)}</td>
        </tr>
        <tr>
          <td>Đa phương tiện &amp; Tệp đính kèm</td>
          <td class="num">${escapeHtml(dashboard.totals.uploadFilesTotal.toLocaleString('vi-VN'))} tệp</td>
          <td>Tổng dung lượng lưu trữ mã hóa: ${escapeHtml(formatBytes(dashboard.totals.uploadBytesTotal))}</td>
        </tr>
        <tr>
          <td>Trí tuệ nhân tạo (AI Assistant &amp; Chống Spam)</td>
          <td class="num">${escapeHtml(ai.total.toLocaleString('vi-VN'))} tác vụ</td>
          <td>Chat AI: ${escapeHtml(ai.chat)} · Tóm tắt: ${escapeHtml(ai.summary)} · Gợi ý trả lời: ${escapeHtml(ai.replySuggestions)} · Cảnh báo Spam: ${escapeHtml(dashboard.totals.spamDetectedPeriod ?? 0)}</td>
        </tr>
      </tbody>
    </table>

    <div class="two-col">
      <div>
        <h2>2. Cơ cấu loại tin nhắn (${escapeHtml(dashboard.days)} ngày)</h2>
        <table>
          <thead>
            <tr>
              <th>Loại nội dung</th>
              <th class="num">Số lượng</th>
              <th class="num">Tỷ trọng</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>Văn bản (Text)</td><td class="num">${escapeHtml(msgTypes.text)}</td><td class="num">${escapeHtml(sharePercent(msgTypes.text, msgTotal))}</td></tr>
            <tr><td>Hình ảnh (Image)</td><td class="num">${escapeHtml(msgTypes.image)}</td><td class="num">${escapeHtml(sharePercent(msgTypes.image, msgTotal))}</td></tr>
            <tr><td>Tệp đính kèm (File)</td><td class="num">${escapeHtml(msgTypes.file)}</td><td class="num">${escapeHtml(sharePercent(msgTypes.file, msgTotal))}</td></tr>
            <tr><td>Tin nhắn thoại (Voice)</td><td class="num">${escapeHtml(msgTypes.voice)}</td><td class="num">${escapeHtml(sharePercent(msgTypes.voice, msgTotal))}</td></tr>
            <tr><td>Vị trí (Location)</td><td class="num">${escapeHtml(msgTypes.location)}</td><td class="num">${escapeHtml(sharePercent(msgTypes.location, msgTotal))}</td></tr>
            <tr><td>Bản ghi cuộc gọi (Call)</td><td class="num">${escapeHtml(msgTypes.call)}</td><td class="num">${escapeHtml(sharePercent(msgTypes.call, msgTotal))}</td></tr>
          </tbody>
        </table>
      </div>
      <div>
        <h2>3. Kiểm duyệt &amp; Cuộc gọi</h2>
        <table>
          <thead>
            <tr>
              <th>Chỉ tiêu</th>
              <th class="num">Số lượng</th>
              <th>Ghi chú</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>Cuộc gọi Thoại / Video</td><td class="num">${escapeHtml(calls.audio)} / ${escapeHtml(calls.video)}</td><td>Hoàn tất: ${escapeHtml(calls.completed)}</td></tr>
            <tr><td>Cuộc gọi có AI tóm tắt</td><td class="num">${escapeHtml(calls.aiSummaries)}</td><td>Nhỡ/Hủy: ${escapeHtml(calls.missedOrRejected)}</td></tr>
            <tr><td>Báo cáo Chờ / Đang xử lý</td><td class="num">${escapeHtml(reports.open)} / ${escapeHtml(reports.reviewing)}</td><td>Ưu tiên kiểm duyệt</td></tr>
            <tr><td>Báo cáo Đã giải quyết / Bác bỏ</td><td class="num">${escapeHtml(reports.resolved)} / ${escapeHtml(reports.dismissed)}</td><td>Hoàn tất: ${escapeHtml(resolutionRate)}</td></tr>
            <tr><td>Đối tượng bị báo cáo</td><td class="num">${escapeHtml(reports.total)}</td><td>Tin: ${escapeHtml(reports.byTarget.message)}, User: ${escapeHtml(reports.byTarget.user)}, Ảnh: ${escapeHtml(reports.byTarget.attachment)}</td></tr>
            <tr><td>Doanh thu Business trong kỳ</td><td class="num">${escapeHtml((dashboard.totals.revenuePeriod ?? seriesTotals.revenue).toLocaleString('vi-VN'))}đ</td><td>${escapeHtml(dashboard.totals.paidOrdersPeriod ?? 0)} đơn thành công · ${escapeHtml(dashboard.totals.activeBusinessSubscribers ?? 0)} hội viên active</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <h2>4. ${dashboard.days > 90 ? 'Thống kê chi tiết biến động theo tháng' : 'Thống kê chi tiết biến động theo ngày'}</h2>
    ${buildDailyMessagesSvgChart(dashboard.series, dashboard.days > 90)}
    <table>
      <thead>
        <tr>
          <th>${dashboard.days > 90 ? 'Tháng' : 'Ngày'}</th>
          <th class="num">Đăng ký mới</th>
          <th class="num">Tin nhắn</th>
          <th class="num">Cuộc gọi</th>
          <th class="num">Doanh thu (VND)</th>
        </tr>
      </thead>
      <tbody>
        ${dashboard.series
          .map(
            (point) => `<tr>
          <td>${escapeHtml(point.date)}</td>
          <td class="num">${escapeHtml(point.newUsers.toLocaleString('vi-VN'))}</td>
          <td class="num">${escapeHtml(point.messages.toLocaleString('vi-VN'))}</td>
          <td class="num">${escapeHtml(point.calls.toLocaleString('vi-VN'))}</td>
          <td class="num">${escapeHtml(Number(point.revenue ?? 0).toLocaleString('vi-VN'))}đ</td>
        </tr>`,
          )
          .join('')}
        <tr class="summary-row">
          <td>TỔNG CỘNG (${dashboard.days > 90 ? `${escapeHtml(monthCount)} THÁNG` : `${escapeHtml(dashboard.days)} NGÀY`})</td>
          <td class="num">${escapeHtml(seriesTotals.newUsers.toLocaleString('vi-VN'))}</td>
          <td class="num">${escapeHtml(seriesTotals.messages.toLocaleString('vi-VN'))}</td>
          <td class="num">${escapeHtml(seriesTotals.calls.toLocaleString('vi-VN'))}</td>
          <td class="num">${escapeHtml(seriesTotals.revenue.toLocaleString('vi-VN'))}đ</td>
        </tr>
        <tr class="summary-row">
          <td>${dashboard.days > 90 ? 'TRUNG BÌNH / THÁNG' : 'TRUNG BÌNH / NGÀY'}</td>
          <td class="num">${escapeHtml((seriesTotals.newUsers / dayCount).toFixed(1))}</td>
          <td class="num">${escapeHtml((seriesTotals.messages / dayCount).toFixed(1))}</td>
          <td class="num">${escapeHtml((seriesTotals.calls / dayCount).toFixed(1))}</td>
          <td class="num">${escapeHtml(Math.round(seriesTotals.revenue / dayCount).toLocaleString('vi-VN'))}đ</td>
        </tr>
      </tbody>
    </table>

    <div class="signatures">
      <div>
        <strong>NGƯỜI LẬP BÁO CÁO</strong>
        <p>(Ký, ghi rõ họ tên)</p>
        <strong>${escapeHtml(exportedBy?.displayName ?? 'Quản trị viên')}</strong>
      </div>
      <div>
        <strong>XÁC NHẬN QUẢN TRỊ HỆ THỐNG</strong>
        <p>(Ký, đóng dấu xác nhận)</p>
        <strong>Hệ thống PingPong</strong>
      </div>
    </div>
  </div>
</body>
</html>`;
}

function buildDailyMessagesSvgChart(
  series: AdminDashboardData['series'],
  isMonthly = false,
): string {
  if (!series.length) return '';
  const width = 760;
  const height = 160;
  const padLeft = 42;
  const padRight = 12;
  const padTop = 14;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const values = series.map((p) => p.messages);
  const maxVal = Math.max(1, ...values);
  const step = plotW / series.length;
  const barW = Math.max(4, Math.min(26, step * 0.64));
  const labelEvery = Math.max(1, Math.ceil(series.length / 10));

  const gridLines = [0, 0.5, 1].map((ratio) => {
    const y = padTop + plotH * (1 - ratio);
    const tickVal = Math.round(maxVal * ratio);
    return `<line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}" stroke="#e7e5e4" stroke-width="1" />
      <text x="${padLeft - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="#57534e">${escapeHtml(tickVal.toLocaleString('vi-VN'))}</text>`;
  });

  const bars = series.map((point, idx) => {
    const h =
      point.messages > 0 ? Math.max(2, (point.messages / maxVal) * plotH) : 1;
    const x = padLeft + idx * step + (step - barW) / 2;
    const y = padTop + plotH - h;
    const fill = idx === series.length - 1 ? '#b75020' : '#d97706';
    const shortDate =
      point.date.length >= 10
        ? `${point.date.slice(8, 10)}/${point.date.slice(5, 7)}`
        : point.date;
    const showLabel = idx % labelEvery === 0 || idx === series.length - 1;
    const label = showLabel
      ? `<text x="${(x + barW / 2).toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="9.5" fill="#57534e">${escapeHtml(shortDate)}</text>`
      : '';
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${fill}" />${label}`;
  });

  const chartTitle = isMonthly
    ? 'Biểu đồ lưu lượng tin nhắn theo tháng'
    : 'Biểu đồ lưu lượng tin nhắn theo ngày';
  return `<div style="margin: 8px 0 14px; border: 1px solid #d6d3d1; padding: 10px 12px; background: #fafaf9;">
    <div style="font-size: 11.5px; color: #57534e; margin-bottom: 6px; font-weight: 700;">${chartTitle}</div>
    <svg viewBox="0 0 ${width} ${height}" width="100%" height="150" role="img" aria-label="${chartTitle}" style="display:block;">
      ${gridLines.join('')}
      ${bars.join('')}
    </svg>
  </div>`;
}

export interface AdminReportPrintOptions {
  exportedBy?: { displayName?: string; email?: string };
  scopeDescription?: string;
}

function buildPrintableAdminDocument(params: {
  pageTitle: string;
  toolbarLabel: string;
  docHeading: string;
  scopeDescription?: string;
  exportedBy?: { displayName?: string; email?: string };
  kpis: { label: string; value: string; note?: string }[];
  bodyHtml: string;
  footerSource: string;
  totalRows: number;
}): string {
  const nowText = formatDateTime(new Date().toISOString());
  const adminLabel = params.exportedBy?.displayName
    ? `${params.exportedBy.displayName}${params.exportedBy.email ? ` (${params.exportedBy.email})` : ''}`
    : 'Quản trị viên Hệ thống';

  const kpiHtml = params.kpis
    .map(
      (k) => `<div class="kpi-box">
        <span>${escapeHtml(k.label)}</span>
        <strong>${escapeHtml(k.value)}</strong>
        ${k.note ? `<small>${escapeHtml(k.note)}</small>` : ''}
      </div>`,
    )
    .join('');

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(params.pageTitle)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px 32px 44px;
      font-family: "Times New Roman", "Be Vietnam Pro", Georgia, serif;
      color: #1c1917;
      background: #f5f2ed;
      line-height: 1.48;
      font-size: 13px;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .toolbar {
      max-width: 980px;
      margin: 0 auto 14px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .toolbar-actions { display: flex; gap: 8px; }
    .toolbar button {
      padding: 8px 16px;
      border-radius: 8px;
      border: 1px solid #9a3f17;
      background: #b75020;
      color: #fff;
      font-weight: 700;
      font-size: 13px;
      cursor: pointer;
    }
    .toolbar button.secondary {
      border-color: #a8a29e;
      background: #ffffff;
      color: #292524;
    }
    .toolbar span { font-size: 13px; color: #57534e; }
    .sheet {
      max-width: 980px;
      margin: 0 auto;
      background: #ffffff;
      padding: 32px 40px;
      border: 1px solid #d6cfc7;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.08);
    }
    .doc-header {
      display: flex;
      justify-content: space-between;
      border-bottom: 2px solid #292524;
      padding-bottom: 12px;
      margin-bottom: 18px;
      gap: 16px;
    }
    .doc-org strong {
      display: block;
      font-size: 12.5px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .doc-org small { color: #57534e; font-size: 11.5px; }
    .doc-title { text-align: center; margin: 14px 0 18px; }
    .doc-title h1 {
      margin: 0 0 6px;
      font-size: 19px;
      text-transform: uppercase;
      letter-spacing: 0.4px;
    }
    .doc-title p { margin: 2px 0; color: #44403c; font-size: 12.5px; }
    h2 {
      font-size: 14px;
      text-transform: uppercase;
      margin: 18px 0 8px;
      padding-bottom: 4px;
      border-bottom: 1px solid #d6d3d1;
      color: #292524;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
      margin-bottom: 16px;
    }
    .kpi-box {
      border: 1px solid #d6d3d1;
      padding: 9px 11px;
      background: #fafaf9;
    }
    .kpi-box span { display: block; font-size: 11px; color: #57534e; }
    .kpi-box strong { display: block; font-size: 19px; margin: 2px 0; }
    .kpi-box small { font-size: 11px; color: #78716c; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 12px;
      font-size: 12px;
    }
    th, td {
      border: 1px solid #d6d3d1;
      padding: 6px 8px;
      text-align: left;
      vertical-align: top;
      word-break: break-word;
    }
    th { background: #f5f5f4; font-weight: 700; }
    td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
    code { font-family: ui-monospace, Consolas, monospace; font-size: 11px; }
    .foot {
      margin-top: 16px;
      padding-top: 10px;
      border-top: 1px dashed #a8a29e;
      display: flex;
      justify-content: space-between;
      font-size: 11.5px;
      color: #57534e;
    }
    .signatures {
      margin-top: 26px;
      display: grid;
      grid-template-columns: 1fr 1fr;
      text-align: center;
      gap: 24px;
    }
    .signatures p { margin: 4px 0 48px; font-style: italic; color: #57534e; font-size: 12px; }
    @page { size: A4 portrait; margin: 12mm; }
    @media print {
      body { background: #ffffff; padding: 0; font-size: 11.5px; }
      .toolbar { display: none !important; }
      .sheet { border: 0; box-shadow: none; padding: 0; max-width: none; }
      table { font-size: 10.5px; }
      th, td { padding: 5px 6px; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <span>${escapeHtml(params.toolbarLabel)} — Chọn <strong>Lưu dưới dạng PDF</strong> trong hộp thoại in.</span>
    <div class="toolbar-actions">
      <button type="button" onclick="window.print()">In / Lưu PDF (A4)</button>
      <button type="button" class="secondary" onclick="window.close()">Đóng</button>
    </div>
  </div>
  <div class="sheet">
    <div class="doc-header">
      <div class="doc-org">
        <strong>HỆ THỐNG TRÒ CHUYỆN TRỰC TUYẾN PINGPONG</strong>
        <small>Phân hệ Quản trị, Thống kê &amp; Tuân thủ An toàn Thông tin</small>
      </div>
      <div class="doc-org" style="text-align:right">
        <strong>BÁO CÁO QUẢN TRỊ</strong>
        <small>Trích xuất lúc: ${escapeHtml(nowText)}</small>
      </div>
    </div>

    <div class="doc-title">
      <h1>${escapeHtml(params.docHeading)}</h1>
      ${params.scopeDescription ? `<p>Phạm vi bộ lọc: <strong>${escapeHtml(params.scopeDescription)}</strong></p>` : ''}
      <p>Người trích xuất: <strong>${escapeHtml(adminLabel)}</strong></p>
    </div>

    <div class="kpi-grid">${kpiHtml}</div>
    ${params.bodyHtml}

    <div class="foot">
      <span>${escapeHtml(params.footerSource)}</span>
      <span>Tổng số dòng kết xuất: ${escapeHtml(params.totalRows.toLocaleString('vi-VN'))}</span>
    </div>

    <div class="signatures">
      <div>
        <strong>NGƯỜI LẬP BÁO CÁO</strong>
        <p>(Ký, ghi rõ họ tên)</p>
        <strong>${escapeHtml(params.exportedBy?.displayName ?? 'Quản trị viên')}</strong>
      </div>
      <div>
        <strong>XÁC NHẬN QUẢN TRỊ HỆ THỐNG</strong>
        <p>(Ký, đóng dấu xác nhận)</p>
        <strong>Hệ thống PingPong</strong>
      </div>
    </div>
  </div>
</body>
</html>`;
}

export function buildUsersListReportHtml(
  users: AdminUserAccount[],
  options?: AdminReportPrintOptions,
): string {
  const statusMap: Record<string, string> = {
    active: 'Hoạt động',
    blocked: 'Đã khóa',
    deleted: 'Đã xóa mềm',
  };
  const activeCount = users.filter((u) => u.status === 'active').length;
  const blockedCount = users.filter((u) => u.status === 'blocked').length;
  const adminCount = users.filter((u) => u.role === 'admin').length;

  const rowsHtml = users
    .map(
      (u, idx) => `<tr>
        <td class="num">${idx + 1}</td>
        <td><strong>${escapeHtml(u.displayName)}</strong><br /><small>${escapeHtml(u.email)}</small></td>
        <td>${u.role === 'admin' ? 'Quản trị viên' : 'Thành viên'}</td>
        <td>${escapeHtml(statusMap[u.status] ?? u.status)}</td>
        <td>${escapeHtml(formatDateTime(u.lastActiveAt))}</td>
        <td>${escapeHtml(formatDateTime(u.createdAt))}</td>
      </tr>`,
    )
    .join('');

  return buildPrintableAdminDocument({
    pageTitle: 'Báo cáo Danh sách Người dùng PingPong',
    toolbarLabel: 'Bản xem trước Danh sách Người dùng chuẩn A4',
    docHeading: 'Báo Cáo Danh Sách Tài Khoản Người Dùng',
    scopeDescription:
      options?.scopeDescription ?? 'Tất cả người dùng theo bộ lọc hiện tại',
    exportedBy: options?.exportedBy,
    kpis: [
      {
        label: 'Tổng tài khoản kết xuất',
        value: users.length.toLocaleString('vi-VN'),
      },
      { label: 'Đang hoạt động', value: activeCount.toLocaleString('vi-VN') },
      { label: 'Đã khóa', value: blockedCount.toLocaleString('vi-VN') },
      { label: 'Quản trị viên', value: adminCount.toLocaleString('vi-VN') },
    ],
    bodyHtml: `<h2>Danh sách chi tiết tài khoản</h2>
      <table>
        <thead>
          <tr>
            <th class="num">#</th>
            <th>Người dùng &amp; Email</th>
            <th>Vai trò</th>
            <th>Trạng thái</th>
            <th>Hoạt động gần nhất</th>
            <th>Ngày tạo</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml || '<tr><td colspan="6">Không có tài khoản nào trong danh sách hiện tại.</td></tr>'}
        </tbody>
      </table>`,
    footerSource: 'Nguồn dữ liệu: Phân hệ Quản lý Người dùng PingPong Admin',
    totalRows: users.length,
  });
}

export function buildReportsListReportHtml(
  reports: AdminReportExportItem[],
  options?: AdminReportPrintOptions,
): string {
  const statusLabels: Record<string, string> = {
    open: 'Chờ xử lý',
    reviewing: 'Đang xem xét',
    resolved: 'Đã giải quyết',
    dismissed: 'Đã bác bỏ',
  };
  const targetLabels: Record<string, string> = {
    user: 'Người dùng',
    message: 'Tin nhắn',
    attachment: 'Ảnh đính kèm',
    call: 'Cuộc gọi',
    conversation: 'Hội thoại',
  };
  const openCount = reports.filter((r) => r.status === 'open').length;
  const reviewingCount = reports.filter((r) => r.status === 'reviewing').length;
  const resolvedCount = reports.filter((r) => r.status === 'resolved').length;
  const dismissedCount = reports.filter((r) => r.status === 'dismissed').length;

  const rowsHtml = reports
    .map(
      (r, idx) => `<tr>
        <td class="num">${idx + 1}</td>
        <td>${escapeHtml(formatDateTime(r.createdAt))}</td>
        <td>${escapeHtml(targetLabels[r.targetType] ?? r.targetType)}</td>
        <td>${
          r.subjectUser
            ? `<strong>${escapeHtml(r.subjectUser.displayName)}</strong><br /><small>${escapeHtml(r.subjectUser.email)}</small>`
            : `<code>${escapeHtml(r.targetId.slice(0, 12))}</code>`
        }</td>
        <td>${
          r.reporterProfile
            ? `${escapeHtml(r.reporterProfile.displayName)}<br /><small>${escapeHtml(r.reporterProfile.email)}</small>`
            : `<code>${escapeHtml(r.reporterId.slice(0, 12))}</code>`
        }</td>
        <td>${escapeHtml(r.reason)}</td>
        <td>${escapeHtml(statusLabels[r.status] ?? r.status)}</td>
        <td>${escapeHtml(r.resolution ?? '—')}</td>
      </tr>`,
    )
    .join('');

  return buildPrintableAdminDocument({
    pageTitle: 'Báo cáo Kiểm duyệt & Xử lý Vi phạm PingPong',
    toolbarLabel: 'Bản xem trước Báo cáo Vi phạm chuẩn A4',
    docHeading: 'Báo Cáo Thống Kê & Xử Lý Vi Phạm Cộng Đồng',
    scopeDescription:
      options?.scopeDescription ?? 'Danh sách báo cáo theo bộ lọc hiện tại',
    exportedBy: options?.exportedBy,
    kpis: [
      { label: 'Tổng báo cáo', value: reports.length.toLocaleString('vi-VN') },
      { label: 'Chờ / Đang xử lý', value: `${openCount} / ${reviewingCount}` },
      { label: 'Đã giải quyết', value: resolvedCount.toLocaleString('vi-VN') },
      { label: 'Đã bác bỏ', value: dismissedCount.toLocaleString('vi-VN') },
    ],
    bodyHtml: `<h2>Chi tiết hàng đợi báo cáo vi phạm</h2>
      <table>
        <thead>
          <tr>
            <th class="num">#</th>
            <th>Thời gian</th>
            <th>Loại</th>
            <th>Đối tượng bị báo cáo</th>
            <th>Người gửi</th>
            <th>Lý do</th>
            <th>Trạng thái</th>
            <th>Kết luận</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml || '<tr><td colspan="8">Không có báo cáo vi phạm nào trong phạm vi lọc.</td></tr>'}
        </tbody>
      </table>`,
    footerSource:
      'Nguồn dữ liệu: Phân hệ Kiểm duyệt & An toàn Cộng đồng PingPong',
    totalRows: reports.length,
  });
}

export function buildAuditLogsReportHtml(
  logs: AdminAuditLogItem[],
  options?: AdminReportPrintOptions,
): string {
  const uniqueActions = new Set(logs.map((l) => l.action)).size;
  const uniqueActors = new Set(logs.map((l) => l.actorId ?? 'system')).size;
  const latestTime = logs[0]?.createdAt
    ? formatDateTime(logs[0].createdAt)
    : '—';

  const rowsHtml = logs
    .map((log, idx) => {
      const metaText = JSON.stringify(log.metadata ?? {});
      const shortMeta =
        metaText.length > 140 ? `${metaText.slice(0, 140)}…` : metaText;
      return `<tr>
        <td class="num">${idx + 1}</td>
        <td>${escapeHtml(formatDateTime(log.createdAt))}</td>
        <td>${
          log.actor
            ? `<strong>${escapeHtml(log.actor.displayName)}</strong><br /><small>${escapeHtml(log.actor.email)}</small>`
            : escapeHtml(log.actorId ?? 'system')
        }</td>
        <td><code>${escapeHtml(log.action)}</code></td>
        <td>${escapeHtml(log.targetType ?? 'system')}${log.targetId ? `<br /><code>${escapeHtml(log.targetId.slice(0, 12))}</code>` : ''}</td>
        <td><code>${escapeHtml(shortMeta)}</code></td>
      </tr>`;
    })
    .join('');

  return buildPrintableAdminDocument({
    pageTitle: 'Báo cáo Nhật ký Kiểm toán (Audit Log) PingPong',
    toolbarLabel: 'Bản xem trước Nhật ký Audit chuẩn A4',
    docHeading: 'Báo Cáo Nhật Ký Kiểm Toán & Tuân Thủ Hệ Thống',
    scopeDescription:
      options?.scopeDescription ?? 'Nhật ký kiểm toán theo bộ lọc hiện tại',
    exportedBy: options?.exportedBy,
    kpis: [
      {
        label: 'Tổng bản ghi Audit',
        value: logs.length.toLocaleString('vi-VN'),
      },
      { label: 'Loại hành động', value: uniqueActions.toLocaleString('vi-VN') },
      { label: 'Người thực hiện', value: uniqueActors.toLocaleString('vi-VN') },
      { label: 'Bản ghi mới nhất', value: latestTime },
    ],
    bodyHtml: `<h2>Chi tiết nhật ký kiểm toán</h2>
      <table>
        <thead>
          <tr>
            <th class="num">#</th>
            <th>Thời gian</th>
            <th>Người thực hiện</th>
            <th>Hành động</th>
            <th>Đối tượng</th>
            <th>Metadata</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml || '<tr><td colspan="6">Không có bản ghi nhật ký nào trong phạm vi lọc.</td></tr>'}
        </tbody>
      </table>`,
    footerSource: 'Nguồn dữ liệu: Nhật ký Kiểm toán Bất biến PingPong Admin',
    totalRows: logs.length,
  });
}
