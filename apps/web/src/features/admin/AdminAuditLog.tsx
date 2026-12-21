import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ChevronDown,
  ClipboardList,
  Lock,
  Printer,
  RotateCw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import * as api from '../../lib/api';
import {
  exportAuditLogsCsv,
  formatDateTime,
  printAuditLogsReport,
  type AdminAuditLogItem,
} from './admin-export';
import {
  AdminPeriodBar,
  resolveCalendarPeriodRange,
  type AdminCalendarPeriod,
} from './AdminPeriodBar';

const actionLabels: Record<string, string> = {
  'cloud.plan_updated': 'Chỉnh gói Cloud',
  'cloud.grant': 'Cấp gói Cloud',
  'cloud.extend': 'Gia hạn Cloud',
  'cloud.revoke': 'Thu hồi gói Cloud',
  'user.blocked': 'Khóa tài khoản',
  'user.active': 'Kích hoạt tài khoản',
  'user.deleted': 'Xóa tài khoản',
  'user.role_updated': 'Đổi quyền tài khoản',
  'report.reviewing': 'Nhận xem xét báo cáo',
  'report.resolved': 'Xử lý xong báo cáo',
  'report.dismissed': 'Bác bỏ báo cáo',
  'content.deleted': 'Xóa nội dung',
  'compliance.user_export': 'Xuất hồ sơ người dùng',
  'compliance.retention': 'Dọn dữ liệu cũ',
};

const targetLabels: Record<string, string> = {
  user: 'Tài khoản',
  report: 'Báo cáo',
  message: 'Tin nhắn',
  attachment: 'Tệp đính kèm',
  call: 'Cuộc gọi',
  conversation: 'Hội thoại',
};

const detailLabels: Record<string, string> = {
  tier: 'Gói Cloud',
  before: 'Trước khi cập nhật',
  after: 'Sau khi cập nhật',
  previousExpiry: 'Hạn cũ',
  newExpiry: 'Hạn mới',
  newTier: 'Gói sau thay đổi',
  previousStatus: 'Trạng thái trước đó',
  previousRole: 'Quyền trước đó',
  role: 'Quyền mới',
  reportTargetType: 'Đối tượng bị báo cáo',
  reportTargetId: 'Mã đối tượng bị báo cáo',
  resolution: 'Kết luận',
  linkedReportId: 'Mã báo cáo liên quan',
  reason: 'Lý do',
  days: 'Số ngày giữ lại',
  scope: 'Phạm vi',
  deletedMessages: 'Tin nhắn đã xóa',
  expiredAttachments: 'Tệp đã thu hồi',
  sessionsCount: 'Số phiên đăng nhập',
  auditLogsCount: 'Số mục nhật ký',
  conversationId: 'Mã hội thoại',
  messageId: 'Mã tin nhắn',
  senderId: 'Mã người gửi',
  uploaderId: 'Mã người tải lên',
  fileName: 'Tên tệp',
  type: 'Loại tin nhắn',
};

const detailValues: Record<string, Record<string, string>> = {
  tier: {
    free: 'Cloud Free',
    plus: 'Cloud+',
    max: 'Cloud+ Max',
  },
  previousStatus: {
    active: 'Đang hoạt động',
    blocked: 'Đã khóa',
    deleted: 'Đã xóa',
  },
  role: { admin: 'Quản trị viên', user: 'Người dùng' },
  reportTargetType: targetLabels,
  scope: {
    both: 'Tin nhắn và tệp',
    messages: 'Tin nhắn',
    attachments: 'Tệp đính kèm',
  },
  type: {
    image: 'Hình ảnh',
    file: 'Tệp',
    voice: 'Tin nhắn thoại',
    text: 'Văn bản',
  },
};

function detailText(key: string, value: unknown) {
  if (value == null || value === '') return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  const options =
    detailValues[
      key === 'previousRole' ? 'role' : key === 'newTier' ? 'tier' : key
    ];
  return options && Object.hasOwn(options, String(value))
    ? options[String(value)]
    : String(value);
}

function LogRow({ log }: { log: AdminAuditLogItem }) {
  const details: [string, unknown][] = Object.entries(log.metadata ?? {});
  const ids = [
    ['Mã thao tác', log.action],
    ['Mã người thực hiện', log.actorId],
    ['Mã đối tượng', log.targetId],
    ['Mã nhật ký', log.id],
    ['Mã yêu cầu', log.requestId],
  ];
  return (
    <details className="admin-log-row">
      <summary className="admin-log-columns">
        <time dateTime={log.createdAt}>{formatDateTime(log.createdAt)}</time>
        <span>
          <strong>
            {log.actor?.displayName ||
              (log.actorId ? 'Tài khoản không rõ tên' : 'Hệ thống')}
          </strong>
          {log.actorId && <small>{log.actor?.email || log.actorId}</small>}
        </span>
        <strong className="admin-log-action">
          {Object.hasOwn(actionLabels, log.action)
            ? actionLabels[log.action]
            : log.action}
        </strong>
        <span>
          {log.targetType
            ? (targetLabels[log.targetType] ?? log.targetType)
            : 'Toàn hệ thống'}
          {log.targetId && <small>{log.targetId.slice(0, 8)}…</small>}
        </span>
        <span className="admin-log-expand">
          Chi tiết <ChevronDown size={15} aria-hidden="true" />
        </span>
      </summary>
      <dl>
        {details.map(([key, value]) => (
          <div key={key}>
            <dt>
              {Object.hasOwn(detailLabels, key) ? detailLabels[key] : key}
            </dt>
            <dd>{detailText(key, value)}</dd>
          </div>
        ))}
        {ids.map(
          ([label, id]) =>
            id && (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <code>{id}</code>
                </dd>
              </div>
            ),
        )}
      </dl>
    </details>
  );
}

const initialFilters = {
  preset: 'all' as AdminCalendarPeriod,
  from: '',
  to: '',
  targetType: '',
  action: '',
  actorId: '',
  targetId: '',
};

export function AdminAuditLog({
  exportedBy,
  visible,
}: {
  exportedBy?: { displayName?: string; email?: string };
  visible: boolean;
}) {
  const [items, setItems] = useState<AdminAuditLogItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState(initialFilters);
  const [advanced, setAdvanced] = useState(false);
  const [actorId, setActorId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [customAction, setCustomAction] = useState('');
  const [validation, setValidation] = useState('');
  const request = useRef(0);
  const { action, targetType } = filters;
  const knownAction = Object.hasOwn(actionLabels, action);
  const hasFilters = Boolean(
    filters.preset !== 'all' ||
    action ||
    targetType ||
    filters.actorId ||
    filters.targetId,
  );
  const hasAdvanced = Boolean(
    filters.actorId || filters.targetId || (action && !knownAction),
  );
  const load = useCallback(
    async (next?: string) => {
      const seq = ++request.current;
      setLoading(true);
      setError('');
      if (!next) {
        setItems([]);
        setCursor(null);
      }
      try {
        const params = new URLSearchParams({ limit: '25' });
        const { from, to } = resolveCalendarPeriodRange(
          filters.preset,
          filters.from,
          filters.to,
        );
        const fields = {
          actorId: filters.actorId,
          targetId: filters.targetId,
          targetType: filters.targetType,
          action: filters.action,
          from,
          to,
          cursor: next,
        };
        for (const [key, value] of Object.entries(fields))
          if (value) params.set(key, value);
        const page = await api.authenticated<{
          items: AdminAuditLogItem[];
          nextCursor: string | null;
        }>('/admin/audit-logs?' + params);
        if (seq !== request.current) return;
        setItems((old) =>
          next
            ? [
                ...old,
                ...page.items.filter(
                  (row) => !old.some((previous) => previous.id === row.id),
                ),
              ]
            : page.items,
        );
        setCursor(page.nextCursor);
      } catch (e) {
        if (seq === request.current) setError(api.errorMessage(e));
      } finally {
        if (seq === request.current) setLoading(false);
      }
    },
    [filters],
  );

  useEffect(() => {
    if (visible) void load();
    return () => {
      request.current++;
    };
  }, [visible, load]);

  function reset() {
    setFilters(initialFilters);
    setActorId('');
    setTargetId('');
    setCustomAction('');
    setValidation('');
    setAdvanced(false);
  }

  function applyAdvanced() {
    const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
    if (actorId.trim() && !uuid.test(actorId.trim()))
      return setValidation(
        'Mã người thực hiện phải là mã tài khoản đầy đủ (UUID).',
      );
    if (targetId.trim() && !uuid.test(targetId.trim()))
      return setValidation('Hãy nhập đầy đủ mã đối tượng (UUID).');
    setValidation('');
    const nextAction = customAction.trim() || (knownAction ? action : '');
    if (Object.hasOwn(actionLabels, nextAction)) setCustomAction('');
    setFilters({
      ...filters,
      actorId: actorId.trim(),
      targetId: targetId.trim(),
      action: nextAction,
    });
  }

  function printLogs() {
    const range = resolveCalendarPeriodRange(
      filters.preset,
      filters.from,
      filters.to,
    );
    const scopeDescription = [
      range.label,
      filters.actorId && 'Người thực hiện ' + filters.actorId,
      targetType && targetLabels[targetType],
      filters.targetId && 'Mã đối tượng ' + filters.targetId,
      action && (knownAction ? actionLabels[action] : action),
    ]
      .filter(Boolean)
      .join(' · ');
    if (!printAuditLogsReport(items, { exportedBy, scopeDescription })) {
      setError('Hãy cho phép trình duyệt mở cửa sổ mới để in hoặc lưu PDF.');
    }
  }

  const actors = new Set(items.map((item) => item.actorId).filter(Boolean))
    .size;
  const accountLogs = items.filter(
    (item) => item.targetType === 'user' || item.targetType === 'report',
  ).length;
  const contentLogs = items.filter(
    (item) =>
      ['message', 'attachment', 'call', 'conversation'].includes(
        item.targetType ?? '',
      ) || item.action === 'compliance.retention',
  ).length;

  return (
    <section
      className="admin-panel admin-log-panel"
      aria-label="Nhật ký hoạt động"
      hidden={!visible}
    >
      <div className="admin-panel-heading">
        <div>
          <h2>
            Nhật ký hoạt động{' '}
            <span className="admin-readonly-badge">
              <Lock size={12} /> Chỉ đọc
            </span>
          </h2>
          <p>
            Chọn một dòng để xem chi tiết. Tệp xuất chỉ gồm các dòng đã tải.
          </p>
        </div>
        <div className="admin-heading-actions">
          <button
            type="button"
            className="admin-button"
            disabled={loading}
            onClick={() => void load()}
          >
            <RotateCw size={15} /> Làm mới
          </button>
          <button
            type="button"
            className="admin-button"
            disabled={!items.length || loading}
            onClick={() => exportAuditLogsCsv(items)}
          >
            <ArrowDownToLine size={15} /> Tải CSV
          </button>
          <button
            type="button"
            className="admin-button primary"
            disabled={!items.length || loading}
            onClick={printLogs}
          >
            <Printer size={15} /> In / Lưu PDF
          </button>
        </div>
      </div>
      <div className="admin-audit-filters">
        <AdminPeriodBar
          label="Thời gian"
          ariaLabel="Thời gian ghi nhật ký"
          preset={filters.preset}
          customFrom={filters.from}
          customTo={filters.to}
          onChange={(preset, from, to) => {
            if (from && to && from > to) {
              setError('Ngày bắt đầu phải trước hoặc trùng ngày kết thúc.');
              return;
            }
            setFilters({
              ...filters,
              preset: preset === 'custom' && !from && !to ? 'all' : preset,
              from,
              to,
            });
          }}
        />
        <div className="admin-log-controls">
          <label className="admin-field">
            <span>Thao tác</span>
            <select
              value={action}
              onChange={(e) => {
                setCustomAction('');
                setFilters({ ...filters, action: e.target.value });
              }}
            >
              <option value="">Tất cả thao tác</option>
              {Object.entries(actionLabels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
              {action && !knownAction && (
                <option value={action}>{action}</option>
              )}
            </select>
          </label>
          <label className="admin-field">
            <span>Đối tượng</span>
            <select
              value={targetType}
              onChange={(e) =>
                setFilters({ ...filters, targetType: e.target.value })
              }
            >
              <option value="">Tất cả đối tượng</option>
              {Object.entries(targetLabels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="admin-button"
            aria-expanded={advanced}
            aria-controls="audit-codes"
            onClick={() => setAdvanced(!advanced)}
          >
            <SlidersHorizontal size={15} /> Lọc theo mã
            {hasAdvanced ? ' (đang bật)' : ''}
          </button>
          {(hasFilters || advanced) && (
            <button type="button" className="admin-button" onClick={reset}>
              Xóa bộ lọc
            </button>
          )}
        </div>
        {advanced && (
          <form
            className="admin-log-controls"
            id="audit-codes"
            onSubmit={(e) => {
              e.preventDefault();
              applyAdvanced();
            }}
          >
            <label className="admin-field">
              <span>Mã người thực hiện</span>
              <input
                value={actorId}
                placeholder="Mã tài khoản (UUID)"
                onChange={(e) => setActorId(e.target.value)}
              />
            </label>
            <label className="admin-field">
              <span>Mã đối tượng</span>
              <input
                value={targetId}
                placeholder="Mã trong phần chi tiết"
                onChange={(e) => setTargetId(e.target.value)}
              />
            </label>
            <label className="admin-field">
              <span>Mã thao tác</span>
              <input
                value={customAction}
                maxLength={80}
                placeholder={knownAction ? action : 'Ví dụ: report.'}
                onChange={(e) => setCustomAction(e.target.value)}
              />
            </label>
            <button className="admin-button primary" type="submit">
              <Search size={15} /> Áp dụng
            </button>
          </form>
        )}
        {advanced && validation && <p role="alert">{validation}</p>}
      </div>
      {error && (
        <div className="admin-inline-alert danger" role="alert">
          {error}
        </div>
      )}
      {items.length > 0 && (
        <>
          <div className="admin-log-stats">
            <strong>{items.length} thao tác đã tải</strong>
            <span>{actors} người thực hiện</span>
            <span>
              Tài khoản và báo cáo <b>({accountLogs})</b>
            </span>
            <span>
              Nội dung và lưu trữ <b>({contentLogs})</b>
            </span>
          </div>
          <div className="admin-log-columns admin-log-head" aria-hidden="true">
            <span>Thời gian</span>
            <span>Người thực hiện</span>
            <span>Thao tác</span>
            <span>Đối tượng</span>
          </div>
          {items.map((log) => (
            <LogRow key={log.id} log={log} />
          ))}
        </>
      )}
      {!items.length && !loading && !error && (
        <div className="admin-empty">
          <ClipboardList size={28} />
          <h3>
            {hasFilters
              ? 'Không tìm thấy hoạt động phù hợp'
              : 'Chưa có hoạt động nào'}
          </h3>
          <p>
            {hasFilters
              ? 'Hãy đổi thời gian hoặc xóa bộ lọc để xem thêm.'
              : 'Các thao tác như khóa tài khoản và xử lý báo cáo sẽ xuất hiện tại đây.'}
          </p>
        </div>
      )}
      {(loading || items.length > 0) && (
        <div className="admin-table-footer">
          <span role="status">
            {loading
              ? 'Đang tải nhật ký…'
              : cursor
                ? 'Còn các hoạt động cũ hơn'
                : 'Đã hiển thị tất cả kết quả'}
          </span>
          {cursor && (
            <button
              type="button"
              className="admin-button"
              disabled={loading}
              onClick={() => void load(cursor)}
            >
              Xem thêm
            </button>
          )}
        </div>
      )}
    </section>
  );
}
