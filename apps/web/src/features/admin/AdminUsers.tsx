import { useTransientNotice } from '../../hooks/useTransientNotice';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Ban,
  Check,
  Eye,
  FileArchive,
  FolderOpen,
  Printer,
  RotateCcw,
  Search,
  Shield,
  ShieldOff,
  Trash2,
  UserCheck,
  Users as UsersIcon,
  X,
} from 'lucide-react';
import * as api from '../../lib/api';
import {
  exportUserLogFile,
  exportUsersListCsv,
  formatBytes,
  formatDateTime,
  printUsersListReport,
  type AdminDashboardData,
  type AdminUserAccount,
  type UserOverviewData,
} from './admin-export';
import {
  AdminPeriodBar,
  resolveCalendarPeriodRange,
  type AdminCalendarPeriod,
} from './AdminPeriodBar';

const statusLabels: Record<AdminUserAccount['status'], string> = {
  active: 'Hoạt động',
  blocked: 'Bị chặn',
  deleted: 'Đã xóa mềm',
};

const avatarTones = ['peach', 'sage', 'lilac', 'sand'] as const;
function avatarTone(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return avatarTones[Math.abs(hash) % avatarTones.length];
}

interface AdminUsersSummary {
  total: number;
  active: number;
  blocked: number;
  deleted: number;
  admins: number;
}

export function AdminUsers({
  currentUserId,
  exportedBy,
  userStats,
  focusUserId,
  onFocusHandled,
  onAuditChanged,
}: {
  currentUserId?: string;
  exportedBy?: { displayName?: string; email?: string };
  userStats?: AdminDashboardData['users'];
  focusUserId?: string | null;
  onFocusHandled?: () => void;
  onAuditChanged?: () => void;
}) {
  const [items, setItems] = useState<AdminUserAccount[]>([]);
  const [periodSummary, setPeriodSummary] = useState<AdminUsersSummary | null>(
    null,
  );
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [periodPreset, setPeriodPreset] = useState<AdminCalendarPeriod>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useTransientNotice();
  const [busy, setBusy] = useState(false);

  const [pendingAction, setPendingAction] = useState<{
    account: AdminUserAccount;
    kind: 'status' | 'role';
    value: string;
  } | null>(null);

  const [overview, setOverview] = useState<UserOverviewData | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);

  const load = useCallback(
    async (
      next?: string,
      q = query,
      st = statusFilter,
      rl = roleFilter,
      nextPeriod = periodPreset,
      nextFrom = customFrom,
      nextTo = customTo,
    ) => {
      if (nextPeriod === 'custom' && nextFrom && nextTo && nextFrom > nextTo) {
        setError('Ngày bắt đầu không được lớn hơn ngày kết thúc.');
        return;
      }
      setBusy(true);
      setError('');
      try {
        const params = new URLSearchParams({ limit: '25' });
        if (q.trim()) params.set('query', q.trim());
        if (st) params.set('status', st);
        if (rl) params.set('role', rl);
        const range = resolveCalendarPeriodRange(nextPeriod, nextFrom, nextTo);
        if (range.from) params.set('from', range.from);
        if (range.to) params.set('to', range.to);
        if (next) params.set('cursor', next);
        const result = await api.authenticated<{
          items: AdminUserAccount[];
          nextCursor: string | null;
          summary?: AdminUsersSummary;
        }>(`/admin/users?${params.toString()}`);
        setItems((old) =>
          next
            ? [
                ...old,
                ...result.items.filter(
                  (item) => !old.some((existing) => existing.id === item.id),
                ),
              ]
            : result.items,
        );
        if (!next || result.summary) {
          setPeriodSummary(result.summary ?? null);
        }
        setCursor(result.nextCursor);
      } catch (e) {
        setError(api.errorMessage(e));
      } finally {
        setBusy(false);
      }
    },
    [query, statusFilter, roleFilter, periodPreset, customFrom, customTo],
  );

  useEffect(() => {
    void load(undefined, '', '', '');
  }, []);

  useEffect(() => {
    if (!focusUserId) return;
    void openOverview(focusUserId);
    onFocusHandled?.();
  }, [focusUserId, onFocusHandled]);

  useEffect(() => {
    if (overview || overviewLoading) {
      if (!dialog.current?.open) dialog.current?.showModal();
    } else if (dialog.current?.open) {
      dialog.current.close();
    }
  }, [overview, overviewLoading]);

  async function executeAction() {
    if (!pendingAction) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { account, kind, value } = pendingAction;
      if (kind === 'status') {
        await api.authenticated(
          `/admin/users/${account.id}/status`,
          { status: value },
          'PATCH',
        );
        setNotice(
          value === 'blocked'
            ? `Đã khóa tài khoản ${account.displayName} và thu hồi phiên đăng nhập.`
            : value === 'deleted'
              ? `Đã xóa mềm tài khoản ${account.displayName}.`
              : `Đã kích hoạt lại tài khoản ${account.displayName}.`,
        );
      } else {
        await api.authenticated(
          `/admin/users/${account.id}/role`,
          { role: value },
          'PATCH',
        );
        setNotice(
          value === 'admin'
            ? `Đã gán quyền Quản trị viên cho ${account.displayName}.`
            : `Đã gỡ quyền Quản trị viên khỏi ${account.displayName}.`,
        );
      }
      setPendingAction(null);
      await load();
      onAuditChanged?.();
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function openOverview(userId: string) {
    setOverviewLoading(true);
    setOverviewError('');
    setOverview(null);
    try {
      const data = await api.authenticated<UserOverviewData>(
        `/admin/users/${userId}/overview`,
      );
      setOverview(data);
    } catch (e) {
      setOverviewError(api.errorMessage(e));
    } finally {
      setOverviewLoading(false);
    }
  }

  async function removeAttachment(attachmentId: string) {
    if (!overview) return;
    setBusy(true);
    setOverviewError('');
    try {
      await api.authenticated(
        `/admin/content/attachment/${attachmentId}`,
        undefined,
        'DELETE',
      );
      setNotice('Đã xóa tệp vi phạm và ghi nhật ký kiểm toán.');
      await openOverview(overview.user.id);
      onAuditChanged?.();
    } catch (e) {
      setOverviewError(api.errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleExport(userId: string, format: 'json' | 'csv') {
    setBusy(true);
    setError('');
    try {
      await exportUserLogFile(userId, format);
      setNotice(`Đã xuất log ${format.toUpperCase()} cho tài khoản ${userId}.`);
      onAuditChanged?.();
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function fetchFilteredUsersForExport(): Promise<AdminUserAccount[]> {
    const range = resolveCalendarPeriodRange(
      periodPreset,
      customFrom,
      customTo,
    );
    const all: AdminUserAccount[] = [];
    let nextCursor: string | null = null;
    const MAX_EXPORT_PAGES = 20;
    for (let pageIndex = 0; pageIndex < MAX_EXPORT_PAGES; pageIndex++) {
      const params = new URLSearchParams({ limit: '50' });
      if (query.trim()) params.set('query', query.trim());
      if (statusFilter) params.set('status', statusFilter);
      if (roleFilter) params.set('role', roleFilter);
      if (range.from) params.set('from', range.from);
      if (range.to) params.set('to', range.to);
      if (nextCursor) params.set('cursor', nextCursor);
      const page = await api.authenticated<{
        items: AdminUserAccount[];
        nextCursor: string | null;
      }>(`/admin/users?${params.toString()}`);
      all.push(...page.items);
      nextCursor = page.nextCursor;
      if (!nextCursor || page.items.length === 0) break;
    }
    return all;
  }

  async function handleExportFilteredCsv() {
    setBusy(true);
    setError('');
    try {
      const all = await fetchFilteredUsersForExport();
      exportUsersListCsv(all);
      setNotice(`Đã xuất danh sách ${all.length} tài khoản ra tệp CSV.`);
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function handlePrintFilteredPdf() {
    setBusy(true);
    setError('');
    try {
      const all = await fetchFilteredUsersForExport();
      const scopeParts: string[] = [];
      if (hasPeriodFilter) {
        scopeParts.push(`Kỳ: ${activePeriod.label}`);
      }
      if (query.trim()) scopeParts.push(`Từ khóa: "${query.trim()}"`);
      if (statusFilter) {
        scopeParts.push(
          `Trạng thái: ${statusLabels[statusFilter as AdminUserAccount['status']] ?? statusFilter}`,
        );
      }
      if (roleFilter) {
        scopeParts.push(
          `Vai trò: ${roleFilter === 'admin' ? 'Quản trị viên' : 'Thành viên'}`,
        );
      }
      const opened = printUsersListReport(all, {
        exportedBy,
        scopeDescription: scopeParts.length
          ? scopeParts.join(' · ')
          : 'Tất cả người dùng',
      });
      if (!opened) {
        setError(
          'Trình duyệt đang chặn cửa sổ bật lên (popup). Hãy cho phép popup để mở trang In / Lưu PDF.',
        );
        return;
      }
      setNotice(
        `Đã mở bản xem trước PDF A4 cho ${all.length} tài khoản người dùng.`,
      );
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const activePeriod = resolveCalendarPeriodRange(
    periodPreset,
    customFrom,
    customTo,
  );
  const hasPeriodFilter = Boolean(activePeriod.from || activePeriod.to);
  const hasFilters = Boolean(
    query.trim() || statusFilter || roleFilter || hasPeriodFilter,
  );
  const totalUsers = hasPeriodFilter
    ? (periodSummary?.total ?? items.length)
    : (userStats?.total ?? periodSummary?.total ?? items.length);
  const activeUsers = hasPeriodFilter
    ? (periodSummary?.active ??
      items.filter((u) => u.status === 'active').length)
    : (userStats?.active ??
      periodSummary?.active ??
      items.filter((u) => u.status === 'active').length);
  const blockedUsers = hasPeriodFilter
    ? (periodSummary?.blocked ??
      items.filter((u) => u.status === 'blocked').length)
    : (userStats?.blocked ??
      periodSummary?.blocked ??
      items.filter((u) => u.status === 'blocked').length);
  const deletedUsers = hasPeriodFilter
    ? (periodSummary?.deleted ??
      items.filter((u) => u.status === 'deleted').length)
    : (userStats?.deleted ??
      periodSummary?.deleted ??
      items.filter((u) => u.status === 'deleted').length);
  const adminUsers = hasPeriodFilter
    ? (periodSummary?.admins ?? items.filter((u) => u.role === 'admin').length)
    : (userStats?.admins ??
      periodSummary?.admins ??
      items.filter((u) => u.role === 'admin').length);
  const restrictedUsers = blockedUsers + deletedUsers;
  const activeRate =
    totalUsers > 0 ? Math.round((activeUsers / totalUsers) * 100) : 0;

  return (
    <>
      <AdminPeriodBar
        ariaLabel="Lọc kỳ thống kê người dùng"
        preset={periodPreset}
        customFrom={customFrom}
        customTo={customTo}
        onChange={(nextPreset, nextFrom, nextTo) => {
          setPeriodPreset(nextPreset);
          setCustomFrom(nextFrom);
          setCustomTo(nextTo);
          void load(
            undefined,
            query,
            statusFilter,
            roleFilter,
            nextPreset,
            nextFrom,
            nextTo,
          );
        }}
      />
      <div className="admin-metrics" aria-label="Thống kê người dùng">
        <article className="admin-metric">
          <div>
            <span>
              {hasPeriodFilter
                ? `Đăng ký · ${activePeriod.label}`
                : 'Tổng tài khoản'}
            </span>
            <span className="admin-metric-icon peach">
              <UsersIcon size={19} aria-hidden="true" />
            </span>
          </div>
          <strong>{totalUsers.toLocaleString('vi-VN')}</strong>
          <p>
            <span className="admin-positive">
              {hasPeriodFilter
                ? activePeriod.label
                : userStats?.newPeriod != null
                  ? `+${userStats.newPeriod} mới trong kỳ`
                  : 'Toàn hệ thống'}
            </span>{' '}
            <span>{adminUsers} quản trị viên</span>
          </p>
        </article>
        <article className="admin-metric">
          <div>
            <span>Đang hoạt động</span>
            <span className="admin-metric-icon sage">
              <UserCheck size={19} aria-hidden="true" />
            </span>
          </div>
          <strong>{activeUsers.toLocaleString('vi-VN')}</strong>
          <p>
            <span className="admin-positive">{activeRate}% tài khoản</span>{' '}
            <span>
              {userStats?.active24h ?? 0} online 24h ·{' '}
              {userStats?.active7d ?? 0} tuần qua
            </span>
          </p>
        </article>
        <article className="admin-metric">
          <div>
            <span>Bị khóa / Xóa mềm</span>
            <span className="admin-metric-icon sand">
              <Ban size={19} aria-hidden="true" />
            </span>
          </div>
          <strong>{restrictedUsers.toLocaleString('vi-VN')}</strong>
          <p>
            <span
              className={
                restrictedUsers > 0 ? 'admin-warning' : 'admin-positive'
              }
            >
              {blockedUsers} bị khóa
            </span>{' '}
            <span>· {deletedUsers} đã xóa mềm</span>
          </p>
        </article>
        <article className="admin-metric">
          <div>
            <span>Kết quả đang lọc</span>
            <span className="admin-metric-icon lilac">
              <Shield size={19} aria-hidden="true" />
            </span>
          </div>
          <strong>{items.length.toLocaleString('vi-VN')}</strong>
          <p>
            <span className="admin-neutral">
              {statusFilter
                ? statusLabels[statusFilter as AdminUserAccount['status']]
                : 'Tất cả trạng thái'}
            </span>{' '}
            <span>
              ·{' '}
              {roleFilter === 'admin'
                ? 'Chỉ Admin'
                : roleFilter === 'user'
                  ? 'Chỉ Người dùng'
                  : 'Mọi vai trò'}
            </span>
          </p>
        </article>
      </div>
      <section className="admin-panel" aria-label="Quản lý người dùng">
        <div className="admin-panel-heading">
          <div>
            <h2>
              Danh sách người dùng{' '}
              <span className="admin-total">{items.length}</span>
            </h2>
            <p>
              Tìm theo email, tên hiển thị hoặc ID; quản lý khóa/xóa mềm, phân
              quyền admin và kiểm tra metadata tài khoản.
            </p>
          </div>
          <div className="admin-heading-actions">
            <button
              type="button"
              className="admin-button"
              disabled={busy}
              onClick={() => void load()}
            >
              Làm mới
            </button>
            <button
              type="button"
              className="admin-button"
              disabled={busy}
              onClick={() => void handleExportFilteredCsv()}
            >
              <ArrowDownToLine size={15} />
              Xuất danh sách CSV
            </button>
            <button
              type="button"
              className="admin-button primary"
              disabled={busy}
              onClick={() => void handlePrintFilteredPdf()}
            >
              <Printer size={15} />
              Xuất PDF / In
            </button>
          </div>
        </div>

        <form
          className="admin-filters"
          onSubmit={(e) => {
            e.preventDefault();
            void load(undefined, query, statusFilter, roleFilter);
          }}
        >
          <label className="admin-search">
            <Search size={17} />
            <span className="admin-sr">
              Tìm người dùng theo tên, email hoặc ID
            </span>
            <input
              value={query}
              maxLength={100}
              placeholder="Tìm theo tên, email hoặc UUID…"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <select
            aria-label="Lọc theo trạng thái"
            value={statusFilter}
            onChange={(e) => {
              const nextStatus = e.target.value;
              setStatusFilter(nextStatus);
              void load(undefined, query, nextStatus, roleFilter);
            }}
          >
            <option value="">Tất cả trạng thái</option>
            <option value="active">Hoạt động</option>
            <option value="blocked">Bị chặn</option>
            <option value="deleted">Đã xóa mềm</option>
          </select>
          <select
            aria-label="Lọc theo vai trò"
            value={roleFilter}
            onChange={(e) => {
              const nextRole = e.target.value;
              setRoleFilter(nextRole);
              void load(undefined, query, statusFilter, nextRole);
            }}
          >
            <option value="">Tất cả vai trò</option>
            <option value="user">Thành viên</option>
            <option value="admin">Quản trị viên</option>
          </select>
          <button
            type="submit"
            className="admin-button primary"
            disabled={busy}
          >
            Tìm kiếm
          </button>
          {hasFilters && (
            <button
              type="button"
              className="admin-button"
              disabled={busy}
              onClick={() => {
                setQuery('');
                setStatusFilter('');
                setRoleFilter('');
                setPeriodPreset('all');
                setCustomFrom('');
                setCustomTo('');
                void load(undefined, '', '', '', 'all', '', '');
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
        {notice && (
          <div className="admin-inline-alert success" role="status">
            <Check size={15} />
            {notice}
          </div>
        )}

        {pendingAction && (
          <div className="admin-confirm-bar" role="alertdialog">
            <p>
              {pendingAction.kind === 'role'
                ? pendingAction.value === 'admin'
                  ? `Gán quyền Quản trị viên (Admin) cho `
                  : `Gỡ quyền Quản trị viên khỏi `
                : pendingAction.value === 'blocked'
                  ? `Khóa tài khoản và đăng xuất mọi phiên của `
                  : pendingAction.value === 'deleted'
                    ? `Xóa mềm (deleted) tài khoản `
                    : `Khôi phục / mở khóa tài khoản `}
              <strong>{pendingAction.account.displayName}</strong> (
              {pendingAction.account.email})?
            </p>
            <div className="admin-confirm-actions">
              <button
                type="button"
                className="admin-button danger"
                disabled={busy}
                onClick={() => void executeAction()}
              >
                Xác nhận
              </button>
              <button
                type="button"
                className="admin-button"
                disabled={busy}
                onClick={() => setPendingAction(null)}
              >
                Hủy
              </button>
            </div>
          </div>
        )}

        <div className="admin-table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">NGƯỜI DÙNG & ID</th>
                <th scope="col">VAI TRÒ</th>
                <th scope="col">TRẠNG THÁI</th>
                <th scope="col">HOẠT ĐỘNG CUỐI</th>
                <th scope="col">THAO TÁC QUẢN TRỊ</th>
              </tr>
            </thead>
            <tbody>
              {items.map((u) => {
                const isSelf = currentUserId === u.id;
                return (
                  <tr key={u.id}>
                    <td>
                      <div className="admin-person">
                        <span className={`admin-avatar ${avatarTone(u.id)}`}>
                          {u.displayName.slice(0, 1).toUpperCase()}
                        </span>
                        <div>
                          <strong>
                            {u.displayName}
                            {isSelf && (
                              <span className="admin-self-tag">Bạn</span>
                            )}
                          </strong>
                          <small>{u.email}</small>
                          <code className="admin-uuid">{u.id}</code>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span
                        className={`admin-role-pill ${u.role === 'admin' ? 'is-admin' : ''}`}
                      >
                        {u.role === 'admin' ? 'Admin' : 'Thành viên'}
                      </span>
                    </td>
                    <td>
                      <span className={`admin-status ${u.status}`}>
                        <i />
                        {statusLabels[u.status] ?? u.status}
                      </span>
                    </td>
                    <td>
                      <div>{formatDateTime(u.lastActiveAt)}</div>
                      <small>Tạo: {formatDateTime(u.createdAt)}</small>
                    </td>
                    <td>
                      <div className="admin-row-actions">
                        <button
                          type="button"
                          className="admin-mini-btn"
                          disabled={busy}
                          title="Xem bạn bè, hội thoại & dung lượng upload"
                          onClick={() => void openOverview(u.id)}
                        >
                          <Eye size={14} />
                          Chi tiết
                        </button>
                        <button
                          type="button"
                          className="admin-mini-btn"
                          disabled={busy}
                          title="Xuất JSON log phục vụ khiếu nại"
                          onClick={() => void handleExport(u.id, 'json')}
                        >
                          <ArrowDownToLine size={14} />
                          JSON
                        </button>
                        {u.status !== 'deleted' ? (
                          <>
                            <button
                              type="button"
                              className={`admin-mini-btn ${u.status === 'blocked' ? 'is-positive' : 'is-warn'}`}
                              disabled={busy || isSelf || u.role === 'admin'}
                              onClick={() =>
                                setPendingAction({
                                  account: u,
                                  kind: 'status',
                                  value:
                                    u.status === 'blocked'
                                      ? 'active'
                                      : 'blocked',
                                })
                              }
                            >
                              {u.status === 'blocked' ? (
                                <>
                                  <UserCheck size={14} />
                                  Mở khóa
                                </>
                              ) : (
                                <>
                                  <Ban size={14} />
                                  Khóa
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              className="admin-mini-btn is-danger"
                              disabled={busy || isSelf || u.role === 'admin'}
                              onClick={() =>
                                setPendingAction({
                                  account: u,
                                  kind: 'status',
                                  value: 'deleted',
                                })
                              }
                            >
                              <Trash2 size={14} />
                              Xóa mềm
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="admin-mini-btn is-positive"
                            disabled={busy || isSelf}
                            onClick={() =>
                              setPendingAction({
                                account: u,
                                kind: 'status',
                                value: 'active',
                              })
                            }
                          >
                            <RotateCcw size={14} />
                            Khôi phục
                          </button>
                        )}
                        <button
                          type="button"
                          className="admin-mini-btn"
                          disabled={
                            busy ||
                            isSelf ||
                            (u.role === 'user' && u.status !== 'active')
                          }
                          onClick={() =>
                            setPendingAction({
                              account: u,
                              kind: 'role',
                              value: u.role === 'admin' ? 'user' : 'admin',
                            })
                          }
                        >
                          {u.role === 'admin' ? (
                            <>
                              <ShieldOff size={14} />
                              Gỡ Admin
                            </>
                          ) : (
                            <>
                              <Shield size={14} />
                              Gán Admin
                            </>
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {!busy && !items.length && (
            <div className="admin-empty">
              <Search size={24} />
              <h3>Không có người dùng phù hợp</h3>
              <p>
                Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc trạng thái/vai trò.
              </p>
            </div>
          )}
        </div>

        <div className="admin-table-footer">
          <span>Đang hiển thị {items.length} tài khoản</span>
          {cursor && (
            <button
              type="button"
              className="admin-button"
              style={{ width: 'auto', paddingInline: 14 }}
              disabled={busy}
              onClick={() => void load(cursor)}
            >
              Xem thêm
            </button>
          )}
        </div>

        <dialog
          ref={dialog}
          className="admin-dialog admin-dialog-wide"
          onCancel={() => {
            setOverview(null);
            setOverviewLoading(false);
          }}
          onClose={() => {
            setOverview(null);
            setOverviewLoading(false);
          }}
        >
          <div className="admin-panel-heading">
            <h2>Hồ sơ & Metadata tài khoản</h2>
            <button
              type="button"
              className="admin-close"
              aria-label="Đóng"
              onClick={() => {
                setOverview(null);
                setOverviewLoading(false);
              }}
            >
              <X size={19} />
            </button>
          </div>

          <div className="admin-dialog-body">
            {overviewLoading && (
              <p role="status">Đang tải thông tin tổng hợp…</p>
            )}
            {overviewError && <p role="alert">{overviewError}</p>}
            {overview && (
              <>
                <div className="admin-overview-hero">
                  <div className="admin-person">
                    <span
                      className={`admin-avatar ${avatarTone(overview.user.id)}`}
                    >
                      {overview.user.displayName.slice(0, 1).toUpperCase()}
                    </span>
                    <div>
                      <strong>{overview.user.displayName}</strong>
                      <small>{overview.user.email}</small>
                      <code className="admin-uuid">{overview.user.id}</code>
                    </div>
                  </div>
                  <div className="admin-overview-badges">
                    <span
                      className={`admin-role-pill ${overview.user.role === 'admin' ? 'is-admin' : ''}`}
                    >
                      {overview.user.role === 'admin' ? 'Admin' : 'Thành viên'}
                    </span>
                    <span className={`admin-status ${overview.user.status}`}>
                      <i />
                      {statusLabels[overview.user.status] ??
                        overview.user.status}
                    </span>
                  </div>
                </div>

                <div className="admin-overview-stats">
                  <div>
                    <UsersIcon size={15} />
                    <span>{overview.friends.length} bạn bè</span>
                  </div>
                  <div>
                    <FolderOpen size={15} />
                    <span>
                      {overview.conversations.length} hội thoại tham gia
                    </span>
                  </div>
                  <div>
                    <FileArchive size={15} />
                    <span>
                      {overview.uploads.fileCount} tệp ·{' '}
                      {formatBytes(overview.uploads.totalBytes)}
                    </span>
                  </div>
                </div>

                <div className="admin-overview-section">
                  <h3>Bạn bè đã kết nối ({overview.friends.length})</h3>
                  {!overview.friends.length ? (
                    <p className="admin-muted-note">Chưa có bạn bè.</p>
                  ) : (
                    <ul className="admin-meta-list">
                      {overview.friends.map((f) => (
                        <li key={f.id}>
                          <div>
                            <strong>{f.displayName}</strong>
                            <small>{f.email}</small>
                          </div>
                          <span>{formatDateTime(f.since)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="admin-overview-section">
                  <h3>
                    Hội thoại tham gia — chỉ metadata (
                    {overview.conversations.length})
                  </h3>
                  {!overview.conversations.length ? (
                    <p className="admin-muted-note">
                      Chưa tham gia hội thoại nào.
                    </p>
                  ) : (
                    <ul className="admin-meta-list">
                      {overview.conversations.map((c) => (
                        <li key={c.id}>
                          <div>
                            <strong>
                              {c.type === 'group'
                                ? c.title || 'Nhóm trò chuyện'
                                : 'Trò chuyện trực tiếp (Direct)'}
                            </strong>
                            <small>
                              {c.memberCount} thành viên · vai trò{' '}
                              {c.memberRole} · {c.lastMessageSequence} tin
                            </small>
                          </div>
                          <code className="admin-uuid">
                            {c.id.slice(0, 8)}…
                          </code>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="admin-overview-section">
                  <h3>
                    Dung lượng upload gần đây ({overview.uploads.fileCount} tệp
                    · {formatBytes(overview.uploads.totalBytes)})
                  </h3>
                  {!overview.uploads.recent.length ? (
                    <p className="admin-muted-note">Chưa có tệp tải lên.</p>
                  ) : (
                    <ul className="admin-meta-list">
                      {overview.uploads.recent.map((file) => (
                        <li key={file.id}>
                          <div>
                            <strong>{file.fileName}</strong>
                            <small>
                              {file.mimeType} · {formatBytes(file.size)} ·{' '}
                              {formatDateTime(file.createdAt)}
                            </small>
                          </div>
                          <button
                            type="button"
                            className="admin-mini-btn is-danger"
                            disabled={busy}
                            onClick={() => void removeAttachment(file.id)}
                          >
                            <Trash2 size={13} />
                            Xóa
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="admin-dialog-actions">
                  <button
                    type="button"
                    className="admin-button primary"
                    disabled={busy}
                    onClick={() => void handleExport(overview.user.id, 'json')}
                  >
                    <ArrowDownToLine size={15} />
                    Export JSON
                  </button>
                  <button
                    type="button"
                    className="admin-button"
                    disabled={busy}
                    onClick={() => void handleExport(overview.user.id, 'csv')}
                  >
                    <ArrowDownToLine size={15} />
                    Export CSV
                  </button>
                </div>
              </>
            )}
          </div>
        </dialog>
      </section>
    </>
  );
}
