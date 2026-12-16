import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  Ban,
  Check,
  CheckCircle2,
  ChevronRight,
  Eye,
  Flag,
  Image as ImageIcon,
  Printer,
  RotateCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserX,
} from 'lucide-react';
import { useTransientNotice } from '../../hooks/useTransientNotice';
import * as api from '../../lib/api';
import {
  exportReportsCsv,
  formatBytes,
  printReportsListReport,
  type AdminDashboardBreakdown,
} from '../admin/admin-export';
import {
  AdminPeriodBar,
  resolveCalendarPeriodRange,
  type AdminCalendarPeriod,
} from '../admin/AdminPeriodBar';
import { reportError } from './ReportDialog';

interface HydratedReportUser {
  id: string;
  displayName: string;
  email: string;
  role: 'user' | 'admin';
  status: 'active' | 'blocked' | 'deleted';
  createdAt: string;
  lastActiveAt: string | null;
}

interface HydratedSubjectUser extends HydratedReportUser {
  totalReports: number;
  openReports: number;
  resolvedReports: number;
}

interface ReportAiTriage {
  priority: 'urgent' | 'high' | 'medium' | 'low';
  priorityLabel: string;
  score: number;
  categoryLabel: string;
  reasons: string[];
  recommendedAction:
    'block_user' | 'delete_and_warn' | 'warn_user' | 'dismiss_insufficient';
  recommendedActionLabel: string;
  suggestedResolution: string;
  source: 'instant' | 'gemini_multimodal';
  analyzedEvidenceImage?: boolean;
  analyzedAt?: string;
}

interface Report {
  id: string;
  reporterId: string;
  targetType: string;
  targetId: string;
  reason: string;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  reviewerId: string | null;
  resolution: string | null;
  createdAt: string;
  snapshot: Record<string, unknown>;
  reporterProfile?: HydratedReportUser | null;
  reviewerProfile?: HydratedReportUser | null;
  subjectUser?: HydratedSubjectUser | null;
  aiTriage?: ReportAiTriage;
}

const statuses: Record<Report['status'], string> = {
  open: 'Chờ xử lý',
  reviewing: 'Đang xem xét',
  resolved: 'Đã xử lý',
  dismissed: 'Đã bác bỏ',
};

const types: Record<string, string> = {
  user: 'Người dùng',
  conversation: 'Hội thoại',
  message: 'Tin nhắn',
  call: 'Cuộc gọi',
  attachment: 'Ảnh đính kèm',
};

const userStatusLabels: Record<HydratedReportUser['status'], string> = {
  active: 'Đang hoạt động',
  blocked: 'Đã khóa tài khoản',
  deleted: 'Đã xóa mềm',
};

const statusTabs: { value: '' | Report['status']; label: string }[] = [
  { value: '', label: 'Tất cả' },
  { value: 'open', label: 'Chờ xử lý' },
  { value: 'reviewing', label: 'Đang xem xét' },
  { value: 'resolved', label: 'Đã xử lý' },
  { value: 'dismissed', label: 'Đã bác bỏ' },
];

const USER_TEMPLATES = [
  'Vi phạm tiêu chuẩn cộng đồng — Đã khóa tài khoản',
  'Quấy rối / Đe dọa người dùng khác — Đã khóa tài khoản',
  'Giả mạo / Lừa đảo — Đã khóa tài khoản',
  'Đã nhắc nhở / Cảnh cáo vi phạm lần đầu',
  'Không đủ bằng chứng xác định vi phạm',
] as const;

const CONTENT_TEMPLATES = [
  'Nội dung vi phạm tiêu chuẩn — Đã thu hồi',
  'Vi phạm nghiêm trọng — Đã thu hồi & khóa tài khoản',
  'Đã nhắc nhở người gửi nội dung',
  'Không phát hiện nội dung vi phạm',
] as const;

const avatarTones = ['peach', 'sage', 'lilac', 'sand'] as const;
function avatarTone(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return avatarTones[Math.abs(hash) % avatarTones.length];
}

function resolveFallbackOffender(row: Report): HydratedSubjectUser | null {
  if (row.subjectUser) return row.subjectUser;
  if (row.targetType === 'user' && row.targetId) {
    return {
      id: row.targetId,
      displayName:
        typeof row.snapshot.displayName === 'string' && row.snapshot.displayName
          ? row.snapshot.displayName
          : 'Người dùng bị báo cáo',
      email: typeof row.snapshot.email === 'string' ? row.snapshot.email : '',
      role: row.snapshot.role === 'admin' ? 'admin' : 'user',
      status:
        row.snapshot.accountStatus === 'blocked'
          ? 'blocked'
          : row.snapshot.accountStatus === 'deleted'
            ? 'deleted'
            : 'active',
      createdAt:
        typeof row.snapshot.createdAt === 'string'
          ? row.snapshot.createdAt
          : row.createdAt,
      lastActiveAt: null,
      totalReports: 1,
      openReports: row.status === 'open' || row.status === 'reviewing' ? 1 : 0,
      resolvedReports: row.status === 'resolved' ? 1 : 0,
    };
  }
  return null;
}

function ReportSubjectCard({
  row,
  onInspectUser,
}: {
  row: Report;
  onInspectUser?: (userId: string) => void;
}) {
  const offender = resolveFallbackOffender(row);
  if (!offender) return null;

  const isRepeat = offender.totalReports >= 2 || offender.resolvedReports >= 1;

  return (
    <div
      className={`report-subject-card ${row.targetType === 'user' ? 'is-user-report' : ''}`}
    >
      <div className="report-subject-main">
        <span className={`admin-avatar ${avatarTone(offender.id)}`}>
          {(offender.displayName || 'U').slice(0, 1).toUpperCase()}
        </span>
        <div className="report-subject-info">
          <span className="report-subject-eyebrow">
            {row.targetType === 'user'
              ? 'Tài khoản bị báo cáo'
              : 'Chủ thể gửi nội dung / cuộc gọi'}
          </span>
          <div className="report-subject-title-row">
            <strong>{offender.displayName}</strong>
            {offender.email && (
              <span className="report-subject-email">{offender.email}</span>
            )}
          </div>
          <div className="report-subject-badges">
            <span className={`admin-status ${offender.status}`}>
              <i />
              {userStatusLabels[offender.status]}
            </span>
            {offender.role === 'admin' && (
              <span className="admin-role-pill is-admin">Quản trị viên</span>
            )}
            {offender.totalReports > 0 && (
              <span
                className={`report-offense-pill ${isRepeat ? 'is-repeat' : ''}`}
              >
                {isRepeat && <AlertTriangle size={12} />}
                Bị tố cáo {offender.totalReports} lần
                {offender.openReports > 0 || offender.resolvedReports > 0
                  ? ` (${offender.openReports} chờ · ${offender.resolvedReports} vi phạm)`
                  : ''}
              </span>
            )}
            <code className="admin-uuid" title="UUID tài khoản">
              {offender.id}
            </code>
          </div>
        </div>
      </div>
      {onInspectUser && (
        <button
          type="button"
          className="admin-mini-btn"
          onClick={() => onInspectUser(offender.id)}
        >
          <Eye size={14} />
          Hồ sơ &amp; Quản lý
          <ChevronRight size={14} />
        </button>
      )}
    </div>
  );
}

function ReportEvidence({ row }: { row: Report }) {
  const [primaryUrl, setPrimaryUrl] = useState('');
  const [attachedEvidenceUrl, setAttachedEvidenceUrl] = useState('');
  const [loadingKey, setLoadingKey] = useState('');
  const [error, setError] = useState('');
  const alive = useRef(true);
  const trackedBlobUrls = useRef<string[]>([]);

  useEffect(() => {
    alive.current = true;
    const urls = trackedBlobUrls.current;
    return () => {
      alive.current = false;
      for (const u of urls) {
        URL.revokeObjectURL(u);
      }
    };
  }, []);

  const offender = resolveFallbackOffender(row);
  const snapshotName =
    typeof row.snapshot.displayName === 'string'
      ? row.snapshot.displayName.trim()
      : '';
  const nameChangedAfterReport = Boolean(
    row.targetType === 'user' &&
    snapshotName &&
    offender?.displayName &&
    snapshotName !== offender.displayName.trim(),
  );

  const evidenceImageMeta =
    row.snapshot.evidenceImage && typeof row.snapshot.evidenceImage === 'object'
      ? (row.snapshot.evidenceImage as {
          fileName?: string;
          size?: string | number;
        })
      : null;

  const contentLabels: Record<string, string> = {
    body: 'Nội dung tin nhắn bị báo cáo',
    fileName: 'Tên tệp / ảnh',
    mimeType: 'Định dạng',
    size: 'Dung lượng',
    type: 'Loại nội dung',
    status: 'Trạng thái cuộc gọi',
    createdAt: 'Thời điểm tạo nội dung',
  };
  const values: Record<string, string> = {
    text: 'Văn bản',
    image: 'Hình ảnh',
    video: 'Video',
    audio: 'Thoại',
    file: 'Tệp tin',
    voice: 'Tin nhắn thoại',
    location: 'Vị trí',
    ringing: 'Đang đổ chuông',
    active: 'Đang gọi',
    ended: 'Đã kết thúc',
    rejected: 'Đã từ chối',
    missed: 'Cuộc gọi nhỡ',
    cancelled: 'Đã hủy',
  };

  async function loadBlob(
    key: string,
    options: { source?: 'evidence' } | undefined,
    onLoaded: (blobUrl: string) => void,
  ) {
    setLoadingKey(key);
    setError('');
    try {
      const blob = await api.reportImage(row.id, options);
      if (!alive.current) return;
      const nextUrl = URL.createObjectURL(blob);
      trackedBlobUrls.current.push(nextUrl);
      onLoaded(nextUrl);
    } catch {
      if (alive.current) {
        setError(
          'Không tải được ảnh bằng chứng. Ảnh có thể đã bị thu hồi hoặc không còn khả dụng.',
        );
      }
    } finally {
      if (alive.current) setLoadingKey('');
    }
  }

  const contentEntries =
    row.targetType === 'user'
      ? []
      : Object.entries(contentLabels).filter(
          ([key]) => row.snapshot[key] != null && row.snapshot[key] !== '',
        );

  const hasTargetImage =
    row.targetType === 'attachment' || row.snapshot.type === 'image';

  return (
    <details
      className="report-evidence-box"
      open={row.status === 'open' || row.status === 'reviewing'}
    >
      <summary>
        {row.targetType === 'user'
          ? 'Bằng chứng người báo cáo gửi kèm'
          : 'Bằng chứng tại thời điểm báo cáo (Snapshot)'}
      </summary>

      <div className="report-evidence-stack">
        {nameChangedAfterReport && (
          <div className="report-name-change-alert">
            <AlertTriangle size={15} />
            <span>
              <strong>Phát hiện đổi tên sau lúc bị báo cáo:</strong> Thời điểm
              bị tố cáo đặt tên hiển thị là{' '}
              <strong>&ldquo;{snapshotName}&rdquo;</strong>, hiện đã đổi thành{' '}
              <strong>&ldquo;{offender?.displayName}&rdquo;</strong>.
            </span>
          </div>
        )}

        {contentEntries.length > 0 && (
          <dl className="report-queue-detail">
            {contentEntries.map(([key, label]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>
                  {key === 'createdAt'
                    ? new Date(String(row.snapshot[key])).toLocaleString(
                        'vi-VN',
                      )
                    : key === 'size'
                      ? formatBytes(String(row.snapshot[key]))
                      : key === 'type' || key === 'status'
                        ? (values[String(row.snapshot[key])] ??
                          String(row.snapshot[key]))
                        : String(row.snapshot[key])}
                </dd>
              </div>
            ))}
          </dl>
        )}

        {hasTargetImage && (
          <div className="report-evidence-media">
            <button
              type="button"
              className="admin-button"
              disabled={loadingKey === 'primary'}
              onClick={() => void loadBlob('primary', undefined, setPrimaryUrl)}
            >
              <ImageIcon size={15} />
              {loadingKey === 'primary'
                ? 'Đang tải ảnh…'
                : 'Xem ảnh nội dung bị báo cáo'}
            </button>
            {primaryUrl && (
              <img
                className="report-evidence-image"
                src={primaryUrl}
                alt="Ảnh nội dung bị báo cáo"
              />
            )}
          </div>
        )}

        {evidenceImageMeta && (
          <div className="report-evidence-media">
            <div className="report-evidence-subhead">
              <ImageIcon size={14} />
              <span>
                Ảnh chụp bằng chứng do người báo cáo gửi kèm
                {evidenceImageMeta.fileName
                  ? ` (${evidenceImageMeta.fileName}${evidenceImageMeta.size ? ` · ${formatBytes(evidenceImageMeta.size)}` : ''})`
                  : ''}
              </span>
            </div>
            <button
              type="button"
              className="admin-button"
              disabled={loadingKey === 'evidence'}
              onClick={() =>
                void loadBlob(
                  'evidence',
                  { source: 'evidence' },
                  setAttachedEvidenceUrl,
                )
              }
            >
              <ImageIcon size={15} />
              {loadingKey === 'evidence'
                ? 'Đang tải ảnh…'
                : 'Xem ảnh bằng chứng'}
            </button>
            {attachedEvidenceUrl && (
              <img
                className="report-evidence-image"
                src={attachedEvidenceUrl}
                alt="Ảnh chụp màn hình bằng chứng đính kèm"
              />
            )}
          </div>
        )}

        {row.targetType === 'user' && !evidenceImageMeta && (
          <p className="report-empty-evidence">
            Người báo cáo chưa gửi kèm bằng chứng hình ảnh (chỉ gửi nội dung mô
            tả lý do bên trên).
          </p>
        )}

        {error && (
          <p className="report-inline-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}

function ReportReview({
  row,
  userId,
  onDone,
  onNotice,
  onAuditChanged,
  onTriageUpdated,
}: {
  row: Report;
  userId: string;
  onDone: () => Promise<void>;
  onNotice: (message: string) => void;
  onAuditChanged?: () => void;
  onTriageUpdated?: (reportId: string, triage: ReportAiTriage) => void;
}) {
  const offender = resolveFallbackOffender(row);
  const canDeleteContent =
    row.targetType === 'message' || row.targetType === 'attachment';
  const canEnforceUser = Boolean(
    offender &&
    offender.id.toLowerCase() !== userId.toLowerCase() &&
    offender.id.toLowerCase() !== row.reporterId.toLowerCase() &&
    offender.role !== 'admin' &&
    offender.status !== 'deleted',
  );
  const isAlreadyBlocked = offender?.status === 'blocked';
  const siblingOpenCount =
    row.targetType === 'user' && offender
      ? Math.max(0, offender.openReports - 1)
      : 0;

  const [resolution, setResolution] = useState('');
  const [closeRelated, setCloseRelated] = useState(true);
  const [confirmEnforce, setConfirmEnforce] = useState(false);
  const [enforceMode, setEnforceMode] = useState<'blocked' | 'deleted'>(
    isAlreadyBlocked ? 'deleted' : 'blocked',
  );
  const [alsoDeleteContent, setAlsoDeleteContent] = useState(canDeleteContent);
  const [busy, setBusy] = useState(false);
  const [aiAnalyzing, setAiAnalyzing] = useState(false);
  const [localTriage, setLocalTriage] = useState<ReportAiTriage | undefined>(
    row.aiTriage,
  );
  const [error, setError] = useState('');
  const lock = useRef(false);

  useEffect(() => {
    setLocalTriage(row.aiTriage);
  }, [row.aiTriage]);

  const activeTriage = localTriage ?? row.aiTriage;
  const hasVisualEvidence = Boolean(
    (row.snapshot.evidenceImage &&
      typeof row.snapshot.evidenceImage === 'object') ||
    row.targetType === 'attachment',
  );

  async function runDeepAiTriage() {
    if (aiAnalyzing || busy) return;
    setAiAnalyzing(true);
    setError('');
    try {
      const res = await api.authenticated<{ aiTriage: ReportAiTriage }>(
        `/admin/reports/${row.id}/ai-analyze`,
        {},
        'POST',
        45_000,
      );
      setLocalTriage(res.aiTriage);
      onTriageUpdated?.(row.id, res.aiTriage);
      if (!resolution.trim() && res.aiTriage.suggestedResolution) {
        setResolution(res.aiTriage.suggestedResolution);
      }
      onNotice(
        res.aiTriage.source === 'gemini_multimodal'
          ? res.aiTriage.analyzedEvidenceImage
            ? 'AI đã phân tích sâu mô tả tố cáo và ảnh chụp bằng chứng.'
            : 'AI đã phân tích sâu hồ sơ báo cáo và gợi ý kết luận xử lý.'
          : 'Đã cập nhật đánh giá mức độ ưu tiên và gợi ý xử lý.',
      );
    } catch (cause) {
      setError(reportError(cause));
    } finally {
      setAiAnalyzing(false);
    }
  }

  async function review(status: 'reviewing' | 'resolved' | 'dismissed') {
    if (lock.current) return;
    if (status !== 'reviewing' && resolution.trim().length < 3) {
      setError(
        'Nhập kết luận xử lý tối thiểu 3 ký tự (hoặc chọn mẫu gợi ý bên trên).',
      );
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const outcome = await api.authenticated<{ autoResolvedCount?: number }>(
        `/admin/reports/${row.id}`,
        {
          status,
          resolution:
            status === 'reviewing' ? 'Đang xem xét' : resolution.trim(),
          ...(status === 'resolved' && siblingOpenCount > 0 && closeRelated
            ? { resolveRelated: true }
            : {}),
        },
        'PATCH',
      );
      if (status === 'reviewing') {
        onNotice('Đã tiếp nhận xem xét báo cáo.');
      } else if (status === 'dismissed') {
        onNotice('Đã bác bỏ báo cáo vi phạm.');
      } else {
        const extra = outcome.autoResolvedCount ?? 0;
        onNotice(
          extra > 0
            ? `Đã xác nhận xử lý báo cáo và đóng luôn ${extra} báo cáo trùng đối tượng.`
            : 'Đã xác nhận xử lý báo cáo vi phạm.',
        );
      }
      onAuditChanged?.();
      await onDone();
    } catch (cause) {
      setError(reportError(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function deleteContentAndResolve() {
    if (lock.current) return;
    if (resolution.trim().length > 0 && resolution.trim().length < 3) {
      setError('Nhập kết luận xử lý tối thiểu 3 ký tự.');
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      try {
        await api.authenticated(
          `/admin/content/${row.targetType}/${row.targetId}`,
          undefined,
          'DELETE',
        );
      } catch (contentErr) {
        if (!(
          contentErr instanceof api.ApiError &&
          (contentErr.code === 'MESSAGE_NOT_FOUND' ||
            contentErr.code === 'ATTACHMENT_NOT_FOUND')
        )) {
          throw contentErr;
        }
      }
      await api.authenticated(
        `/admin/reports/${row.id}`,
        {
          status: 'resolved',
          resolution:
            resolution.trim().length >= 3
              ? resolution.trim()
              : 'Đã xóa nội dung vi phạm',
        },
        'PATCH',
      );
      onNotice('Đã thu hồi nội dung vi phạm và đóng báo cáo.');
      onAuditChanged?.();
      await onDone();
    } catch (cause) {
      setError(reportError(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function enforceUserAndResolve() {
    if (lock.current || !offender) return;
    if (resolution.trim().length > 0 && resolution.trim().length < 3) {
      setError(
        'Nhập kết luận xử lý tối thiểu 3 ký tự (hoặc để trống để hệ thống ghi tự động).',
      );
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      if (alsoDeleteContent && canDeleteContent) {
        try {
          await api.authenticated(
            `/admin/content/${row.targetType}/${row.targetId}`,
            undefined,
            'DELETE',
          );
        } catch (contentErr) {
          if (!(
            contentErr instanceof api.ApiError &&
            (contentErr.code === 'MESSAGE_NOT_FOUND' ||
              contentErr.code === 'ATTACHMENT_NOT_FOUND')
          )) {
            throw contentErr;
          }
        }
      }

      await api.authenticated(
        `/admin/users/${offender.id}/status`,
        { status: enforceMode },
        'PATCH',
      );

      const defaultResolution =
        enforceMode === 'blocked'
          ? `Đã xác minh vi phạm và khóa tài khoản ${offender.displayName}.${alsoDeleteContent && canDeleteContent ? ' Đã thu hồi nội dung vi phạm.' : ''}`
          : `Đã xác minh vi phạm nghiêm trọng và xóa mềm tài khoản ${offender.displayName}.${alsoDeleteContent && canDeleteContent ? ' Đã thu hồi nội dung vi phạm.' : ''}`;

      const outcome = await api.authenticated<{ autoResolvedCount?: number }>(
        `/admin/reports/${row.id}`,
        {
          status: 'resolved',
          resolution:
            resolution.trim().length >= 3
              ? resolution.trim()
              : defaultResolution,
          ...(row.targetType === 'user' && siblingOpenCount > 0 && closeRelated
            ? { resolveRelated: true }
            : {}),
        },
        'PATCH',
      );

      const extra = outcome.autoResolvedCount ?? 0;
      const actionLabel =
        enforceMode === 'blocked'
          ? `Đã khóa tài khoản ${offender.displayName} (thu hồi mọi phiên đăng nhập)`
          : `Đã xóa mềm tài khoản ${offender.displayName}`;
      onNotice(
        extra > 0
          ? `${actionLabel} và đóng ${1 + extra} báo cáo vi phạm.`
          : `${actionLabel} và đóng báo cáo vi phạm.`,
      );
      setConfirmEnforce(false);
      onAuditChanged?.();
      await onDone();
    } catch (cause) {
      setError(reportError(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  if (row.status === 'resolved' || row.status === 'dismissed') {
    return (
      <div className="report-resolution-box is-closed">
        <CheckCircle2 size={16} />
        <div>
          <strong>Kết luận kiểm duyệt:</strong>{' '}
          {row.resolution || 'Đã hoàn tất'}
          {row.reviewerProfile && (
            <span className="report-reviewer-by">
              {' '}
              · Xử lý bởi {row.reviewerProfile.displayName}
            </span>
          )}
        </div>
      </div>
    );
  }
  if (row.reporterId === userId) {
    return (
      <div className="report-resolution-box is-note">
        Cần một quản trị viên độc lập khác xử lý báo cáo do chính bạn gửi.
      </div>
    );
  }
  if (row.reviewerId && row.reviewerId !== userId) {
    return (
      <div className="report-resolution-box is-note">
        Báo cáo này đang được quản trị viên{' '}
        <strong>{row.reviewerProfile?.displayName ?? row.reviewerId}</strong>{' '}
        tiếp nhận xử lý.
      </div>
    );
  }

  const templates =
    row.targetType === 'user' ? USER_TEMPLATES : CONTENT_TEMPLATES;

  return (
    <div className="report-review-form">
      {activeTriage && (
        <div
          className={`report-ai-copilot priority-${activeTriage.priority}`}
          role="region"
          aria-label="Trợ lý AI đánh giá mức độ ưu tiên"
        >
          <div className="report-ai-copilot-head">
            <div className="report-ai-copilot-title">
              <Sparkles size={15} aria-hidden="true" />
              <strong>
                Trợ lý AI Kiểm duyệt · {activeTriage.categoryLabel}
              </strong>
              <span
                className={`report-ai-priority-pill priority-${activeTriage.priority}`}
              >
                {activeTriage.priorityLabel} · {activeTriage.score}/100
              </span>
            </div>
            <span className="report-ai-source-tag">
              {activeTriage.source === 'gemini_multimodal'
                ? activeTriage.analyzedEvidenceImage
                  ? 'Gemini AI · Đã đọc ảnh bằng chứng'
                  : 'Gemini AI · Phân tích chuyên sâu'
                : 'Phân loại tự động · Bảo mật riêng tư'}
            </span>
          </div>

          {activeTriage.reasons.length > 0 && (
            <ul className="report-ai-reasons">
              {activeTriage.reasons.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}

          <div className="report-ai-copilot-foot">
            <span className="report-ai-recommendation">
              {activeTriage.recommendedActionLabel}
            </span>
            <div className="report-ai-actions">
              <button
                type="button"
                className="admin-mini-btn"
                disabled={busy || aiAnalyzing}
                onClick={() => {
                  setResolution(activeTriage.suggestedResolution);
                  setError('');
                }}
              >
                <Check size={13} />
                Áp dụng kết luận gợi ý
              </button>
              <button
                type="button"
                className="admin-mini-btn is-positive"
                disabled={busy || aiAnalyzing}
                onClick={() => void runDeepAiTriage()}
              >
                <Sparkles size={13} />
                {aiAnalyzing
                  ? 'Đang phân tích AI…'
                  : hasVisualEvidence
                    ? 'Phân tích sâu AI (Đọc cả ảnh)'
                    : 'Phân tích sâu bằng Gemini AI'}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="report-review-head">
        <label htmlFor={`resolution-${row.id}`}>
          Kết luận &amp; hướng xử lý
        </label>
        <span className="report-review-hint">Chọn nhanh mẫu kết luận:</span>
      </div>
      <div
        className="report-quick-templates"
        role="group"
        aria-label="Mẫu kết luận xử lý nhanh"
      >
        {templates.map((tpl) => (
          <button
            key={tpl}
            type="button"
            disabled={busy}
            className={`report-template-chip ${resolution === tpl ? 'is-selected' : ''}`}
            onClick={() => {
              setResolution(tpl);
              setError('');
            }}
          >
            {tpl}
          </button>
        ))}
      </div>

      <textarea
        id={`resolution-${row.id}`}
        value={resolution}
        rows={2}
        maxLength={2000}
        disabled={busy}
        onChange={(event) => setResolution(event.target.value)}
        placeholder="Ghi rõ kết quả xác minh bằng chứng và biện pháp xử lý (tối thiểu 3 ký tự)…"
      />

      {isAlreadyBlocked && !confirmEnforce && (
        <div className="report-already-enforced">
          <Ban size={15} />
          <span>
            Tài khoản <strong>{offender?.displayName}</strong> hiện đã bị khóa.
            Bạn có thể bấm <strong>Xác nhận đã xử lý</strong> để đóng báo cáo
            này.
          </span>
        </div>
      )}

      {siblingOpenCount > 0 && !confirmEnforce && (
        <label className="report-check-option">
          <input
            type="checkbox"
            checked={closeRelated}
            disabled={busy}
            onChange={(e) => setCloseRelated(e.target.checked)}
          />
          <span>
            Đồng thời đóng <strong>{siblingOpenCount}</strong> báo cáo đang chờ
            khác cùng tố cáo người dùng này
          </span>
        </label>
      )}

      {confirmEnforce && offender && (
        <div
          className="report-enforce-confirm"
          role="region"
          aria-label="Xác nhận chế tài tài khoản"
        >
          <div className="report-enforce-header">
            <AlertTriangle size={17} />
            <div>
              <strong>Áp dụng chế tài tài khoản: {offender.displayName}</strong>
              <p>
                Hệ thống sẽ thu hồi toàn bộ phiên đăng nhập đang hoạt động, ngắt
                kết nối thời gian thực và ghi nhật ký kiểm toán.
              </p>
            </div>
          </div>

          <div className="report-enforce-modes">
            {!isAlreadyBlocked && (
              <button
                type="button"
                disabled={busy}
                className={`report-mode-btn ${enforceMode === 'blocked' ? 'is-active' : ''}`}
                onClick={() => setEnforceMode('blocked')}
              >
                <Ban size={14} />
                <div>
                  <strong>Khóa tài khoản</strong>
                  <small>Đình chỉ truy cập, có thể mở khóa lại sau</small>
                </div>
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              className={`report-mode-btn ${enforceMode === 'deleted' ? 'is-active' : ''}`}
              onClick={() => setEnforceMode('deleted')}
            >
              <UserX size={14} />
              <div>
                <strong>Xóa mềm tài khoản</strong>
                <small>Vô hiệu hóa vĩnh viễn do vi phạm nghiêm trọng</small>
              </div>
            </button>
          </div>

          {canDeleteContent && (
            <label className="report-check-option">
              <input
                type="checkbox"
                checked={alsoDeleteContent}
                disabled={busy}
                onChange={(e) => setAlsoDeleteContent(e.target.checked)}
              />
              <span>Đồng thời thu hồi tin nhắn / tệp đính kèm vi phạm này</span>
            </label>
          )}

          {siblingOpenCount > 0 && (
            <label className="report-check-option">
              <input
                type="checkbox"
                checked={closeRelated}
                disabled={busy}
                onChange={(e) => setCloseRelated(e.target.checked)}
              />
              <span>
                Đồng thời đóng <strong>{siblingOpenCount}</strong> báo cáo đang
                chờ khác của tài khoản này
              </span>
            </label>
          )}

          <div className="report-enforce-actions">
            <button
              type="button"
              className="admin-button danger"
              disabled={busy}
              onClick={() => void enforceUserAndResolve()}
            >
              <Ban size={14} />
              {busy
                ? 'Đang thực thi…'
                : enforceMode === 'blocked'
                  ? 'Xác nhận khóa & Đóng báo cáo'
                  : 'Xác nhận xóa mềm & Đóng báo cáo'}
            </button>
            <button
              type="button"
              className="admin-button"
              disabled={busy}
              onClick={() => setConfirmEnforce(false)}
            >
              Hủy
            </button>
          </div>
        </div>
      )}

      {!confirmEnforce && (
        <div className="report-review-actions">
          {row.status === 'open' && (
            <button
              type="button"
              className="admin-button"
              disabled={busy}
              onClick={() => void review('reviewing')}
            >
              Nhận xem xét
            </button>
          )}
          <button
            type="button"
            className="admin-button primary"
            disabled={busy}
            onClick={() => void review('resolved')}
          >
            Xác nhận đã xử lý
          </button>
          {canEnforceUser && !isAlreadyBlocked && (
            <button
              type="button"
              className="admin-button danger"
              disabled={busy}
              onClick={() => {
                setEnforceMode('blocked');
                setConfirmEnforce(true);
              }}
            >
              <Ban size={14} />
              Khóa tài khoản &amp; Đóng
            </button>
          )}
          {canEnforceUser && isAlreadyBlocked && (
            <button
              type="button"
              className="admin-button danger"
              disabled={busy}
              onClick={() => {
                setEnforceMode('deleted');
                setConfirmEnforce(true);
              }}
            >
              <UserX size={14} />
              Xóa mềm tài khoản &amp; Đóng
            </button>
          )}
          {canDeleteContent && (
            <button
              type="button"
              className="admin-button danger"
              disabled={busy}
              onClick={() => void deleteContentAndResolve()}
            >
              <Trash2 size={14} />
              Xóa nội dung &amp; Đóng
            </button>
          )}
          <button
            type="button"
            className="admin-button"
            disabled={busy}
            onClick={() => void review('dismissed')}
          >
            Bác bỏ báo cáo
          </button>
        </div>
      )}

      {error && (
        <p className="report-inline-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

interface ReportQueueSummary {
  total: number;
  open: number;
  reviewing: number;
  resolved: number;
  dismissed: number;
  byTarget?: {
    user?: number;
    message?: number;
    attachment?: number;
    call?: number;
    conversation?: number;
  };
}

export function ReportQueue({
  user,
  refreshSeq,
  reportStats,
  onCount,
  onInspectUser,
  onAuditChanged,
}: {
  user?: api.User;
  refreshSeq?: number;
  reportStats?: AdminDashboardBreakdown['reports'];
  onCount: (count: number) => void;
  onInspectUser?: (userId: string) => void;
  onAuditChanged?: () => void;
}) {
  const [items, setItems] = useState<Report[]>([]);
  const [periodSummary, setPeriodSummary] = useState<ReportQueueSummary | null>(
    null,
  );
  const [cursor, setCursor] = useState<string | null>(null);
  const [pending, setPending] = useState(0);
  const [statusFilter, setStatusFilter] = useState<'' | Report['status']>('');
  const [targetFilter, setTargetFilter] = useState('');
  const [sortMode, setSortMode] = useState<'ai_priority' | 'newest'>(
    'ai_priority',
  );
  const [searchTerm, setSearchTerm] = useState('');
  const [periodPreset, setPeriodPreset] = useState<AdminCalendarPeriod>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useTransientNotice();
  const alive = useRef(true);
  const requestSeq = useRef(0);
  const itemsCountRef = useRef(0);
  itemsCountRef.current = items.length;
  const onCountRef = useRef(onCount);
  onCountRef.current = onCount;

  const load = useCallback(
    async (
      next?: string,
      status = statusFilter,
      targetType = targetFilter,
      silent = false,
      nextPeriod = periodPreset,
      nextFrom = customFrom,
      nextTo = customTo,
    ) => {
      if (!user) return;
      if (nextPeriod === 'custom' && nextFrom && nextTo && nextFrom > nextTo) {
        setError('Ngày bắt đầu không được lớn hơn ngày kết thúc.');
        return;
      }
      const req = ++requestSeq.current;
      if (!silent) {
        setLoading(true);
        setError('');
      }
      try {
        const params = new URLSearchParams({ limit: '20' });
        if (next) params.set('cursor', next);
        if (status) params.set('status', status);
        if (targetType) params.set('targetType', targetType);
        const range = resolveCalendarPeriodRange(nextPeriod, nextFrom, nextTo);
        if (range.from) params.set('from', range.from);
        if (range.to) params.set('to', range.to);
        const page = await api.authenticated<{
          items: Report[];
          nextCursor: string | null;
          pendingCount: number;
          summary?: ReportQueueSummary;
        }>(`/admin/reports?${params.toString()}`);
        if (!alive.current || req !== requestSeq.current) return;
        setItems((previous) => {
          if (next) {
            return [
              ...previous,
              ...page.items.filter(
                (item) => !previous.some((old) => old.id === item.id),
              ),
            ];
          }
          if (silent && previous.length > page.items.length) {
            const freshIds = new Set(page.items.map((item) => item.id));
            return [
              ...page.items,
              ...previous
                .slice(page.items.length)
                .filter((old) => !freshIds.has(old.id)),
            ];
          }
          return page.items;
        });
        if (!next || page.summary) {
          setPeriodSummary(page.summary ?? null);
        }
        if (!silent || next || itemsCountRef.current <= page.items.length) {
          setCursor(page.nextCursor);
        }
        setPending(page.pendingCount);
        onCountRef.current(page.pendingCount);
        if (silent) setError('');
      } catch (cause) {
        if (alive.current && req === requestSeq.current && !silent) {
          setError(reportError(cause));
        }
      } finally {
        if (alive.current && req === requestSeq.current && !silent) {
          setLoading(false);
        }
      }
    },
    [user, statusFilter, targetFilter, periodPreset, customFrom, customTo],
  );

  const silentLoadRef = useRef<() => Promise<void>>(async () => {});
  silentLoadRef.current = () =>
    load(undefined, statusFilter, targetFilter, true);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  useEffect(() => {
    if (!refreshSeq) return;
    void silentLoadRef.current();
  }, [refreshSeq]);

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const base = !q
      ? items
      : items.filter((row) => {
          const offender = resolveFallbackOffender(row);
          return (
            row.id.toLowerCase().includes(q) ||
            row.targetId.toLowerCase().includes(q) ||
            row.reporterId.toLowerCase().includes(q) ||
            row.reason.toLowerCase().includes(q) ||
            (row.reporterProfile?.displayName.toLowerCase().includes(q) ??
              false) ||
            (row.reporterProfile?.email.toLowerCase().includes(q) ?? false) ||
            (offender?.displayName.toLowerCase().includes(q) ?? false) ||
            (offender?.email.toLowerCase().includes(q) ?? false) ||
            (row.aiTriage?.categoryLabel.toLowerCase().includes(q) ?? false)
          );
        });
    if (sortMode !== 'ai_priority') return base;
    return [...base].sort((a, b) => {
      const aOpen = a.status === 'open' || a.status === 'reviewing' ? 1 : 0;
      const bOpen = b.status === 'open' || b.status === 'reviewing' ? 1 : 0;
      if (aOpen !== bOpen) return bOpen - aOpen;
      const aScore = a.aiTriage?.score ?? 0;
      const bScore = b.aiTriage?.score ?? 0;
      if (bScore !== aScore) return bScore - aScore;
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    });
  }, [items, searchTerm, sortMode]);

  const activePeriod = resolveCalendarPeriodRange(
    periodPreset,
    customFrom,
    customTo,
  );
  const hasPeriodFilter = Boolean(activePeriod.from || activePeriod.to);
  const totalReports = hasPeriodFilter
    ? (periodSummary?.total ?? items.length)
    : (reportStats?.total ?? periodSummary?.total ?? items.length);
  const openCount = hasPeriodFilter
    ? (periodSummary?.open ?? items.filter((r) => r.status === 'open').length)
    : (reportStats?.open ??
      periodSummary?.open ??
      items.filter((r) => r.status === 'open').length);
  const reviewingCount = hasPeriodFilter
    ? (periodSummary?.reviewing ??
      items.filter((r) => r.status === 'reviewing').length)
    : (reportStats?.reviewing ??
      periodSummary?.reviewing ??
      items.filter((r) => r.status === 'reviewing').length);
  const resolvedCount = hasPeriodFilter
    ? (periodSummary?.resolved ??
      items.filter((r) => r.status === 'resolved').length)
    : (reportStats?.resolved ??
      periodSummary?.resolved ??
      items.filter((r) => r.status === 'resolved').length);
  const dismissedCount = hasPeriodFilter
    ? (periodSummary?.dismissed ??
      items.filter((r) => r.status === 'dismissed').length)
    : (reportStats?.dismissed ??
      periodSummary?.dismissed ??
      items.filter((r) => r.status === 'dismissed').length);
  const pendingTotal = openCount + reviewingCount;
  const handledTotal = resolvedCount + dismissedCount;
  const resolutionRate =
    totalReports > 0 ? Math.round((handledTotal / totalReports) * 100) : 100;
  const highPriorityPending = items.filter(
    (r) =>
      (r.status === 'open' || r.status === 'reviewing') &&
      (r.aiTriage?.priority === 'urgent' || r.aiTriage?.priority === 'high'),
  ).length;

  return (
    <>
      <AdminPeriodBar
        ariaLabel="Lọc kỳ thống kê báo cáo vi phạm"
        preset={periodPreset}
        customFrom={customFrom}
        customTo={customTo}
        onChange={(nextPreset, nextFrom, nextTo) => {
          setPeriodPreset(nextPreset);
          setCustomFrom(nextFrom);
          setCustomTo(nextTo);
        }}
      />
      <div className="admin-metrics" aria-label="Thống kê báo cáo vi phạm">
        <article className="admin-metric">
          <div>
            <span>
              {hasPeriodFilter
                ? `Báo cáo · ${activePeriod.label}`
                : 'Tổng báo cáo'}
            </span>
            <span className="admin-metric-icon peach">
              <Flag size={19} aria-hidden="true" />
            </span>
          </div>
          <strong>{totalReports.toLocaleString('vi-VN')}</strong>
          <p>
            <span className="admin-neutral">
              {hasPeriodFilter ? activePeriod.label : 'Toàn hệ thống'}
            </span>{' '}
            <span>
              Tin:{' '}
              {hasPeriodFilter
                ? (periodSummary?.byTarget?.message ??
                  items.filter((r) => r.targetType === 'message').length)
                : (reportStats?.byTarget.message ??
                  periodSummary?.byTarget?.message ??
                  0)}{' '}
              · User:{' '}
              {hasPeriodFilter
                ? (periodSummary?.byTarget?.user ??
                  items.filter((r) => r.targetType === 'user').length)
                : (reportStats?.byTarget.user ??
                  periodSummary?.byTarget?.user ??
                  0)}{' '}
              · Ảnh:{' '}
              {hasPeriodFilter
                ? (periodSummary?.byTarget?.attachment ??
                  items.filter((r) => r.targetType === 'attachment').length)
                : (reportStats?.byTarget.attachment ??
                  periodSummary?.byTarget?.attachment ??
                  0)}
            </span>
          </p>
        </article>
        <article className="admin-metric">
          <div>
            <span>Cần kiểm duyệt</span>
            <span className="admin-metric-icon sand">
              <AlertTriangle size={19} aria-hidden="true" />
            </span>
          </div>
          <strong>{String(pendingTotal).padStart(2, '0')}</strong>
          <p>
            <span
              className={pendingTotal > 0 ? 'admin-warning' : 'admin-positive'}
            >
              {openCount} chờ xử lý
            </span>{' '}
            <span>· {reviewingCount} đang xem xét</span>
          </p>
        </article>
        <article className="admin-metric">
          <div>
            <span>Đã hoàn tất xử lý</span>
            <span className="admin-metric-icon sage">
              <CheckCircle2 size={19} aria-hidden="true" />
            </span>
          </div>
          <strong>{handledTotal.toLocaleString('vi-VN')}</strong>
          <p>
            <span className="admin-positive">Tỷ lệ {resolutionRate}%</span>{' '}
            <span>
              {resolvedCount} đã xử lý · {dismissedCount} bác bỏ
            </span>
          </p>
        </article>
        <article className="admin-metric">
          <div>
            <span>Ưu tiên cao (AI Triage)</span>
            <span className="admin-metric-icon lilac">
              <Sparkles size={19} aria-hidden="true" />
            </span>
          </div>
          <strong>{String(highPriorityPending).padStart(2, '0')}</strong>
          <p>
            <span
              className={
                highPriorityPending > 0 ? 'admin-warning' : 'admin-positive'
              }
            >
              {highPriorityPending > 0
                ? 'Cần ưu tiên duyệt'
                : 'Không có ca khẩn cấp'}
            </span>{' '}
            <span>trong hàng đợi hiện tại</span>
          </p>
        </article>
      </div>
      <section className="admin-panel" aria-label="Hàng đợi kiểm duyệt báo cáo">
        <div className="admin-panel-heading">
          <div>
            <h2>
              Hàng đợi kiểm duyệt{' '}
              <span className="admin-total">{pending} chờ xử lý</span>
            </h2>
            <p>
              {user
                ? 'Xác minh hồ sơ & bằng chứng snapshot, khóa tài khoản vi phạm hoặc thu hồi nội dung ngay tại chỗ.'
                : 'Đăng nhập bằng tài khoản quản trị viên để xem báo cáo thật.'}
            </p>
          </div>
          <div className="admin-heading-actions">
            <button
              type="button"
              className="admin-button"
              disabled={!user || loading}
              onClick={() => void load(undefined, statusFilter, targetFilter)}
            >
              <RotateCw size={15} />
              Làm mới
            </button>
            <button
              type="button"
              className="admin-button"
              disabled={!filteredItems.length}
              onClick={() => exportReportsCsv(filteredItems)}
            >
              <ArrowDownToLine size={15} />
              Xuất báo cáo CSV
            </button>
            <button
              type="button"
              className="admin-button primary"
              disabled={!filteredItems.length}
              onClick={() => {
                const scopeParts: string[] = [];
                if (hasPeriodFilter) {
                  scopeParts.push(`Kỳ: ${activePeriod.label}`);
                }
                if (statusFilter) {
                  scopeParts.push(
                    `Trạng thái: ${statusTabs.find((t) => t.value === statusFilter)?.label ?? statusFilter}`,
                  );
                }
                if (targetFilter) {
                  scopeParts.push(
                    `Loại: ${types[targetFilter] ?? targetFilter}`,
                  );
                }
                if (searchTerm.trim()) {
                  scopeParts.push(`Tìm kiếm: "${searchTerm.trim()}"`);
                }
                const opened = printReportsListReport(filteredItems, {
                  exportedBy: {
                    displayName: user?.displayName,
                    email: user?.email,
                  },
                  scopeDescription: scopeParts.length
                    ? scopeParts.join(' · ')
                    : 'Tất cả báo cáo vi phạm',
                });
                if (!opened) {
                  setError(
                    'Trình duyệt đang chặn cửa sổ bật lên (popup). Hãy cho phép popup để mở trang In / Lưu PDF.',
                  );
                }
              }}
            >
              <Printer size={15} />
              Xuất báo cáo PDF / In
            </button>
          </div>
        </div>

        {user && (
          <div className="admin-report-toolbar">
            <div
              className="admin-pill-tabs"
              role="tablist"
              aria-label="Lọc theo trạng thái báo cáo"
            >
              {statusTabs.map((tab) => (
                <button
                  key={tab.value || 'all'}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === tab.value}
                  className={statusFilter === tab.value ? 'is-active' : ''}
                  onClick={() => setStatusFilter(tab.value)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="admin-report-filter-controls">
              <label className="admin-search admin-report-search">
                <Search size={16} />
                <span className="admin-sr">Tìm trong danh sách báo cáo</span>
                <input
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Tìm tên, email, lý do hoặc UUID…"
                />
              </label>
              <select
                aria-label="Lọc theo loại đối tượng báo cáo"
                value={targetFilter}
                onChange={(e) => setTargetFilter(e.target.value)}
              >
                <option value="">Tất cả loại đối tượng</option>
                <option value="user">Người dùng</option>
                <option value="message">Tin nhắn</option>
                <option value="attachment">Ảnh đính kèm</option>
                <option value="call">Cuộc gọi</option>
              </select>
              <select
                aria-label="Thứ tự ưu tiên hiển thị"
                value={sortMode}
                onChange={(e) =>
                  setSortMode(e.target.value as 'ai_priority' | 'newest')
                }
              >
                <option value="ai_priority">
                  Sắp xếp: Ưu tiên AI cao nhất
                </option>
                <option value="newest">Sắp xếp: Mới gửi gần nhất</option>
              </select>
            </div>
          </div>
        )}

        {notice && (
          <div className="admin-inline-alert success" role="status">
            <Check size={16} />
            <span>{notice}</span>
          </div>
        )}

        {error && (
          <div className="admin-inline-alert danger" role="alert">
            {error}
          </div>
        )}

        {!user ? (
          <div className="admin-empty">
            <ShieldCheck size={30} />
            <h3>Yêu cầu quyền Quản trị viên</h3>
            <p>
              Vui lòng đăng nhập tài khoản Admin để truy cập hàng đợi báo cáo.
            </p>
          </div>
        ) : loading && !items.length ? (
          <div className="admin-empty" role="status">
            <Flag size={28} />
            <h3>Đang tải danh sách báo cáo…</h3>
            <p>Đang tải dữ liệu kiểm duyệt mới nhất.</p>
          </div>
        ) : !loading && !error && !filteredItems.length ? (
          <div className="admin-empty">
            <ShieldCheck size={30} />
            <h3>Không có báo cáo vi phạm nào trong bộ lọc này</h3>
            <p>
              {searchTerm.trim()
                ? 'Không tìm thấy báo cáo khớp từ khóa. Hãy thử xóa bộ lọc tìm kiếm.'
                : 'Cộng đồng đang hoạt động an toàn. Bạn có thể chuyển tab trạng thái để tra cứu lịch sử xử lý trước đó.'}
            </p>
          </div>
        ) : (
          <div className="admin-report-list">
            {filteredItems.map((row) => (
              <article className="admin-report" key={row.id}>
                <div>
                  <div className="admin-report-top">
                    <small>
                      <span
                        className={`admin-report-type-badge type-${row.targetType}`}
                      >
                        {types[row.targetType] ?? row.targetType}
                      </span>{' '}
                      · {new Date(row.createdAt).toLocaleString('vi-VN')}
                    </small>
                    <div className="admin-report-badges">
                      {row.aiTriage && (
                        <span
                          className={`report-ai-priority-pill priority-${row.aiTriage.priority}`}
                          title={`AI chấm điểm ưu tiên: ${row.aiTriage.score}/100 (${row.aiTriage.categoryLabel})`}
                        >
                          <Sparkles size={11} aria-hidden="true" />
                          AI: {row.aiTriage.priorityLabel}
                        </span>
                      )}
                      <span className={`admin-status ${row.status}`}>
                        <i />
                        {statuses[row.status]}
                      </span>
                    </div>
                  </div>
                  <h3>{row.reason}</h3>

                  <ReportSubjectCard row={row} onInspectUser={onInspectUser} />

                  <div className="admin-report-meta">
                    <span>
                      <strong>Người báo cáo:</strong>{' '}
                      {row.reporterProfile ? (
                        <>
                          {onInspectUser ? (
                            <button
                              type="button"
                              className="report-meta-user-link"
                              onClick={() => onInspectUser(row.reporterId)}
                              title={`Xem hồ sơ ${row.reporterProfile.email}`}
                            >
                              {row.reporterProfile.displayName}
                            </button>
                          ) : (
                            <strong>{row.reporterProfile.displayName}</strong>
                          )}{' '}
                          <span className="report-meta-sub">
                            ({row.reporterProfile.email})
                          </span>
                        </>
                      ) : (
                        <code className="admin-uuid">{row.reporterId}</code>
                      )}
                    </span>
                    <span>
                      <strong>Mã báo cáo:</strong>{' '}
                      <code className="admin-uuid">{row.id}</code>
                    </span>
                    {row.targetType !== 'user' && (
                      <span>
                        <strong>Mã nội dung:</strong>{' '}
                        <code className="admin-uuid">{row.targetId}</code>
                      </span>
                    )}
                    {row.reviewerId && row.status === 'reviewing' && (
                      <span>
                        <strong>Đang xem xét:</strong>{' '}
                        {row.reviewerProfile
                          ? row.reviewerProfile.displayName
                          : row.reviewerId}
                      </span>
                    )}
                  </div>

                  <ReportEvidence row={row} />
                  <ReportReview
                    row={row}
                    userId={user.id}
                    onNotice={setNotice}
                    onAuditChanged={onAuditChanged}
                    onTriageUpdated={(reportId, triage) => {
                      setItems((prev) =>
                        prev.map((it) =>
                          it.id === reportId ? { ...it, aiTriage: triage } : it,
                        ),
                      );
                    }}
                    onDone={() => load(undefined, statusFilter, targetFilter)}
                  />
                </div>
              </article>
            ))}
          </div>
        )}

        {user && (items.length > 0 || cursor) && (
          <div className="admin-table-footer">
            <span>
              Đang hiển thị {filteredItems.length}
              {filteredItems.length !== items.length
                ? ` / ${items.length}`
                : ''}{' '}
              báo cáo · {pending} báo cáo đang chờ xử lý
            </span>
            {cursor && (
              <button
                type="button"
                className="admin-button"
                disabled={loading}
                onClick={() => void load(cursor, statusFilter, targetFilter)}
              >
                Xem thêm báo cáo
              </button>
            )}
          </div>
        )}
      </section>
    </>
  );
}
