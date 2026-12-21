import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bot,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Cloud,
  Crown,
  FileJson,
  Flag,
  HardDrive,
  LayoutDashboard,
  MessageCircle,
  Minus,
  PhoneCall,
  Printer,
  RotateCw,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import * as api from '../../lib/api';
import type { User } from '../../lib/api';
import { PingPongLogo } from '../../components/PingPongLogo';
import { acquireChatSocket } from '../../lib/realtime';
import { AdminAuditCompliance } from './AdminAuditCompliance';
import { AdminBusiness } from './AdminBusiness';
import { AdminCloud } from './AdminCloud';
import { AdminUsers } from './AdminUsers';
import {
  computeChartAxisTicks,
  computeGrowthBadge,
  exportDashboardCsv,
  exportDashboardJson,
  exportUsersListCsv,
  formatBytes,
  formatDateTime,
  printDashboardFormalReport,
  type AdminDashboardData,
  type AdminUserAccount,
} from './admin-export';
import {
  buildDemoDashboard,
  chartDate,
  formatShortIsoDate,
  initialUsers,
} from './admin-demo';
import { sections, type AdminSection, type AdminUser } from './admin-model';
import './admin.css';
import { ReportQueue } from '../reports/ReportQueue';

const icons = {
  overview: LayoutDashboard,
  users: Users,
  business: Crown,
  cloud: Cloud,
  reports: Flag,
  activity: ClipboardList,
};

type SeriesMetric = 'messages' | 'newUsers' | 'calls' | 'revenue';

const metricLabels: Record<SeriesMetric, string> = {
  messages: 'Tin nhắn',
  newUsers: 'Đăng ký mới',
  calls: 'Cuộc gọi',
  revenue: 'Doanh thu',
};

function formatSeriesValue(
  metric: SeriesMetric,
  value: number,
  maxFractionDigits = 0,
) {
  const formatted = value.toLocaleString('vi-VN', {
    maximumFractionDigits: maxFractionDigits,
  });
  return metric === 'revenue' ? `${formatted}đ` : formatted;
}

function isoDateVn(offsetDays = 0) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(new Date(Date.now() + offsetDays * 86_400_000));
}

function formatIsoDayVn(isoDay: string) {
  const m = isoDay.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : isoDay;
}

const OVERVIEW_PERIOD_PRESETS = [
  { id: '1', label: 'Hôm nay', adminOnly: false },
  { id: '7', label: '7 ngày', adminOnly: false },
  { id: '14', label: '14 ngày', adminOnly: false },
  { id: '30', label: '30 ngày', adminOnly: false },
  { id: '90', label: 'Quý (90 ngày)', adminOnly: true },
  { id: '365', label: 'Năm (12 tháng)', adminOnly: true },
] as const;

const avatarTones = ['peach', 'sage', 'lilac', 'sand'] as const;
function avatarTone(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return avatarTones[Math.abs(hash) % avatarTones.length];
}

export function Admin({ user, onBack }: { user?: User; onBack: () => void }) {
  const isAdmin = user?.role === 'admin';
  const readSection = (): AdminSection =>
    sections.find((s) => `#${s.id}` === location.hash)?.id ?? 'overview';
  const [section, setSection] = useState<AdminSection>(readSection);
  const [users, setUsers] = useState(initialUsers);
  const [pending, setPending] = useState(0);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [period, setPeriod] = useState('14');
  const [customFrom, setCustomFrom] = useState(() => isoDateVn(-13));
  const [customTo, setCustomTo] = useState(() => isoDateVn(0));
  const selectPresetPeriod = (next: string) => {
    const n = Number(next) || 14;
    setPeriod(next);
    setCustomFrom(isoDateVn(-(n - 1)));
    setCustomTo(isoDateVn(0));
  };
  const [seriesMetric, setSeriesMetric] = useState<SeriesMetric>('messages');
  const [logs, setLogs] = useState<{ text: string; time: string }[]>([]);
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<AdminUser | null>(null);
  const [focusUserId, setFocusUserId] = useState<string | null>(null);

  const [dashboard, setDashboard] = useState<AdminDashboardData | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState('');
  const [recentRealUsers, setRecentRealUsers] = useState<AdminUserAccount[]>(
    [],
  );
  const [businessRefreshSeq, setBusinessRefreshSeq] = useState(0);
  const [reportsRefreshSeq, setReportsRefreshSeq] = useState(0);

  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const dashboardRequest = useRef(0);

  const loadDashboard = useCallback(
    async (
      days = period,
      silent = false,
      fromDate = customFrom,
      toDate = customTo,
    ) => {
      if (!isAdmin) return;
      if (days === 'custom' && fromDate && toDate && fromDate > toDate) {
        if (!silent) {
          setDashboardError('Ngày bắt đầu không được lớn hơn ngày kết thúc.');
        }
        return;
      }
      const request = ++dashboardRequest.current;
      if (!silent) {
        setDashboardLoading(true);
        setDashboardError('');
      }
      try {
        const dashUrl =
          days === 'custom' && (fromDate || toDate)
            ? `/admin/dashboard?${new URLSearchParams({
                ...(fromDate ? { from: fromDate } : {}),
                ...(toDate ? { to: toDate } : {}),
              }).toString()}`
            : `/admin/dashboard?days=${Number(days) || 14}`;
        const [dash, recent] = await Promise.all([
          api.authenticated<AdminDashboardData>(dashUrl),
          api.authenticated<{ items: AdminUserAccount[] }>(
            '/admin/users?limit=6',
          ),
        ]);
        if (request !== dashboardRequest.current) return;
        setDashboard(dash);
        setPending(dash.totals.pendingReports);
        setRecentRealUsers(recent.items);
        if (silent) setDashboardError('');
      } catch (e) {
        if (request === dashboardRequest.current && !silent)
          setDashboardError(api.errorMessage(e));
      } finally {
        if (request === dashboardRequest.current && !silent) {
          setDashboardLoading(false);
        }
      }
    },
    [isAdmin, period, customFrom, customTo],
  );

  const sectionRef = useRef(section);
  sectionRef.current = section;
  const periodRef = useRef(period);
  periodRef.current = period;

  useEffect(() => {
    if (!isAdmin || !user?.id) return;
    let stopped = false;
    const hub = acquireChatSocket(user.id);
    const client = hub.socket;
    const onAdminUpdated = (event?: {
      scope?: 'business' | 'reports' | 'cloud';
      action?: string;
      orderCode?: string;
    }) => {
      if (stopped || !event) return;
      if (event.scope === 'cloud') {
        setBusinessRefreshSeq((v) => v + 1);
        if (event.action === 'order_paid')
          setNotice('Đã nhận thanh toán Cloud ' + event.orderCode + '.');
        return;
      }
      if (event.scope === 'business') {
        setBusinessRefreshSeq((v) => v + 1);
        if (event.action === 'order_paid') {
          setNotice(
            event.orderCode
              ? `Đơn Business ${event.orderCode} vừa được thanh toán thành công.`
              : 'Vừa có đơn Business thanh toán thành công.',
          );
        }
        return;
      }
      if (event.scope === 'reports') {
        setReportsRefreshSeq((v) => v + 1);
        void loadDashboard(periodRef.current, true);
        if (
          event.action === 'report_created' &&
          sectionRef.current !== 'reports'
        ) {
          setNotice('Có báo cáo vi phạm mới vừa được gửi đến hàng đợi.');
        }
      }
    };
    client.on('admin:updated', onAdminUpdated);

    let lastFocusSync = 0;
    const onWake = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastFocusSync < 5000) return;
      lastFocusSync = now;
      void loadDashboard(periodRef.current, true);
      if (sectionRef.current === 'business' || sectionRef.current === 'cloud') {
        setBusinessRefreshSeq((v) => v + 1);
      } else if (sectionRef.current === 'reports') {
        setReportsRefreshSeq((v) => v + 1);
      }
    };
    window.addEventListener('focus', onWake);
    document.addEventListener('visibilitychange', onWake);

    return () => {
      stopped = true;
      client.off('admin:updated', onAdminUpdated);
      window.removeEventListener('focus', onWake);
      document.removeEventListener('visibilitychange', onWake);
      hub.release();
    };
  }, [isAdmin, user?.id, loadDashboard]);

  useEffect(() => {
    void loadDashboard(period);
    return () => {
      dashboardRequest.current++;
    };
  }, [loadDashboard, period]);

  useEffect(() => {
    const sync = () => {
      setSection(readSection());
      setQuery('');
      setPage(1);
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  useEffect(() => {
    if (selected) {
      if (!dialog.current?.open) dialog.current?.showModal();
    } else if (dialog.current?.open) {
      dialog.current.close();
    }
  }, [selected]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 4500);
    return () => clearTimeout(timer);
  }, [notice]);

  const current = sections.find((s) => s.id === section)!;
  const filtered = users.filter(
    (u) =>
      `${u.name} ${u.email} ${u.id}`
        .toLocaleLowerCase('vi')
        .includes(query.toLocaleLowerCase('vi')) &&
      (filter === 'all' || u.status === filter),
  );
  const pageSize = section === 'overview' ? 4 : 5;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visibleUsers = filtered.slice(
    (Math.min(page, pageCount) - 1) * pageSize,
    Math.min(page, pageCount) * pageSize,
  );

  function navigate(id: AdminSection, targetUserId?: string) {
    if (targetUserId) setFocusUserId(targetUserId);
    location.hash = id;
    setSection(id);
    setPage(1);
    setQuery('');
    setFilter('all');
    requestAnimationFrame(() => heading.current?.focus());
  }

  function record(text: string) {
    setLogs((old) => [
      {
        text,
        time: new Date().toLocaleTimeString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh',
        }),
      },
      ...old,
    ]);
    setNotice(`${text} — dữ liệu xem thử.`);
  }

  function activeDashboardSnapshot(): AdminDashboardData {
    if (isAdmin && dashboard) return dashboard;
    return buildDemoDashboard(Number(period) || 14, pending);
  }

  const isCustomPeriod = period === 'custom' && Boolean(customFrom || customTo);
  const customRangeLabel = isCustomPeriod
    ? customFrom && customTo
      ? `${formatIsoDayVn(customFrom)} – ${formatIsoDayVn(customTo)}`
      : customFrom
        ? `Từ ${formatIsoDayVn(customFrom)}`
        : `Đến ${formatIsoDayVn(customTo)}`
    : undefined;

  function activeDashboardPeriodLabel(snap: AdminDashboardData) {
    if (isCustomPeriod && customRangeLabel) {
      return `${customRangeLabel} (${snap.days} ngày)`;
    }
    return undefined;
  }

  function handleExportReportCsv() {
    if (isAdmin && !dashboard) return;
    const snap = activeDashboardSnapshot();
    const label = activeDashboardPeriodLabel(snap);
    exportDashboardCsv(
      snap,
      {
        displayName: user?.displayName,
        email: user?.email,
      },
      label,
    );
    setNotice(
      `Đã xuất báo cáo thống kê (${label ?? `${snap.days} ngày`}) ra tệp CSV.`,
    );
  }

  function handleExportReportJson() {
    if (isAdmin && !dashboard) return;
    const snap = activeDashboardSnapshot();
    exportDashboardJson(snap, {
      displayName: user?.displayName,
      email: user?.email,
    });
    setNotice(`Đã xuất dữ liệu thống kê (${snap.days} ngày) ra tệp JSON.`);
  }

  function handlePrintFormalReport() {
    if (isAdmin && !dashboard) return;
    const snap = activeDashboardSnapshot();
    const opened = printDashboardFormalReport(
      snap,
      {
        displayName: user?.displayName,
        email: user?.email,
      },
      activeDashboardPeriodLabel(snap),
    );
    if (!opened) {
      setDashboardError(
        'Trình duyệt đang chặn cửa sổ bật lên (popup). Hãy cho phép popup để mở trang In / Lưu PDF.',
      );
      return;
    }
    setNotice('Đã mở bản xem trước Báo cáo thống kê chuẩn A4 (In / Lưu PDF).');
  }

  async function exportOverviewUsers() {
    if (isAdmin) {
      setDashboardLoading(true);
      try {
        const res = await api.authenticated<{ items: AdminUserAccount[] }>(
          '/admin/users?limit=50',
        );
        exportUsersListCsv(res.items);
        setNotice(`Đã xuất ${res.items.length} người dùng ra tệp CSV.`);
      } catch (e) {
        setDashboardError(api.errorMessage(e));
      } finally {
        setDashboardLoading(false);
      }
      return;
    }

    const csvRows = filtered.map((u) => ({
      id: u.id,
      displayName: u.name,
      email: u.email,
      role: (u.role === 'Quản trị viên' ? 'admin' : 'user') as 'admin' | 'user',
      status: u.status,
      lastActiveAt: null,
      createdAt: u.joined,
    }));
    exportUsersListCsv(csvRows, 'pingpong-nguoi-dung-mau.csv');
    record('Đã xuất danh sách người dùng mẫu');
  }

  const activeData = activeDashboardSnapshot();
  const realSeries = isAdmin ? (dashboard?.series ?? []) : activeData.series;
  const monthBucketCount =
    realSeries.length || Math.max(1, Math.round(activeData.days / 30));
  const chartPeriodDescription =
    isCustomPeriod && customRangeLabel
      ? `kỳ ${customRangeLabel} (${activeData.days > 90 ? `${monthBucketCount} tháng` : `${activeData.days} ngày`})`
      : activeData.days > 90
        ? `${monthBucketCount} tháng gần nhất`
        : activeData.days === 1
          ? 'hôm nay'
          : `${activeData.days} ngày gần nhất`;
  const realValues = realSeries.map((point) =>
    Number(point[seriesMetric] ?? 0),
  );
  const realMax = Math.max(0, ...realValues);
  const axisTicks = computeChartAxisTicks(realMax);
  const axisMax = axisTicks[0];
  const periodSum = realValues.reduce((sum, n) => sum + n, 0);
  const avgPerDay = realSeries.length > 0 ? periodSum / realSeries.length : 0;
  const peakPoint = realSeries.reduce<{ date: string; value: number } | null>(
    (best, p) => {
      const val = Number(p[seriesMetric] ?? 0);
      if (!best || val >= best.value) return { date: p.date, value: val };
      return best;
    },
    null,
  );

  const breakdown = activeData.breakdown;
  const msgTypes = breakdown?.messageTypes ?? {
    text: 0,
    image: 0,
    file: 0,
    voice: 0,
    location: 0,
    call: 0,
  };
  const msgTypeTotal =
    msgTypes.text +
    msgTypes.image +
    msgTypes.file +
    msgTypes.voice +
    msgTypes.location +
    msgTypes.call;
  const msgTypeItems = [
    {
      key: 'text',
      label: 'Văn bản (Text)',
      count: msgTypes.text,
      tone: 'accent',
    },
    {
      key: 'image',
      label: 'Hình ảnh (Image)',
      count: msgTypes.image,
      tone: 'sage',
    },
    {
      key: 'file',
      label: 'Tệp tài liệu (File)',
      count: msgTypes.file,
      tone: 'lilac',
    },
    {
      key: 'voice',
      label: 'Tin nhắn thoại (Voice)',
      count: msgTypes.voice,
      tone: 'sand',
    },
    {
      key: 'call',
      label: 'Nhật ký cuộc gọi (Call)',
      count: msgTypes.call,
      tone: 'blue',
    },
    {
      key: 'location',
      label: 'Chia sẻ vị trí (GPS)',
      count: msgTypes.location,
      tone: 'muted',
    },
  ];

  const reportSummary = breakdown?.reports ?? {
    total: activeData.totals.pendingReports,
    open: activeData.totals.pendingReports,
    reviewing: 0,
    resolved: 0,
    dismissed: 0,
    byTarget: { user: 0, message: 0, attachment: 0, call: 0, conversation: 0 },
  };
  const handledReports = reportSummary.resolved + reportSummary.dismissed;
  const resolutionRate =
    reportSummary.total > 0
      ? Math.round((handledReports / reportSummary.total) * 100)
      : 100;

  const callStats = breakdown?.calls ?? {
    audio: 0,
    video: 0,
    completed: 0,
    missedOrRejected: 0,
    totalDurationSeconds: 0,
    aiSummaries: 0,
  };
  const aiStats = breakdown?.aiJobs ?? {
    total: 0,
    completed: 0,
    chat: 0,
    summary: 0,
    replySuggestions: 0,
  };

  const userGrowth = computeGrowthBadge(
    activeData.users.newPeriod,
    activeData.users.newPreviousPeriod,
  );
  const msgGrowth = computeGrowthBadge(
    activeData.totals.messagesPeriod,
    activeData.totals.messagesPreviousPeriod,
  );
  const revenueGrowth = computeGrowthBadge(
    activeData.totals.revenuePeriod ?? 0,
    activeData.totals.revenuePreviousPeriod ?? 0,
  );

  const kpiCards = [
    {
      title: 'Người dùng hệ thống',
      value: activeData.users.total.toLocaleString('vi-VN'),
      badge: userGrowth.label,
      tone: userGrowth.tone,
      direction: userGrowth.direction,
      icon: Users,
      color: 'peach',
      foot: `${activeData.users.active24h ?? 0} online 24h · ${activeData.users.active7d ?? 0} tuần qua · ${activeData.users.blocked} khóa`,
    },
    {
      title: `Lưu lượng tin nhắn (${activeData.days}d)`,
      value: activeData.totals.messagesPeriod.toLocaleString('vi-VN'),
      badge: msgGrowth.label,
      tone: msgGrowth.tone,
      direction: msgGrowth.direction,
      icon: MessageCircle,
      color: 'sage',
      foot: `Hôm nay: ${activeData.totals.messagesToday.toLocaleString('vi-VN')} · ${activeData.totals.directConversationsTotal ?? 0} chat 1-1 · ${activeData.totals.groupsTotal} nhóm`,
    },
    {
      title: `Doanh thu Business (${activeData.days}d)`,
      value: `${(activeData.totals.revenuePeriod ?? 0).toLocaleString('vi-VN')}đ`,
      badge: revenueGrowth.label,
      tone: revenueGrowth.tone,
      direction: revenueGrowth.direction,
      icon: Crown,
      color: 'lilac',
      foot: `${activeData.totals.paidOrdersPeriod ?? 0} đơn thành công · ${activeData.totals.activeBusinessSubscribers ?? 0} hội viên active · Tổng ${(activeData.totals.revenueTotal ?? 0).toLocaleString('vi-VN')}đ`,
    },
    {
      title: 'Kiểm duyệt & An toàn',
      value: String(activeData.totals.pendingReports).padStart(2, '0'),
      badge:
        activeData.totals.pendingReports > 0
          ? `${activeData.totals.pendingReports} chờ xử lý`
          : '100% đã xử lý',
      tone:
        activeData.totals.pendingReports > 0
          ? ('warning' as const)
          : ('positive' as const),
      direction: 'flat' as const,
      icon: Flag,
      color: 'sand',
      foot: `Tỷ lệ xử lý ${resolutionRate}% · ${activeData.totals.spamDetectedPeriod ?? 0} cảnh báo Spam AI`,
    },
  ];

  const handleClearFocusUser = useCallback(() => {
    setFocusUserId(null);
  }, []);

  return (
    <div className="admin-shell">
      <a className="admin-skip" href="#admin-content">
        Đến nội dung chính
      </a>
      <aside className="admin-sidebar">
        <a
          className="admin-brand"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onBack();
          }}
        >
          <span className="admin-brand-logo-wrap" aria-hidden="true">
            <PingPongLogo size={38} />
          </span>
          PingPong<span className="admin-brand-dot">.</span>
        </a>
        <div className="admin-space">
          <ShieldCheck size={19} />
          <div>
            <strong>Không gian quản trị</strong>
            <small>Thống kê &amp; Điều hành</small>
          </div>
          <span className="admin-space-dot" />
        </div>
        <p className="admin-nav-label">PHÂN HỆ QUẢN TRỊ</p>
        <nav aria-label="Quản trị">
          {sections.map((s) => {
            const Icon = icons[s.id];
            return (
              <button
                key={s.id}
                className={section === s.id ? 'is-active' : ''}
                aria-current={section === s.id ? 'page' : undefined}
                onClick={() => navigate(s.id)}
              >
                <Icon size={19} />
                {s.label}
                {s.id === 'reports' && pending > 0 && (
                  <span className="admin-count">{pending}</span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="admin-sidebar-bottom">
          <button className="admin-return" onClick={onBack}>
            <ArrowLeft size={17} />
            Quay lại ứng dụng
          </button>
          <div className="admin-profile">
            <span className="admin-avatar sand">
              {(user?.displayName ?? 'Admin').slice(0, 1)}
            </span>
            <div>
              <strong>{user?.displayName ?? 'Quản trị viên'}</strong>
              <small>PingPong Admin</small>
            </div>
            <ShieldCheck size={17} />
          </div>
        </div>
      </aside>
      <div className="admin-workspace">
        <header className="admin-topbar">
          <div className="admin-breadcrumbs">
            <span>Không gian quản trị</span>
            <ChevronRight size={14} />
            <strong>{current.label}</strong>
          </div>
          {!isAdmin && (
            <div className="admin-topbar-actions">
              <span className="admin-preview-pill">
                <i className="admin-live-dot" aria-hidden="true" />
                Chế độ xem thử
              </span>
            </div>
          )}
        </header>
        <main id="admin-content" className="admin-main">
          <div className="admin-page-heading">
            <div>
              <p className="admin-eyebrow">PINGPONG / QUẢN TRỊ HỆ THỐNG</p>
              <h1 ref={heading} tabIndex={-1}>
                {current.label}
                <span>.</span>
              </h1>
              <p>{current.description}</p>
            </div>
            {section === 'overview' && (
              <div className="admin-heading-actions">
                {isAdmin && (
                  <button
                    type="button"
                    className="admin-button"
                    disabled={dashboardLoading}
                    onClick={() => void loadDashboard(period)}
                  >
                    <RotateCw size={15} />
                    Làm mới
                  </button>
                )}
                <button
                  type="button"
                  className="admin-button"
                  disabled={isAdmin && !dashboard}
                  onClick={handleExportReportCsv}
                >
                  <ArrowDownToLine size={16} />
                  Xuất thống kê CSV
                </button>
                <button
                  type="button"
                  className="admin-button"
                  disabled={isAdmin && !dashboard}
                  onClick={handleExportReportJson}
                  title="Xuất dữ liệu thống kê định dạng JSON"
                >
                  <FileJson size={16} />
                  JSON
                </button>
                <button
                  type="button"
                  className="admin-button primary"
                  disabled={isAdmin && !dashboard}
                  onClick={handlePrintFormalReport}
                >
                  <Printer size={16} />
                  Xuất báo cáo PDF / In
                </button>
              </div>
            )}
            {!isAdmin && section === 'users' && (
              <div className="admin-heading-actions">
                <button
                  type="button"
                  className="admin-button primary"
                  onClick={() => void exportOverviewUsers()}
                >
                  <ArrowDownToLine size={16} />
                  Xuất danh sách mẫu CSV
                </button>
              </div>
            )}
          </div>
          {!isAdmin && (
            <div className="admin-demo-note">
              <ShieldCheck size={17} />
              <span>
                Đang hiển thị dữ liệu mô phỏng để xem trước bố cục và mẫu xuất
                báo cáo.
              </span>
            </div>
          )}

          {section === 'overview' && (
            <>
              <div
                className="admin-overview-period-bar"
                role="region"
                aria-label="Bộ lọc kỳ thống kê tổng quan"
              >
                <div
                  className="admin-overview-presets"
                  role="group"
                  aria-label="Chọn nhanh kỳ thống kê"
                >
                  <span className="admin-period-label">
                    <Calendar size={15} aria-hidden="true" />
                    Kỳ thống kê:
                  </span>
                  {OVERVIEW_PERIOD_PRESETS.filter(
                    (preset) => isAdmin || !preset.adminOnly,
                  ).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={`admin-plan-chip ${period === preset.id ? 'is-active' : ''}`}
                      onClick={() => selectPresetPeriod(preset.id)}
                    >
                      <span>{preset.label}</span>
                    </button>
                  ))}
                </div>
                {isAdmin && (
                  <div
                    className={`admin-overview-range ${period === 'custom' ? 'is-active' : ''}`}
                  >
                    <input
                      type="date"
                      aria-label="Từ ngày"
                      value={customFrom}
                      max={customTo || undefined}
                      onChange={(e) => {
                        const nextFrom = e.target.value;
                        setCustomFrom(nextFrom);
                        if (nextFrom && customTo && nextFrom > customTo) {
                          setCustomTo(nextFrom);
                        }
                        setPeriod('custom');
                      }}
                    />
                    <span>→</span>
                    <input
                      type="date"
                      aria-label="Đến ngày"
                      value={customTo}
                      min={customFrom || undefined}
                      onChange={(e) => {
                        const nextTo = e.target.value;
                        setCustomTo(nextTo);
                        if (customFrom && nextTo && customFrom > nextTo) {
                          setCustomFrom(nextTo);
                        }
                        setPeriod('custom');
                      }}
                    />
                  </div>
                )}
              </div>
              {isAdmin && dashboardError && (
                <div className="admin-inline-alert danger" role="alert">
                  {dashboardError}
                </div>
              )}
              <div className="admin-metrics">
                {kpiCards.map((m) => (
                  <article className="admin-metric" key={m.title}>
                    <div>
                      <span>{m.title}</span>
                      <span className={`admin-metric-icon ${m.color}`}>
                        <m.icon size={19} />
                      </span>
                    </div>
                    <strong>
                      {isAdmin && dashboardLoading && !dashboard
                        ? '…'
                        : m.value}
                    </strong>
                    <p>
                      <span className={`admin-${m.tone}`}>
                        {m.direction === 'up' && <ArrowUpRight size={13} />}
                        {m.direction === 'down' && <ArrowDownRight size={13} />}
                        {m.direction === 'flat' && <Minus size={12} />}
                        {m.badge}
                      </span>{' '}
                      <span>{m.foot}</span>
                    </p>
                  </article>
                ))}
              </div>

              <div className="admin-insights">
                <section className="admin-panel admin-chart">
                  <div className="admin-panel-heading">
                    <div>
                      <h2>
                        {activeData.days > 90
                          ? 'Biểu đồ biến động theo tháng'
                          : 'Biểu đồ biến động theo ngày'}
                      </h2>
                      <p>
                        Theo dõi chuỗi thời gian của{' '}
                        <strong>
                          {metricLabels[seriesMetric].toLowerCase()}
                        </strong>{' '}
                        trong {chartPeriodDescription}
                      </p>
                    </div>
                    <div
                      className="admin-pill-tabs"
                      role="tablist"
                      aria-label="Chọn chỉ số biểu đồ"
                    >
                      {(Object.keys(metricLabels) as SeriesMetric[]).map(
                        (key) => (
                          <button
                            key={key}
                            type="button"
                            role="tab"
                            aria-selected={seriesMetric === key}
                            className={seriesMetric === key ? 'is-active' : ''}
                            onClick={() => setSeriesMetric(key)}
                          >
                            {metricLabels[key]}
                          </button>
                        ),
                      )}
                    </div>
                  </div>

                  <div className="admin-chart-summary">
                    <div>
                      <span>
                        Tổng trong kỳ (
                        {activeData.days > 90
                          ? `${monthBucketCount} tháng`
                          : `${activeData.days}d`}
                        )
                      </span>
                      <strong>
                        {formatSeriesValue(seriesMetric, periodSum)}
                      </strong>
                    </div>
                    <div>
                      <span>
                        {activeData.days > 90
                          ? 'Trung bình / tháng'
                          : 'Trung bình / ngày'}
                      </span>
                      <strong>
                        {formatSeriesValue(
                          seriesMetric,
                          avgPerDay,
                          seriesMetric === 'revenue' ? 0 : 1,
                        )}
                      </strong>
                    </div>
                    <div>
                      <span>Đỉnh cao nhất</span>
                      <strong>
                        {peakPoint
                          ? `${formatSeriesValue(seriesMetric, peakPoint.value)} (${formatShortIsoDate(peakPoint.date)})`
                          : formatSeriesValue(seriesMetric, 0)}
                      </strong>
                    </div>
                  </div>

                  <div className="admin-plot">
                    <div className="admin-y-axis">
                      {axisTicks.map((tick) => (
                        <span key={tick}>
                          {formatSeriesValue(seriesMetric, tick)}
                        </span>
                      ))}
                    </div>
                    <div className="admin-bars">
                      {realSeries.map((point, i) => {
                        const val = Number(point[seriesMetric] ?? 0);
                        const pct =
                          val > 0
                            ? Math.max(8, Math.min(100, (val / axisMax) * 100))
                            : 3;
                        const labelDate = isAdmin
                          ? formatShortIsoDate(point.date)
                          : chartDate(i, period);
                        const showTick =
                          realSeries.length <= 15 ||
                          i % Math.ceil(realSeries.length / 10) === 0 ||
                          i === realSeries.length - 1;
                        const formattedVal = formatSeriesValue(
                          seriesMetric,
                          val,
                        );
                        return (
                          <div className="admin-bar-column" key={point.date}>
                            <button
                              type="button"
                              className={
                                i === realSeries.length - 1
                                  ? 'admin-bar latest'
                                  : val === 0
                                    ? 'admin-bar is-zero'
                                    : 'admin-bar'
                              }
                              style={{ height: `${pct}%` }}
                              aria-label={`Ngày ${labelDate}: ${formattedVal} ${metricLabels[seriesMetric]}`}
                              title={`${point.date}: ${formattedVal} ${metricLabels[seriesMetric]}`}
                            >
                              <span>
                                {labelDate}: {formattedVal}
                              </span>
                            </button>
                            {showTick && <small>{labelDate}</small>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div className="admin-chart-footer">
                    <span>
                      <span className="admin-positive">
                        Σ {formatSeriesValue(seriesMetric, periodSum)}
                      </span>{' '}
                      {metricLabels[seriesMetric].toLowerCase()} ghi nhận trong{' '}
                      {isCustomPeriod && customRangeLabel
                        ? `${customRangeLabel} (${activeData.days > 90 ? `${monthBucketCount} tháng` : `${activeData.days} ngày`})`
                        : activeData.days > 90
                          ? `${monthBucketCount} tháng gần nhất`
                          : `${activeData.days} ngày`}
                    </span>
                    {!isAdmin && <span>Dữ liệu mô phỏng</span>}
                  </div>
                </section>

                <section className="admin-panel admin-safety">
                  <div className="admin-safety-top">
                    <span className="admin-safety-icon">
                      <ShieldCheck size={24} />
                    </span>
                    <div>
                      <p className="admin-eyebrow">KIỂM DUYỆT &amp; AN TOÀN</p>
                      <h2>Tình trạng xử lý báo cáo</h2>
                    </div>
                  </div>

                  <div className="admin-safety-rate">
                    <div>
                      <span>Tỷ lệ hoàn tất giải quyết</span>
                      <strong>{resolutionRate}%</strong>
                    </div>
                    <div className="admin-progress-track">
                      <div
                        className="admin-progress-fill sage"
                        style={{ width: `${resolutionRate}%` }}
                      />
                    </div>
                  </div>

                  <div className="admin-safety-grid">
                    <div>
                      <small>Chờ xử lý</small>
                      <strong className="text-amber">
                        {reportSummary.open}
                      </strong>
                    </div>
                    <div>
                      <small>Đang xem xét</small>
                      <strong className="text-amber">
                        {reportSummary.reviewing}
                      </strong>
                    </div>
                    <div>
                      <small>Đã giải quyết</small>
                      <strong className="text-green">
                        {reportSummary.resolved}
                      </strong>
                    </div>
                    <div>
                      <small>Đã bác bỏ</small>
                      <strong>{reportSummary.dismissed}</strong>
                    </div>
                  </div>

                  <div className="admin-safety-targets">
                    <span>
                      Tin nhắn:{' '}
                      <strong>{reportSummary.byTarget.message}</strong>
                    </span>
                    <span>
                      Tài khoản: <strong>{reportSummary.byTarget.user}</strong>
                    </span>
                    <span>
                      Hình ảnh:{' '}
                      <strong>{reportSummary.byTarget.attachment}</strong>
                    </span>
                    <span>
                      Cuộc gọi: <strong>{reportSummary.byTarget.call}</strong>
                    </span>
                  </div>

                  <button
                    type="button"
                    className="admin-button primary"
                    onClick={() => navigate('reports')}
                  >
                    Mở hàng đợi kiểm duyệt ({pending})
                    <ArrowRight size={16} />
                  </button>
                </section>
              </div>

              <div className="admin-breakdown-grid">
                <section className="admin-panel">
                  <div className="admin-panel-heading">
                    <div>
                      <h2>
                        Cơ cấu loại tin nhắn{' '}
                        <span className="admin-total">
                          {msgTypeTotal.toLocaleString('vi-VN')}
                        </span>
                      </h2>
                      <p>
                        Phân bố tỷ trọng các định dạng nội dung gửi đi trong{' '}
                        {isCustomPeriod && customRangeLabel
                          ? `kỳ ${customRangeLabel}`
                          : `${activeData.days} ngày qua`}
                        .
                      </p>
                    </div>
                  </div>
                  <div className="admin-breakdown-body">
                    <div
                      className="admin-stacked-bar"
                      aria-label="Thanh tỷ trọng loại tin nhắn"
                    >
                      {msgTypeTotal > 0 ? (
                        msgTypeItems
                          .filter((item) => item.count > 0)
                          .map((item) => (
                            <span
                              key={item.key}
                              className={`tone-${item.tone}`}
                              style={{
                                width: `${Math.max(2, (item.count / msgTypeTotal) * 100)}%`,
                              }}
                              title={`${item.label}: ${item.count.toLocaleString('vi-VN')}`}
                            />
                          ))
                      ) : (
                        <span
                          className="tone-muted"
                          style={{ width: '100%' }}
                        />
                      )}
                    </div>
                    <ul className="admin-dist-list">
                      {msgTypeItems.map((item) => {
                        const pct =
                          msgTypeTotal > 0
                            ? ((item.count / msgTypeTotal) * 100).toFixed(1)
                            : '0.0';
                        return (
                          <li key={item.key}>
                            <div className="admin-dist-label">
                              <i className={`tone-${item.tone}`} />
                              <span>{item.label}</span>
                            </div>
                            <div className="admin-dist-bar">
                              <span
                                className={`tone-${item.tone}`}
                                style={{
                                  width:
                                    msgTypeTotal > 0
                                      ? `${(item.count / msgTypeTotal) * 100}%`
                                      : '0%',
                                }}
                              />
                            </div>
                            <div className="admin-dist-val">
                              <strong>
                                {item.count.toLocaleString('vi-VN')}
                              </strong>
                              <small>{pct}%</small>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                </section>

                <section className="admin-panel">
                  <div className="admin-panel-heading">
                    <div>
                      <h2>Hạ tầng AI, Cuộc gọi &amp; Lưu trữ</h2>
                      <p>
                        Hiệu suất trợ lý AI, lọc Spam, đàm thoại WebRTC/LiveKit,
                        phòng chat và lưu trữ tệp mã hóa.
                      </p>
                    </div>
                  </div>
                  <div className="admin-ops-grid">
                    <div className="admin-ops-card">
                      <div className="admin-ops-head">
                        <Bot size={17} />
                        <span>Trợ lý AI thông minh ({activeData.days}d)</span>
                      </div>
                      <strong>
                        {aiStats.total.toLocaleString('vi-VN')} yêu cầu
                      </strong>
                      <small>
                        Chat AI: {aiStats.chat} · Tóm tắt: {aiStats.summary} ·
                        Gợi ý trả lời: {aiStats.replySuggestions}
                      </small>
                    </div>

                    <div className="admin-ops-card">
                      <div className="admin-ops-head">
                        <PhoneCall size={17} />
                        <span>Chất lượng đàm thoại ({activeData.days}d)</span>
                      </div>
                      <strong>
                        {callStats.audio} thoại · {callStats.video} video
                      </strong>
                      <small>
                        Hoàn tất: {callStats.completed} · Nhỡ/Từ chối:{' '}
                        {callStats.missedOrRejected} · AI Note:{' '}
                        {callStats.aiSummaries}
                      </small>
                    </div>

                    <div className="admin-ops-card">
                      <div className="admin-ops-head">
                        <HardDrive size={17} />
                        <span>Lưu trữ Media mã hóa AES-256</span>
                      </div>
                      <strong>
                        {formatBytes(activeData.totals.uploadBytesTotal)}
                      </strong>
                      <small>
                        {activeData.totals.uploadFilesTotal.toLocaleString(
                          'vi-VN',
                        )}{' '}
                        tệp đính kèm ·{' '}
                        {activeData.totals.recalledMessagesPeriod ?? 0} tin thu
                        hồi
                      </small>
                    </div>

                    <div className="admin-ops-card">
                      <div className="admin-ops-head">
                        <ShieldCheck size={17} />
                        <span>Kiểm duyệt AI &amp; Phòng chat</span>
                      </div>
                      <strong>
                        {(
                          (activeData.totals.directConversationsTotal ?? 0) +
                          activeData.totals.groupsTotal
                        ).toLocaleString('vi-VN')}{' '}
                        phòng hoạt động
                      </strong>
                      <small>
                        Chat 1-1:{' '}
                        {activeData.totals.directConversationsTotal ?? 0} ·
                        Nhóm: {activeData.totals.groupsTotal} · Spam AI:{' '}
                        {activeData.totals.spamDetectedPeriod ?? 0}
                      </small>
                    </div>
                  </div>
                </section>
              </div>
            </>
          )}

          {section === 'users' && isAdmin && (
            <AdminUsers
              currentUserId={user?.id}
              exportedBy={{
                displayName: user?.displayName,
                email: user?.email,
              }}
              userStats={dashboard?.users}
              focusUserId={focusUserId}
              onFocusHandled={handleClearFocusUser}
              onAuditChanged={() => void loadDashboard(period)}
            />
          )}

          {section === 'overview' && isAdmin && (
            <section className="admin-panel">
              <div className="admin-panel-heading">
                <div>
                  <h2>
                    Tài khoản trong hệ thống{' '}
                    <span className="admin-total">
                      {dashboard?.users.total ?? recentRealUsers.length}
                    </span>
                  </h2>
                  <p>
                    Danh sách thành viên tiêu biểu và lối tắt truy cập hồ sơ chi
                    tiết.
                  </p>
                </div>
                <div className="admin-heading-actions">
                  <button
                    type="button"
                    className="admin-button"
                    disabled={dashboardLoading}
                    onClick={() => void exportOverviewUsers()}
                  >
                    <ArrowDownToLine size={15} />
                    Xuất DS người dùng CSV
                  </button>
                  <button
                    type="button"
                    className="admin-text-button"
                    onClick={() => navigate('users')}
                  >
                    Quản lý tất cả
                    <ArrowRight size={16} />
                  </button>
                </div>
              </div>
              <div className="admin-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">NGƯỜI DÙNG</th>
                      <th scope="col">VAI TRÒ</th>
                      <th scope="col">TRẠNG THÁI</th>
                      <th scope="col">HOẠT ĐỘNG CUỐI</th>
                      <th scope="col">THAO TÁC</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentRealUsers.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <div className="admin-person">
                            <span
                              className={`admin-avatar ${avatarTone(u.id)}`}
                            >
                              {u.displayName.slice(0, 1).toUpperCase()}
                            </span>
                            <div>
                              <strong>
                                {u.displayName}
                                {user?.id === u.id && (
                                  <span className="admin-self-tag">Bạn</span>
                                )}
                              </strong>
                              <small>{u.email}</small>
                            </div>
                          </div>
                        </td>
                        <td>
                          <span
                            className={`admin-role-pill ${u.role === 'admin' ? 'is-admin' : ''}`}
                          >
                            {u.role === 'admin'
                              ? 'Quản trị viên'
                              : 'Thành viên'}
                          </span>
                        </td>
                        <td>
                          <span className={`admin-status ${u.status}`}>
                            <i />
                            {u.status === 'active'
                              ? 'Hoạt động'
                              : u.status === 'blocked'
                                ? 'Đã khóa'
                                : 'Đã xóa mềm'}
                          </span>
                        </td>
                        <td>
                          <div>{formatDateTime(u.lastActiveAt)}</div>
                          <small>Tạo: {formatDateTime(u.createdAt)}</small>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="admin-mini-btn"
                            onClick={() => navigate('users', u.id)}
                          >
                            Hồ sơ &amp; Quản lý
                            <ChevronRight size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {!isAdmin && (section === 'overview' || section === 'users') && (
            <section className="admin-panel">
              <div className="admin-panel-heading">
                <div>
                  <h2>
                    {section === 'overview'
                      ? 'Thành viên gần đây'
                      : 'Danh sách người dùng'}{' '}
                    <span className="admin-total">{users.length}</span>
                  </h2>
                  <p>Những kết nối làm nên cộng đồng PingPong.</p>
                </div>
                {section === 'overview' && (
                  <button
                    className="admin-text-button"
                    onClick={() => navigate('users')}
                  >
                    Xem tất cả
                    <ArrowRight size={16} />
                  </button>
                )}
              </div>
              <div className="admin-filters">
                <label className="admin-search">
                  <Search size={18} />
                  <span className="admin-sr">Tìm người dùng</span>
                  <input
                    placeholder="Tìm tên, email hoặc mã người dùng…"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setPage(1);
                    }}
                  />
                </label>
                <select
                  aria-label="Lọc trạng thái người dùng"
                  value={filter}
                  onChange={(e) => {
                    setFilter(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="all">Tất cả trạng thái</option>
                  <option value="active">Đang hoạt động</option>
                  <option value="blocked">Đã khóa</option>
                </select>
              </div>
              <div className="admin-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">NGƯỜI DÙNG</th>
                      <th scope="col">VAI TRÒ</th>
                      <th scope="col">TRẠNG THÁI</th>
                      <th scope="col">NGÀY THAM GIA</th>
                      <th scope="col">
                        <span className="admin-sr">Thao tác</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleUsers.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <div className="admin-person">
                            <span className={`admin-avatar ${u.color}`}>
                              {u.name
                                .split(' ')
                                .slice(-2)
                                .map((s) => s[0])
                                .join('')}
                            </span>
                            <div>
                              <strong>{u.name}</strong>
                              <small>{u.email}</small>
                            </div>
                          </div>
                        </td>
                        <td>{u.role}</td>
                        <td>
                          <span className={`admin-status ${u.status}`}>
                            <i />
                            {u.status === 'active' ? 'Hoạt động' : 'Đã khóa'}
                          </span>
                        </td>
                        <td>{u.joined}</td>
                        <td>
                          <button
                            className="admin-text-button"
                            aria-label={`Quản lý ${u.name}`}
                            onClick={() => setSelected(u)}
                          >
                            Chi tiết
                            <ChevronRight size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!filtered.length && (
                  <div className="admin-empty">
                    <Search size={25} />
                    <h3>Không tìm thấy người dùng</h3>
                    <p>Hãy thử tên khác hoặc thay đổi bộ lọc.</p>
                  </div>
                )}
              </div>
              <div className="admin-table-footer">
                <span>
                  Hiển thị{' '}
                  {filtered.length
                    ? (Math.min(page, pageCount) - 1) * pageSize + 1
                    : 0}
                  –
                  {Math.min(
                    Math.min(page, pageCount) * pageSize,
                    filtered.length,
                  )}{' '}
                  trong {filtered.length} người dùng mẫu
                </span>
                <div>
                  <button
                    aria-label="Trang trước"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <span>
                    {Math.min(page, pageCount)} / {pageCount}
                  </span>
                  <button
                    aria-label="Trang sau"
                    disabled={page >= pageCount}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>
            </section>
          )}

          {section === 'reports' && (
            <ReportQueue
              user={user}
              refreshSeq={reportsRefreshSeq}
              onCount={setPending}
              onInspectUser={(targetUserId) => navigate('users', targetUserId)}
              onAuditChanged={() => void loadDashboard(period, true)}
            />
          )}

          {section === 'cloud' &&
            (isAdmin ? (
              <AdminCloud refreshSeq={businessRefreshSeq} />
            ) : (
              <p>Đăng nhập bằng tài khoản quản trị viên để quản lý Cloud.</p>
            ))}
          {section === 'business' &&
            (isAdmin && user ? (
              <AdminBusiness
                adminName={user.displayName}
                refreshSeq={businessRefreshSeq}
                onNotify={setNotice}
                onExpired={onBack}
              />
            ) : (
              <section className="admin-panel">
                <div className="admin-panel-heading">
                  <div>
                    <h2>Doanh thu &amp; Hóa đơn Business</h2>
                    <p>
                      Vui lòng đăng nhập bằng tài khoản quản trị viên để xem
                      thống kê và xuất hóa đơn Business.
                    </p>
                  </div>
                </div>
              </section>
            ))}

          {section === 'activity' &&
            (isAdmin ? (
              <AdminAuditCompliance
                exportedBy={{
                  displayName: user?.displayName,
                  email: user?.email,
                }}
                onRetentionApplied={() => void loadDashboard(period)}
              />
            ) : (
              <section className="admin-panel">
                <div className="admin-panel-heading">
                  <div>
                    <h2>Lịch sử trong phiên</h2>
                    <p>Các thao tác thử nghiệm sẽ xuất hiện tại đây.</p>
                  </div>
                  <ClipboardList size={21} />
                </div>
                {!logs.length ? (
                  <div className="admin-empty">
                    <ClipboardList size={32} />
                    <h3>Chưa có hoạt động</h3>
                    <p>Thử quản lý người dùng hoặc xem xét một báo cáo.</p>
                    <button
                      className="admin-button"
                      onClick={() => navigate('users')}
                    >
                      Đến quản lý người dùng
                      <ArrowRight size={16} />
                    </button>
                  </div>
                ) : (
                  <ol className="admin-log">
                    {logs.map((log, i) => (
                      <li key={i}>
                        <span>
                          <Check size={16} />
                        </span>
                        <div>
                          <strong>{log.text}</strong>
                          <small>Thao tác trên dữ liệu mẫu</small>
                        </div>
                        <time>{log.time}</time>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            ))}

          <footer className="admin-footer">
            <span>PingPong Admin · Quản trị hệ thống</span>
            <span>{current.label}</span>
          </footer>
        </main>
      </div>
      <div className="admin-toast" role="status">
        {notice && (
          <span>
            <Check size={18} />
            {notice}
          </span>
        )}
      </div>
      <dialog
        ref={dialog}
        className="admin-dialog"
        onCancel={() => setSelected(null)}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <>
            <div className="admin-panel-heading">
              <h2>Chi tiết người dùng</h2>
              <button
                className="admin-close"
                aria-label="Đóng chi tiết"
                onClick={() => setSelected(null)}
              >
                <X size={20} />
              </button>
            </div>
            <div className="admin-dialog-body">
              <div className="admin-person">
                <span className={`admin-avatar ${selected.color}`}>
                  {selected.name.slice(0, 1)}
                </span>
                <div>
                  <strong>{selected.name}</strong>
                  <small>{selected.email}</small>
                </div>
              </div>
              <dl>
                <dt>Mã tài khoản</dt>
                <dd>{selected.id}</dd>
                <dt>Vai trò</dt>
                <dd>{selected.role}</dd>
                <dt>Tham gia</dt>
                <dd>{selected.joined}</dd>
                <dt>Trạng thái</dt>
                <dd>
                  {selected.status === 'active' ? 'Hoạt động' : 'Đã khóa'}
                </dd>
              </dl>
              <p>Thao tác dưới đây chỉ thay đổi dữ liệu mẫu trong phiên này.</p>
              <button
                className={`admin-button ${selected.status === 'active' ? 'danger' : 'primary'}`}
                onClick={() => {
                  setUsers((old) =>
                    old.map((u) =>
                      u.id === selected.id
                        ? {
                            ...u,
                            status:
                              u.status === 'active' ? 'blocked' : 'active',
                          }
                        : u,
                    ),
                  );
                  record(
                    `${selected.status === 'active' ? 'Đã khóa' : 'Đã mở khóa'} tài khoản ${selected.name}`,
                  );
                  setSelected(null);
                }}
              >
                {selected.status === 'active'
                  ? 'Xác nhận khóa tài khoản mẫu'
                  : 'Mở khóa tài khoản mẫu'}
              </button>
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}
