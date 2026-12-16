import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Flag, ImagePlus, Trash2, X } from 'lucide-react';
import * as api from '../../lib/api';
import {
  classifyChatUpload,
  extractPastedFiles,
  MAX_CHAT_FILE_BYTES,
  prepareChatUploadFile,
} from '../chat/image-upload';
import './reports.css';

export interface ReportTarget {
  targetType: 'user' | 'message' | 'call' | 'attachment';
  targetId: string;
  label: string;
}

export function reportError(error: unknown) {
  if (error instanceof api.ApiError) {
    const messages: Record<string, string> = {
      REPORT_TARGET_UNAVAILABLE:
        'Nội dung không còn khả dụng hoặc bạn không có quyền xem.',
      REPORT_SELF: 'Bạn không thể báo cáo chính mình.',
      REPORT_RATE_LIMIT:
        'Bạn đã gửi nhiều báo cáo. Vui lòng thử lại sau một giờ.',
      ADMIN_REQUIRED: 'Chỉ quản trị viên được xem hàng đợi báo cáo.',
      REPORT_SELF_REVIEW: 'Bạn không thể xử lý báo cáo do chính mình gửi.',
      REPORT_CLOSED: 'Báo cáo đã được xử lý. Hãy tải lại danh sách.',
      REPORT_ASSIGNED: 'Một quản trị viên khác đang xử lý báo cáo này.',
      ADMIN_ACCOUNT_PROTECTED:
        'Không thể khóa hoặc xóa mềm tài khoản Quản trị viên.',
      USER_UNAVAILABLE:
        'Tài khoản người dùng đã bị xóa mềm hoặc không còn khả dụng.',
      USER_NOT_FOUND: 'Không tìm thấy tài khoản người dùng này.',
      INVALID_IMAGE:
        'Ảnh bằng chứng không hợp lệ. Vui lòng chọn ảnh PNG, JPG hoặc WebP.',
      FILE_TOO_LARGE: 'Ảnh bằng chứng vượt quá dung lượng tối đa 10 MB.',
    };
    if (messages[error.code]) return messages[error.code];
  }
  return api.errorMessage(error);
}

export function ReportDialog({
  target,
  onClose,
}: {
  target: ReportTarget;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState('');
  const [detail, setDetail] = useState('');
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [evidencePreview, setEvidencePreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const closeAfterSuccess = useEffectEvent(onClose);

  useEffect(() => {
    if (!success) return;
    const timer = window.setTimeout(() => closeAfterSuccess(), 3500);
    return () => window.clearTimeout(timer);
  }, [success]);

  useEffect(() => {
    if (!evidenceFile) {
      setEvidencePreview('');
      return;
    }
    const url = URL.createObjectURL(evidenceFile);
    setEvidencePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [evidenceFile]);

  const lock = useRef(false);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  function pickEvidence(file: File | undefined | null) {
    if (!file) return;
    if (classifyChatUpload(file) !== 'image') {
      setError('Chỉ hỗ trợ đính kèm tệp hình ảnh (PNG, JPG, WebP, BMP).');
      return;
    }
    if (file.size > 30 * 1024 * 1024) {
      setError('Ảnh gốc quá lớn (tối đa 30 MB).');
      return;
    }
    setError('');
    setEvidenceFile(file);
  }

  function handlePaste(event: React.ClipboardEvent) {
    const pasted = extractPastedFiles(event.clipboardData);
    const firstImg = pasted.find((f) => classifyChatUpload(f) === 'image');
    if (firstImg) {
      event.preventDefault();
      pickEvidence(firstImg);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (lock.current) return;
    const reason = [category, detail.trim()].filter(Boolean).join(': ');
    if (!category || (category === 'Khác' && detail.trim().length < 3)) {
      setError('Chọn lý do; nếu chọn Khác, hãy mô tả ít nhất 3 ký tự.');
      return;
    }
    if (reason.length > 2000) {
      setError('Nội dung báo cáo tối đa 2.000 ký tự.');
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await api.authenticated<{
        report: { id: string; status: string };
        duplicate: boolean;
      }>('/reports', {
        targetType: target.targetType,
        targetId: target.targetId,
        reason,
      });

      if (evidenceFile && result.report?.id) {
        const prepared = await prepareChatUploadFile(evidenceFile);
        if (prepared.type !== 'image') {
          throw new api.ApiError(400, 'INVALID_IMAGE');
        }
        if (prepared.file.size > MAX_CHAT_FILE_BYTES) {
          throw new api.ApiError(413, 'FILE_TOO_LARGE');
        }
        await api.uploadReportEvidence(result.report.id, prepared.file);
      }

      setSuccess(
        result.duplicate
          ? evidenceFile
            ? 'Đã bổ sung ảnh bằng chứng vào báo cáo đang chờ quản trị viên xử lý.'
            : 'Bạn đã báo cáo nội dung này. Quản trị viên đang chờ xử lý.'
          : 'Đã gửi báo cáo kèm bằng chứng đến quản trị viên. Cảm ơn bạn đã phản ánh.',
      );
    } catch (cause) {
      setError(reportError(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return createPortal(
    <dialog
      className="report-dialog"
      ref={dialog}
      aria-labelledby="report-title"
      onPaste={handlePaste}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="report-heading">
        <h2 id="report-title">Báo cáo vi phạm</h2>
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          aria-label="Đóng báo cáo"
        >
          <X size={20} />
        </button>
      </div>
      <p className="report-target">{target.label}</p>
      {success ? (
        <>
          <p role="status">{success}</p>
          <button className="report-submit" onClick={onClose}>
            Đóng
          </button>
        </>
      ) : (
        <form onSubmit={(event) => void submit(event)}>
          <p>
            {target.targetType === 'user'
              ? 'Để bảo vệ quyền riêng tư, hệ thống không tự ý đọc lịch sử tin nhắn riêng tư. Hãy đính kèm ảnh chụp bằng chứng (nếu có) để Quản trị viên xác minh.'
              : 'Quản trị viên sẽ chỉ xem đúng nội dung bạn báo cáo để xác minh. Gửi báo cáo không tự động xóa nội dung hay khóa tài khoản.'}
          </p>
          <label htmlFor="report-category">Lý do báo cáo</label>
          <select
            id="report-category"
            required
            value={category}
            disabled={busy}
            onChange={(event) => setCategory(event.target.value)}
          >
            <option value="">Chọn lý do</option>
            {[
              'Spam hoặc quảng cáo',
              'Quấy rối hoặc xúc phạm',
              'Lừa đảo hoặc giả mạo',
              'Nội dung không phù hợp',
              'Đe dọa hoặc bạo lực',
              'Khác',
            ].map((reason) => (
              <option key={reason}>{reason}</option>
            ))}
          </select>
          <label htmlFor="report-detail">
            Mô tả sự việc {category === 'Khác' ? '(bắt buộc)' : '(khuyên dùng)'}
          </label>
          <textarea
            id="report-detail"
            rows={3}
            maxLength={1900}
            required={category === 'Khác'}
            disabled={busy}
            value={detail}
            onChange={(event) => setDetail(event.target.value)}
            placeholder="Mô tả cụ thể hành vi vi phạm để quản trị viên đối chiếu bằng chứng…"
          />
          <small>{detail.length}/1.900 ký tự</small>

          <label>Ảnh bằng chứng (tùy chọn)</label>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/bmp"
            hidden
            disabled={busy}
            onChange={(e) => {
              pickEvidence(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          {!evidenceFile ? (
            <button
              type="button"
              className="report-upload-box"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus size={18} />
              <span>Tải ảnh chụp màn hình lên</span>
            </button>
          ) : (
            <div className="report-upload-preview">
              {evidencePreview && (
                <img src={evidencePreview} alt="Ảnh bằng chứng đính kèm" />
              )}
              <div className="report-upload-meta">
                <strong>{evidenceFile.name}</strong>
                <small>
                  {Math.max(1, Math.round(evidenceFile.size / 1024))} KB
                </small>
              </div>
              <button
                type="button"
                className="report-upload-remove"
                disabled={busy}
                onClick={() => setEvidenceFile(null)}
                aria-label="Gỡ ảnh bằng chứng"
              >
                <Trash2 size={16} />
              </button>
            </div>
          )}

          {error && (
            <p className="report-error" role="alert">
              {error}
            </p>
          )}
          <div className="report-footer">
            <button type="button" disabled={busy} onClick={onClose}>
              Hủy
            </button>
            <button className="report-submit" disabled={busy || !category}>
              {busy ? 'Đang gửi…' : 'Gửi báo cáo'}
            </button>
          </div>
        </form>
      )}
    </dialog>,
    document.body,
  );
}

export function ReportButton({
  target,
  compact = false,
}: {
  target: ReportTarget;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={`report-trigger${compact ? ' is-compact' : ''}`}
        title={target.label}
        data-tooltip={compact ? target.label : undefined}
        aria-label={target.label}
        onClick={() => setOpen(true)}
      >
        <Flag size={15} aria-hidden="true" />
        {!compact && <span>Báo cáo</span>}
      </button>
      {open && <ReportDialog target={target} onClose={() => setOpen(false)} />}
    </>
  );
}
