import { useTransientNotice } from '../../hooks/useTransientNotice';
import { useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  ClipboardList,
  Database,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import * as api from '../../lib/api';
import { exportUserLogFile, type AdminUserAccount } from './admin-export';
import { AdminAuditLog } from './AdminAuditLog';

const tools = [
  { id: 'logs', label: 'Nhật ký', icon: ClipboardList },
  { id: 'export', label: 'Xuất hồ sơ', icon: ArrowDownToLine },
  { id: 'cleanup', label: 'Dọn dữ liệu', icon: Database },
] as const;

const scopes = {
  both: {
    label: 'Tin nhắn và tệp',
    effect:
      'Hệ thống sẽ đánh dấu tin nhắn cũ là đã xóa, thu hồi tệp đi kèm và xóa các tệp cũ chưa gửi.',
  },
  messages: {
    label: 'Chỉ tin nhắn',
    effect:
      'Hệ thống sẽ đánh dấu tin nhắn cũ là đã xóa và bỏ ghim các tin này. Tệp đính kèm vẫn được lưu.',
  },
  attachments: {
    label: 'Tệp đính kèm',
    effect:
      'Hệ thống sẽ xóa tệp cũ, kể cả tệp chưa gửi. Tin nhắn chứa các tệp này cũng sẽ bị đánh dấu là đã xóa.',
  },
};

const UUID_RE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function AdminAuditCompliance({
  exportedBy,
  onRetentionApplied,
}: {
  exportedBy?: { displayName?: string; email?: string };
  onRetentionApplied?: () => void;
}) {
  const [tool, setTool] = useState<(typeof tools)[number]['id']>('logs');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [userLookup, setUserLookup] = useState('');
  const [userCandidates, setUserCandidates] = useState<AdminUserAccount[]>([]);
  const [selectedExportUser, setSelectedExportUser] =
    useState<AdminUserAccount | null>(null);
  const [exportUserId, setExportUserId] = useState('');
  const [complianceBusy, setComplianceBusy] = useState(false);
  const [complianceMsg, setComplianceMsg] = useTransientNotice();
  const [complianceError, setComplianceError] = useState('');

  const [retentionDays, setRetentionDays] = useState('90');
  const [retentionScope, setRetentionScope] =
    useState<keyof typeof scopes>('both');
  const [confirmRetention, setConfirmRetention] = useState(false);

  useEffect(() => {
    if (tool !== 'export') return;
    let active = true;
    setLookingUp(true);
    setLookupError('');
    setUserCandidates([]);
    const term = userLookup.trim();
    const timer = window.setTimeout(
      () => {
        const params = new URLSearchParams({ limit: '5' });
        if (term) params.set('query', term);
        void api
          .authenticated<{ items: AdminUserAccount[] }>(
            `/admin/users?${params.toString()}`,
          )
          .then((res) => {
            if (active) setUserCandidates(res.items);
          })
          .catch(() => {
            if (active)
              setLookupError(
                'Không tải được danh sách. Hãy thử tìm lại hoặc nhập mã tài khoản.',
              );
          })
          .finally(() => {
            if (active) setLookingUp(false);
          });
      },
      term ? 220 : 0,
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [userLookup, tool]);

  async function runExport(format: 'json' | 'csv') {
    const id = exportUserId.trim();
    if (!UUID_RE.test(id)) {
      setComplianceError(
        'Hãy chọn một tài khoản hoặc nhập đầy đủ mã tài khoản (UUID).',
      );
      return;
    }
    setComplianceBusy(true);
    setComplianceError('');
    setComplianceMsg('');
    try {
      const result = await exportUserLogFile(id, format);
      setComplianceMsg(
        `Đã xuất hồ sơ ${format.toUpperCase()} của ${result.user.displayName} (${result.user.email}).`,
      );
    } catch (e) {
      setComplianceError(api.errorMessage(e));
    } finally {
      setComplianceBusy(false);
    }
  }

  async function runRetention() {
    const days = Number(retentionDays);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      setComplianceError('Số ngày lưu trữ phải là số nguyên từ 1 đến 3650.');
      return;
    }
    setComplianceBusy(true);
    setComplianceError('');
    setComplianceMsg('');
    try {
      const res = await api.authenticated<{
        days: number;
        scope: string;
        deletedMessages: number;
        expiredAttachments: number;
      }>(
        '/admin/compliance/retention',
        { days, scope: retentionScope },
        'POST',
      );
      setConfirmRetention(false);
      setComplianceMsg(
        `Đã đánh dấu ${res.deletedMessages} tin nhắn là đã xóa và thu hồi ${res.expiredAttachments} tệp.`,
      );

      onRetentionApplied?.();
    } catch (e) {
      setComplianceError(api.errorMessage(e));
    } finally {
      setComplianceBusy(false);
    }
  }

  const validDays =
    Number.isInteger(Number(retentionDays)) &&
    Number(retentionDays) >= 1 &&
    Number(retentionDays) <= 3650;
  return (
    <div className="admin-compliance-stack">
      <div
        className="admin-pill-tabs admin-compliance-tabs"
        role="group"
        aria-label="Chọn chức năng"
      >
        {tools.map(({ id, label, icon: Icon }) => (
          <button
            type="button"
            key={id}
            className={tool === id ? 'is-active' : ''}
            aria-pressed={tool === id}
            disabled={complianceBusy}
            onClick={() => {
              if (id === tool) return;
              setTool(id);
              setConfirmRetention(false);
              setComplianceError('');
              setComplianceMsg('');
            }}
          >
            <Icon size={16} aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
      <AdminAuditLog visible={tool === 'logs'} exportedBy={exportedBy} />
      {tool === 'export' && (
        <section
          className="admin-panel admin-compliance-tool"
          aria-label="Xuất hồ sơ người dùng"
        >
          <div className="admin-panel-heading">
            <div>
              <h2>Xuất hồ sơ người dùng</h2>
              <p>
                Chọn một tài khoản để xem lại thông tin khi xử lý khiếu nại. Mỗi
                lần xuất đều được ghi vào nhật ký.
              </p>
            </div>
          </div>
          <div className="admin-compliance-body">
            <label className="admin-field">
              <span>Tìm người dùng</span>
              <input
                type="search"
                value={userLookup}
                disabled={complianceBusy}
                placeholder="Nhập tên hoặc email"
                onChange={(e) => {
                  setUserLookup(e.target.value);
                  setExportUserId('');
                  setSelectedExportUser(null);
                  setComplianceError('');
                }}
              />
            </label>
            {lookingUp ? (
              <p role="status">Đang tìm tài khoản…</p>
            ) : lookupError ? (
              <p role="alert">{lookupError}</p>
            ) : userCandidates.length ? (
              <div
                className="admin-user-picker"
                role="group"
                aria-label="Chọn tài khoản"
              >
                {userCandidates.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    disabled={complianceBusy}
                    aria-pressed={exportUserId === u.id}
                    className={
                      exportUserId === u.id
                        ? 'admin-user-chip is-picked'
                        : 'admin-user-chip'
                    }
                    onClick={() => {
                      setExportUserId(u.id);
                      setSelectedExportUser(u);
                      setComplianceError('');
                    }}
                  >
                    <UserCheck size={16} aria-hidden="true" />
                    <span>
                      {u.displayName}
                      <small>{u.email}</small>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p role="status">
                Không tìm thấy tài khoản. Hãy thử tên hoặc email khác.
              </p>
            )}
            <label className="admin-field">
              <span>Hoặc nhập mã tài khoản (UUID)</span>
              <input
                value={exportUserId}
                disabled={complianceBusy}
                placeholder="Dán mã tài khoản nếu đã có"
                onChange={(e) => {
                  setExportUserId(e.target.value);
                  setSelectedExportUser(null);
                  setComplianceError('');
                }}
              />
            </label>
            <div className="admin-retention-hint">
              {selectedExportUser && (
                <strong>
                  Đã chọn {selectedExportUser.displayName} (
                  {selectedExportUser.email})
                </strong>
              )}
              <p>
                Hồ sơ gồm thông tin tài khoản, phiên đăng nhập, bạn bè, hội
                thoại, tệp tải lên, báo cáo và nhật ký liên quan.
              </p>
              <p>Chọn CSV để mở bằng Excel hoặc JSON để xử lý bằng phần mềm.</p>
            </div>
            <div className="admin-compliance-actions">
              {(['csv', 'json'] as const).map((format) => (
                <button
                  type="button"
                  key={format}
                  className={
                    format === 'csv' ? 'admin-button primary' : 'admin-button'
                  }
                  disabled={complianceBusy || !exportUserId.trim()}
                  onClick={() => void runExport(format)}
                >
                  <ArrowDownToLine size={15} />
                  Tải hồ sơ {format.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        </section>
      )}
      {tool === 'cleanup' && (
        <section
          className="admin-panel admin-compliance-tool"
          aria-label="Dọn dữ liệu cũ"
        >
          <div className="admin-panel-heading">
            <div>
              <h2>Dọn dữ liệu cũ</h2>
              <p>
                Thao tác này chạy một lần cho tất cả người dùng, kể cả khi bạn
                đã lọc nhật ký hoặc chọn một tài khoản để xuất hồ sơ.
              </p>
            </div>
          </div>
          <div className="admin-compliance-body">
            <div className="admin-retention-fields">
              <label className="admin-field">
                <span>Loại dữ liệu</span>
                <select
                  value={retentionScope}
                  disabled={confirmRetention || complianceBusy}
                  onChange={(e) =>
                    setRetentionScope(e.target.value as keyof typeof scopes)
                  }
                >
                  {Object.entries(scopes).map(([key, item]) => (
                    <option key={key} value={key}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="admin-field">
                <span>Số ngày gần nhất cần giữ lại</span>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={retentionDays}
                  disabled={confirmRetention || complianceBusy}
                  aria-invalid={!validDays}
                  onChange={(e) => setRetentionDays(e.target.value)}
                />
              </label>
            </div>
            {!validDays && (
              <p role="alert">
                Nhập số ngày từ 1 đến 3650, không dùng số thập phân.
              </p>
            )}
            <div className="admin-retention-hint" aria-live="polite">
              {validDays && (
                <strong>
                  {scopes[retentionScope].label} cũ hơn {retentionDays} ngày
                </strong>
              )}
              <p>{scopes[retentionScope].effect}</p>
              {retentionScope !== 'messages' && (
                <p>Tệp trong thùng rác Cloud được giữ đến hết hạn khôi phục.</p>
              )}
              <p>Kết quả dọn dẹp sẽ được ghi vào nhật ký.</p>
            </div>
            {!confirmRetention ? (
              <div className="admin-compliance-actions">
                <button
                  type="button"
                  className="admin-button"
                  disabled={complianceBusy || !validDays}
                  onClick={() => setConfirmRetention(true)}
                >
                  <ShieldAlert size={16} /> Xem lại trước khi dọn
                </button>
              </div>
            ) : (
              <div className="admin-confirm-bar inline">
                <p role="alert">
                  Bạn có chắc muốn dọn{' '}
                  <strong>
                    {scopes[retentionScope].label.toLowerCase()} cũ hơn{' '}
                    {retentionDays} ngày
                  </strong>{' '}
                  của tất cả người dùng? Bạn không thể hoàn tác tại đây.
                </p>
                <div className="admin-confirm-actions">
                  <button
                    type="button"
                    className="admin-button"
                    disabled={complianceBusy}
                    onClick={() => {
                      setConfirmRetention(false);
                      setComplianceError('');
                    }}
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    className="admin-button danger"
                    disabled={complianceBusy}
                    onClick={() => void runRetention()}
                  >
                    {complianceBusy ? 'Đang dọn…' : 'Xác nhận dọn dữ liệu'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}
      {complianceError && (
        <div className="admin-inline-alert danger" role="alert">
          {complianceError}
        </div>
      )}
      {complianceMsg && (
        <div className="admin-inline-alert success" role="status">
          {complianceMsg}
        </div>
      )}
    </div>
  );
}
