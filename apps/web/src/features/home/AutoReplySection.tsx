import { useCallback, useEffect, useState } from 'react';
import { Check, Clock, Lock, Power } from 'lucide-react';
import * as api from '../../lib/api';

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

export function AutoReplySection({ isEligible }: { isEligible: boolean }) {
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
  const [eligible, setEligible] = useState(isEligible);
  const [savedNotice, setSavedNotice] = useState('');
  const [error, setError] = useState('');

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
      setEligible(cfg.eligible);
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, isEligible]);

  const canUse = eligible || isEligible;
  const outsideNow = checkOutsideNow(startTime, endTime);

  async function save(nextEnabled = enabled) {
    if (!canUse) return;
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
      setSavedNotice(
        res.autoReply.enabled
          ? 'Đã lưu & bật phản hồi tự động.'
          : 'Đã lưu cấu hình (trạng thái đang tắt).',
      );
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className="business-autoreply-card"
      aria-label="Thiết lập phản hồi tự động thông minh"
    >
      <div className="business-autoreply-head">
        <div>
          <span className="business-showcase-kicker">
            <Clock size={13} aria-hidden="true" />
            Đặc quyền Lite &amp; Pro · Smart Auto-Reply
          </span>
          <h3>Phản hồi tự động khi vắng mặt hoặc ngoài giờ làm việc</h3>
          <p>
            Khi có người nhắn tin riêng (1-1), hệ thống tự động gửi lời nhắn của
            bạn ngay cả khi đang offline — có chống lặp thông minh và không làm
            loãng nhóm chat.
          </p>
        </div>

        {canUse ? (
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
            <Power size={15} aria-hidden="true" />
            <span>{enabled ? 'Đang bật tự động' : 'Đang tắt'}</span>
          </button>
        ) : (
          <span className="business-autoreply-lock">
            <Lock size={14} aria-hidden="true" />
            Mở khóa từ gói Business Lite
          </span>
        )}
      </div>

      <div className="business-autoreply-grid">
        <div className="business-autoreply-controls">
          <div className="business-autoreply-field">
            <span className="business-autoreply-label">Chế độ kích hoạt</span>
            <div
              className="business-autoreply-modes"
              role="radiogroup"
              aria-label="Chế độ phản hồi tự động"
            >
              <button
                type="button"
                role="radio"
                aria-checked={mode === 'outside_hours'}
                disabled={!canUse || saving}
                className={`business-mode-chip ${mode === 'outside_hours' ? 'is-active' : ''}`}
                onClick={() => setMode('outside_hours')}
              >
                <strong>Ngoài giờ làm việc</strong>
                <small>Tự bật khi ngoài khung giờ đã đặt</small>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={mode === 'always'}
                disabled={!canUse || saving}
                className={`business-mode-chip ${mode === 'always' ? 'is-active' : ''}`}
                onClick={() => setMode('always')}
              >
                <strong>Luôn bật (Đang bận)</strong>
                <small>Phản hồi ngay mọi lúc (tiện thử nhanh)</small>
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
                  disabled={!canUse || saving}
                  onChange={(e) => setStartTime(e.target.value)}
                />
              </label>
              <label>
                <span>Kết thúc làm việc</span>
                <input
                  type="time"
                  value={endTime}
                  disabled={!canUse || saving}
                  onChange={(e) => setEndTime(e.target.value)}
                />
              </label>
              <p className="business-hours-status">
                Giờ hiện tại của bạn đang tính là:{' '}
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
              disabled={!canUse || saving}
              onChange={(e) => setCooldownHours(Number(e.target.value))}
            >
              <option value={1}>Tối đa 1 lần mỗi 1 giờ / người</option>
              <option value={6}>Tối đa 1 lần mỗi 6 giờ / người</option>
              <option value={12}>Tối đa 1 lần mỗi 12 giờ / người</option>
              <option value={24}>Tối đa 1 lần mỗi 24 giờ / người</option>
            </select>
          </label>
        </div>

        <div className="business-autoreply-message-col">
          <label className="business-autoreply-field">
            <span className="business-autoreply-label">
              Lời nhắn phản hồi tự động ({body.length}/500)
            </span>
            <textarea
              rows={3}
              maxLength={500}
              disabled={!canUse || saving}
              value={body}
              placeholder="Nhập nội dung tin nhắn tự động…"
              onChange={(e) => setBody(e.target.value)}
            />
          </label>

          <div className="business-autoreply-preview" aria-label="Xem trước">
            <span className="business-autoreply-preview-tag">
              <Clock size={11} aria-hidden="true" /> Phản hồi tự động · Business
            </span>
            <p>{body.trim() || 'Nội dung phản hồi sẽ hiển thị tại đây…'}</p>
          </div>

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

          <div className="business-autoreply-actions">
            <button
              type="button"
              className="business-plan-cta is-primary"
              disabled={!canUse || saving || !body.trim()}
              onClick={() => void save(enabled)}
            >
              {saving
                ? 'Đang lưu cài đặt…'
                : canUse
                  ? 'Lưu cài đặt phản hồi tự động'
                  : 'Nâng cấp gói Lite hoặc Pro để sử dụng'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
