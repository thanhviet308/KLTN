import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Clock,
  Maximize2,
  Power,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import * as api from '../../lib/api';
import { formatReceptionistReply } from '../../lib/chat-model';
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
  aiEnabled?: boolean;
  businessName?: string;
  knowledgeBase?: string;
  eligible: boolean;
}

const SAMPLE_KNOWLEDGE = `- Dịch vụ & Bảng giá: Gói Cơ bản 199.000đ, Gói Cao cấp 399.000đ (giảm 10% cho nhóm từ 3 người).
- Địa chỉ: 120 Nguyễn Văn Cừ, Quận 5, TP.HCM.
- Giao hàng: Miễn phí giao nội thành cho đơn từ 300.000đ, nhận hàng trong 2 giờ.
- Bảo hành & Đổi trả: Hỗ trợ đổi trả miễn phí trong 7 ngày nếu có lỗi kỹ thuật.`;

function parseMinutes(hhmm: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function checkOutsideNow(startTime: string, endTime: string, now: Date) {
  const start = parseMinutes(startTime);
  const end = parseMinutes(endTime);
  if (start === null || end === null || start === end) return null;
  const cur = now.getHours() * 60 + now.getMinutes();
  return start < end ? cur < start || cur >= end : cur >= end && cur < start;
}

function KnowledgeBaseEditor({
  value,
  onChange,
  disabled,
  onSample,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  onSample: () => void;
}) {
  const editor = useRef<HTMLDialogElement>(null);
  const compact = useRef<HTMLTextAreaElement>(null);
  const expanded = useRef<HTMLTextAreaElement>(null);
  const field = {
    'aria-label': 'Kiến thức cửa hàng',
    value,
    maxLength: 3000,
    disabled,
    placeholder:
      'Nhập dịch vụ, bảng giá, địa chỉ, chính sách giao hàng/đổi trả…',
    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
      onChange(e.target.value),
  };

  function expand() {
    const source = compact.current;
    const target = expanded.current;
    if (!source || !target) return;
    editor.current?.showModal();
    target.focus();
    target.setSelectionRange(source.selectionStart, source.selectionEnd);
  }

  function collapse() {
    const source = expanded.current;
    if (source) {
      compact.current?.setSelectionRange(
        source.selectionStart,
        source.selectionEnd,
      );
    }
    editor.current?.close();
  }

  return (
    <div className="business-autoreply-field">
      <div className="business-kb-label-row">
        <span className="business-autoreply-label">
          Kiến thức cửa hàng ({value.length}/{field.maxLength})
        </span>
        <div className="business-kb-actions">
          <button
            type="button"
            className="business-kb-sample-btn"
            disabled={disabled}
            onClick={onSample}
          >
            Điền mẫu
          </button>
          <button
            type="button"
            className="business-kb-sample-btn"
            disabled={disabled}
            aria-haspopup="dialog"
            onClick={expand}
          >
            <Maximize2 size={13} aria-hidden="true" /> Mở rộng
          </button>
        </div>
      </div>
      <textarea
        {...field}
        ref={compact}
        rows={5}
        className="business-kb-input"
      />
      <small className="business-kb-hint">
        Lễ tân AI lấy giờ mở cửa từ lịch bạn đặt phía trên. Bạn không cần nhập
        lại giờ ở đây.
      </small>
      <dialog
        ref={editor}
        className="autoreply-dialog business-kb-editor"
        aria-label="Soạn kiến thức cửa hàng"
        onCancel={(e) => {
          e.stopPropagation();
          e.preventDefault();
          collapse();
        }}
        onClose={(e) => e.stopPropagation()}
      >
        <div className="autoreply-dialog-head">
          <div className="autoreply-dialog-title">
            <h2>Kiến thức cửa hàng</h2>
          </div>
          <button
            type="button"
            className="autoreply-close-btn"
            aria-label="Thu gọn"
            onClick={collapse}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <textarea {...field} ref={expanded} />
        <div className="autoreply-dialog-footer">
          <div className="business-kb-hint">
            <strong>
              {value.length}/{field.maxLength} ký tự
            </strong>
            <div>Quay lại phần cài đặt để lưu thay đổi.</div>
          </div>
          <button
            type="button"
            className="autoreply-save-btn"
            onClick={collapse}
          >
            Xong
          </button>
        </div>
      </dialog>
    </div>
  );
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
  const [aiEnabled, setAiEnabled] = useState(false);
  const [businessName, setBusinessName] = useState('');
  const [knowledgeBase, setKnowledgeBase] = useState('');
  const [testQuestion, setTestQuestion] = useState(
    'Shop ơi cho mình hỏi bảng giá và chính sách giao hàng với ạ?',
  );
  const [testingAi, setTestingAi] = useState(false);
  const [preview, setPreview] = useState<{
    startTime: string;
    endTime: string;
    reply: string;
  } | null>(null);
  const previewReply =
    preview?.startTime === startTime && preview.endTime === endTime
      ? preview.reply
      : '';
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
      setAiEnabled(Boolean(cfg.aiEnabled));
      setBusinessName(cfg.businessName ?? '');
      setKnowledgeBase(cfg.knowledgeBase ?? '');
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

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setTimeout(
      () => setNow(new Date()),
      60_000 - (now.getTime() % 60_000),
    );
    return () => window.clearTimeout(timer);
  }, [now]);
  const outsideNow = checkOutsideNow(startTime, endTime, now);

  async function save(nextEnabled: boolean, closeAfterSave = false) {
    const trimmedKnowledgeBase = knowledgeBase.trim();
    if (nextEnabled && aiEnabled && trimmedKnowledgeBase.length < 10) {
      setError(
        'Vui lòng nhập thông tin dịch vụ, bảng giá hoặc câu hỏi thường gặp (tối thiểu 10 ký tự) khi bật Lễ tân AI.',
      );
      return;
    }
    const effectiveAiEnabled = aiEnabled && trimmedKnowledgeBase.length >= 10;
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
          aiEnabled: effectiveAiEnabled,
          businessName: businessName.trim(),
          knowledgeBase: trimmedKnowledgeBase,
        },
        'PUT',
      );
      setEnabled(res.autoReply.enabled);
      setMode(res.autoReply.mode);
      setStartTime(res.autoReply.startTime);
      setEndTime(res.autoReply.endTime);
      setCooldownHours(res.autoReply.cooldownHours);
      setBody(res.autoReply.body);
      setAiEnabled(Boolean(res.autoReply.aiEnabled));
      setBusinessName(res.autoReply.businessName ?? '');
      setKnowledgeBase(res.autoReply.knowledgeBase ?? '');
      onStatusChange?.(res.autoReply.enabled);
      if (closeAfterSave) {
        closeDialog();
        return;
      }
      setSavedNotice(
        res.autoReply.enabled
          ? res.autoReply.aiEnabled
            ? 'Đã bật Lễ tân AI theo lịch đã chọn.'
            : 'Đã bật phản hồi tự động.'
          : 'Đã lưu (trạng thái đang tắt).',
      );
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  async function runPreview() {
    if (!testQuestion.trim() || testingAi) return;
    if (knowledgeBase.trim().length < 10) {
      setError(
        'Hãy nhập kiến thức cửa hàng hoặc bấm “Điền mẫu” trước khi hỏi thử.',
      );
      return;
    }
    setTestingAi(true);
    setError('');
    try {
      const res = await api.authenticated<{
        reply: string;
        aiGenerated: boolean;
      }>('/business/auto-reply/preview', {
        question: testQuestion.trim(),
        businessName: businessName.trim(),
        knowledgeBase: knowledgeBase.trim(),
        body: body.trim(),
        startTime,
        endTime,
        timezoneOffset: -new Date().getTimezoneOffset(),
        mode,
      });
      setPreview({
        startTime,
        endTime,
        reply: res.aiGenerated ? formatReceptionistReply(res.reply) : res.reply,
      });
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setTestingAi(false);
    }
  }

  return createPortal(
    <dialog
      ref={dialogRef}
      className="autoreply-dialog"
      aria-label="Phản hồi tự động & Lễ tân AI"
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
            {aiEnabled ? <Sparkles size={18} /> : <Clock size={18} />}
          </span>
          <div>
            <h2>Phản hồi tự động &amp; Lễ tân AI</h2>
            <p>
              Tự động tư vấn tin nhắn riêng (1-1) theo lịch trực và tri thức cửa
              hàng
            </p>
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
          <strong>Phản hồi tự động</strong>
          <span>
            {loading
              ? 'Đang tải cài đặt…'
              : enabled
                ? 'Chỉ áp dụng cho bạn bè và cuộc trò chuyện riêng đã chấp nhận.'
                : 'Bật công tắc này để trả lời tin nhắn riêng theo lịch.'}
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-label="Phản hồi tự động"
          aria-checked={enabled}
          disabled={loading || saving}
          className={`business-autoreply-switch ${enabled ? 'is-on' : ''}`}
          onClick={() => void save(!enabled)}
        >
          <Power size={14} aria-hidden="true" />
          <span>{enabled ? 'Đang bật' : 'Đang tắt'}</span>
        </button>
      </div>

      <div className="autoreply-dialog-body">
        <div className="business-autoreply-field">
          <span className="business-autoreply-label">
            Phương thức phản hồi khách hàng
          </span>
          <div
            className="business-autoreply-modes"
            role="radiogroup"
            aria-label="Phương thức phản hồi"
          >
            <button
              type="button"
              role="radio"
              aria-checked={aiEnabled}
              disabled={loading || saving}
              className={`business-mode-chip is-ai-chip ${aiEnabled ? 'is-active' : ''}`}
              onClick={() => setAiEnabled(true)}
            >
              <strong>
                <Sparkles size={14} aria-hidden="true" /> Lễ tân AI
              </strong>
              <small>Tự trả lời đúng câu hỏi theo bảng giá &amp; dịch vụ</small>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={!aiEnabled}
              disabled={loading || saving}
              className={`business-mode-chip ${!aiEnabled ? 'is-active' : ''}`}
              onClick={() => setAiEnabled(false)}
            >
              <strong>Tin nhắn mẫu cố định</strong>
              <small>Gửi 1 câu thông báo vắng mặt</small>
            </button>
          </div>
        </div>

        <div className="business-autoreply-field">
          <span className="business-autoreply-label">Khi nào tự phản hồi?</span>
          <div
            className="business-autoreply-modes"
            role="radiogroup"
            aria-label="Chế độ thời gian phản hồi"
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
              <small>Tự trực thay bạn ngoài giờ đặt</small>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'always'}
              disabled={loading || saving}
              className={`business-mode-chip ${mode === 'always' ? 'is-active' : ''}`}
              onClick={() => setMode('always')}
            >
              <strong>Cả ngày (24/7)</strong>
              <small>Tư vấn tự động ngay mọi lúc</small>
            </button>
          </div>
        </div>

        {(mode === 'outside_hours' || aiEnabled) && (
          <div className="business-hours-row">
            <label>
              <span>Giờ mở cửa</span>
              <input
                type="time"
                value={startTime}
                disabled={loading || saving}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </label>
            <label>
              <span>Giờ đóng cửa</span>
              <input
                type="time"
                value={endTime}
                disabled={loading || saving}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </label>
            {!loading && outsideNow !== null && (
              <p className="business-hours-status" role="status">
                <strong>
                  {outsideNow ? 'Ngoài giờ làm việc' : 'Trong giờ làm việc'}
                </strong>
                {!enabled && '. Phản hồi tự động đang tắt.'}
                {enabled &&
                  mode === 'outside_hours' &&
                  !outsideNow &&
                  '. Tạm dừng phản hồi tự động.'}
                {enabled &&
                  mode === 'always' &&
                  '. Lễ tân AI vẫn trả lời cả ngày.'}
              </p>
            )}
          </div>
        )}

        {aiEnabled ? (
          <div className="business-ai-receptionist-box">
            <label className="business-autoreply-field">
              <span className="business-autoreply-label">
                Tên cửa hàng / Thương hiệu ({businessName.length}/120)
              </span>
              <input
                type="text"
                maxLength={120}
                disabled={loading || saving}
                value={businessName}
                placeholder="Ví dụ: Tiệm Cà Phê Mộc, Studio Bình Minh…"
                onChange={(e) => setBusinessName(e.target.value)}
              />
            </label>

            <KnowledgeBaseEditor
              value={knowledgeBase}
              onChange={setKnowledgeBase}
              disabled={loading || saving}
              onSample={() => {
                if (!businessName.trim()) setBusinessName('PingPong Studio');
                setKnowledgeBase(SAMPLE_KNOWLEDGE);
                setError('');
              }}
            />

            <div className="business-ai-sandbox">
              <span className="business-autoreply-label">
                Hỏi thử Lễ tân AI ngay tại đây
              </span>
              <div className="business-ai-sandbox-row">
                <input
                  type="text"
                  maxLength={300}
                  disabled={testingAi || loading}
                  value={testQuestion}
                  placeholder="Nhập câu hỏi đóng vai khách hàng…"
                  onChange={(e) => setTestQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void runPreview();
                    }
                  }}
                />
                <button
                  type="button"
                  className="autoreply-save-btn is-compact"
                  disabled={testingAi || !testQuestion.trim()}
                  onClick={() => void runPreview()}
                >
                  <Send size={13} aria-hidden="true" />
                  {testingAi ? 'Đang trả lời…' : 'Hỏi thử'}
                </button>
              </div>
              {previewReply && (
                <div className="business-autoreply-preview">
                  <span className="business-autoreply-preview-tag">
                    <Sparkles size={12} aria-hidden="true" /> Phản hồi mẫu từ Lễ
                    tân AI
                  </span>
                  <p>{previewReply}</p>
                </div>
              )}
            </div>
          </div>
        ) : (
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
        )}

        <label className="business-autoreply-field">
          <span className="business-autoreply-label">
            {aiEnabled
              ? `Lời chào / Phản hồi dự phòng khi ngoài danh mục (${body.length}/500)`
              : `Lời nhắn tự động (${body.length}/500)`}
          </span>
          <textarea
            className="business-autoreply-message"
            rows={7}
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
          {saving
            ? 'Đang lưu…'
            : enabled || loading
              ? 'Lưu cài đặt'
              : 'Lưu mà không bật'}
        </button>
      </div>
    </dialog>,
    document.body,
  );
}
