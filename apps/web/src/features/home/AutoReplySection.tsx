import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Clock, Power, X } from 'lucide-react';
import * as api from '../../lib/api';
import './business-panel.css';

type AutoReplyMode = 'always' | 'outside_hours';

interface AutoReplyView {
  enabled: boolean;
  mode: AutoReplyMode;
  startTime: string;
  endTime: string;
  timezoneOffset: number;
  cooldownHours: number;
  body: string;
  eligible: boolean;
}

function parseMinutes(hhmm: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function checkOutsideNow(startTime: string, endTime: string): boolean {
  const start = parseMinutes(startTime);
  const end = parseMinutes(endTime);
  if (start === null || end === null || start === end) return false;
  const now = new Date();
  const cur = now.getHours() * 60 + now.getMinutes();
  return start < end ? cur < start || cur >= end : cur >= end && cur < start;
}

export function AutoReplyDialog({
  onClose,
  onStatusChange,
}: {
  onClose: () => void;
  onStatusChange?: (enabled: boolean) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closingRef = useRef(false);
  const closeCbRef = useRef(onClose);
  closeCbRef.current = onClose;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [mode, setMode] = useState<AutoReplyMode>('outside_hours');
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('17:30');
  const [cooldownHours, setCooldownHours] = useState(6);
  const [body, setBody] = useState(
    'Xin chào! Hiện mình đang bận hoặc ngoài giờ làm việc, mình đã nhận được tin nhắn và sẽ phản hồi ngay khi quay lại nhé.',
  );
  const [savedNotice, setSavedNotice] = useState('');
  const [error, setError] = useState('');

  function closeDialog() {
    if (closingRef.current) return;
    closingRef.current = true;
    dialogRef.current?.close();
    closeCbRef.current();
  }

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    closingRef.current = false;
    dialog?.showModal();
    return () => {
      closingRef.current = true;
      dialog?.close();
      queueMicrotask(() => {
        if (previousFocus?.isConnected) {
          previousFocus.focus({ preventScroll: true });
        }
      });
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.authenticated<{ autoReply: AutoReplyView }>(
        '/business/auto-reply',
      );
      const cfg = res.autoReply;
      setEnabled(cfg.enabled);
      setMode(cfg.mode);
      setStartTime(cfg.startTime);
      setEndTime(cfg.endTime);
      setCooldownHours(cfg.cooldownHours);
      setBody(cfg.body);
      onStatusChange?.(cfg.enabled);
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    void load();
  }, [load]);

  const outsideNow = checkOutsideNow(startTime, endTime);

  async function save(nextEnabled = enabled, closeAfterSave = false) {
    setSaving(true);
    setError('');
    setSavedNotice('');
    try {
      const tzOffset = -new Date().getTimezoneOffset();
      const res = await api.authenticated<{ autoReply: AutoReplyView }>(
        '/business/auto-reply',
        {
          enabled: nextEnabled,
          mode,
          startTime,
          endTime,
          timezoneOffset: tzOffset,
          cooldownHours,
          body: body.trim(),
        },
        'PUT',
      );
      setEnabled(res.autoReply.enabled);
      setMode(res.autoReply.mode);
      setStartTime(res.autoReply.startTime);
      setEndTime(res.autoReply.endTime);
      setCooldownHours(res.autoReply.cooldownHours);
      setBody(res.autoReply.body);
      onStatusChange?.(res.autoReply.enabled);
      if (closeAfterSave) {
        closeDialog();
        return;
      }
      setSavedNotice(
        res.autoReply.enabled
          ? 'Đã bật phản hồi tự động.'
          : 'Đã lưu (trạng thái đang tắt).',
      );
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <dialog
      ref={dialogRef}
      className="autoreply-dialog"
      aria-label="Phản hồi tự động"
      onCancel={(e) => {
        e.preventDefault();
        closeDialog();
      }}
      onClose={closeDialog}
      onClick={(e) => {
        if (e.target === dialogRef.current) closeDialog();
      }}
    >
      <div className="autoreply-dialog-head">
        <div className="autoreply-dialog-title">
          <span className="autoreply-dialog-icon" aria-hidden="true">
            <Clock size={18} />
          </span>
          <div>
            <h2>Phản hồi tự động</h2>
            <p>Tự động trả lời tin nhắn riêng (1-1) khi bạn vắng mặt</p>
          </div>
        </div>
        <button
          type="button"
          className="autoreply-close-btn"
          aria-label="Đóng"
          onClick={closeDialog}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div className="autoreply-status-row">
        <div>
          <strong>Trạng thái kích hoạt</strong>
          <span>Không áp dụng cho nhóm chat để tránh làm phiền</span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          disabled={loading || saving}
          className={`business-autoreply-switch ${enabled ? 'is-on' : ''}`}
          onClick={() => {
            const next = !enabled;
            setEnabled(next);
            void save(next);
          }}
        >
          <Power size={14} aria-hidden="true" />
          <span>{enabled ? 'Đang bật' : 'Đang tắt'}</span>
        </button>
      </div>

      <div className="autoreply-dialog-body">
        <div className="business-autoreply-field">
          <span className="business-autoreply-label">Khi nào tự phản hồi?</span>
          <div
            className="business-autoreply-modes"
            role="radiogroup"
            aria-label="Chế độ phản hồi tự động"
          >
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'outside_hours'}
              disabled={loading || saving}
              className={`business-mode-chip ${mode === 'outside_hours' ? 'is-active' : ''}`}
              onClick={() => setMode('outside_hours')}
            >
              <strong>Ngoài giờ làm việc</strong>
              <small>Tự bật ngoài khung giờ đặt</small>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'always'}
              disabled={loading || saving}
              className={`business-mode-chip ${mode === 'always' ? 'is-active' : ''}`}
              onClick={() => setMode('always')}
            >
              <strong>Luôn bật (Đang bận)</strong>
              <small>Phản hồi ngay mọi lúc</small>
            </button>
          </div>
        </div>

        {mode === 'outside_hours' && (
          <div className="business-hours-row">
            <label>
              <span>Bắt đầu làm việc</span>
              <input
                type="time"
                value={startTime}
                disabled={loading || saving}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </label>
            <label>
              <span>Kết thúc làm việc</span>
              <input
                type="time"
                value={endTime}
                disabled={loading || saving}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </label>
            <p className="business-hours-status">
              Hiện tại:{' '}
              <strong>
                {outsideNow
                  ? 'Ngoài giờ làm việc (sẽ tự phản hồi)'
                  : 'Trong giờ làm việc (tạm nghỉ tự động)'}
              </strong>
            </p>
          </div>
        )}

        <label className="business-autoreply-field">
          <span className="business-autoreply-label">
            Giãn cách chống lặp trên mỗi người nhắn
          </span>
          <select
            value={cooldownHours}
            disabled={loading || saving}
            onChange={(e) => setCooldownHours(Number(e.target.value))}
          >
            <option value={1}>Tối đa 1 lần mỗi 1 giờ / người</option>
            <option value={6}>Tối đa 1 lần mỗi 6 giờ / người</option>
            <option value={12}>Tối đa 1 lần mỗi 12 giờ / người</option>
            <option value={24}>Tối đa 1 lần mỗi 24 giờ / người</option>
          </select>
        </label>

        <label className="business-autoreply-field">
          <span className="business-autoreply-label">
            Lời nhắn tự động ({body.length}/500)
          </span>
          <textarea
            rows={3}
            maxLength={500}
            disabled={loading || saving}
            value={body}
            placeholder="Nhập nội dung tin nhắn tự động…"
            onChange={(e) => setBody(e.target.value)}
          />
        </label>

        {error && (
          <p className="business-autoreply-feedback is-error" role="alert">
            {error}
          </p>
        )}
        {savedNotice && (
          <p className="business-autoreply-feedback is-ok" role="status">
            <Check size={14} aria-hidden="true" /> {savedNotice}
          </p>
        )}
      </div>

      <div className="autoreply-dialog-footer">
        <button
          type="button"
          className="autoreply-secondary-btn"
          onClick={closeDialog}
        >
          Đóng
        </button>
        <button
          type="button"
          className="autoreply-save-btn"
          disabled={loading || saving || !body.trim()}
          onClick={() => void save(enabled, true)}
        >
          {saving ? 'Đang lưu…' : 'Lưu cài đặt'}
        </button>
      </div>
    </dialog>,
    document.body,
  );
}
