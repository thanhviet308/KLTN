import { useState } from 'react';
import { ChevronDown, ShieldAlert } from 'lucide-react';
import type { ScamRiskInfo } from '../../lib/chat-model';

const SHORT_CATEGORY_LABELS: Record<string, string> = {
  otp_credential: 'Nguy cơ chiếm đoạt / Mã OTP',
  financial_scam: 'Dấu hiệu lừa đảo chuyển khoản',
  job_scam: 'Tuyển dụng / Hoa hồng đáng ngờ',
  phishing_link: 'Liên kết lạ / Giả mạo',
  spam_promo: 'Tin nhắn rác / Quảng cáo',
};

export function shortScamRiskLabel(spam?: ScamRiskInfo | null): string {
  if (spam?.category && SHORT_CATEGORY_LABELS[spam.category]) {
    return SHORT_CATEGORY_LABELS[spam.category]!;
  }
  return spam?.categoryLabel || 'Tin nhắn có dấu hiệu đáng ngờ';
}

export function SpamWarning({
  score,
  spam,
}: {
  score: number;
  spam?: ScamRiskInfo | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const effectiveScore = spam?.score ?? score;
  const risk = new Intl.NumberFormat('vi-VN', {
    style: 'percent',
    maximumFractionDigits: 0,
  }).format(effectiveScore);
  const shortTitle = shortScamRiskLabel(spam);
  const reasons = spam?.reasons?.filter(Boolean) ?? [];
  const tip =
    spam?.safetyTip ||
    'Không cung cấp mật khẩu, mã OTP hoặc chuyển tiền khi chưa xác minh người gửi.';

  return (
    <div
      className={`spam-warning${spam?.severity === 'high' ? ' is-high' : ''}${expanded ? ' is-expanded' : ''}`}
      role="status"
    >
      <button
        type="button"
        className="spam-warning-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <ShieldAlert size={13} aria-hidden="true" />
        <span className="spam-warning-label">Cảnh báo · {shortTitle}</span>
        <span className="spam-warning-more">
          {expanded ? 'Ẩn' : 'Xem thêm'}
          <ChevronDown
            size={12}
            className={`spam-warning-chevron${expanded ? ' is-open' : ''}`}
            aria-hidden="true"
          />
        </span>
      </button>
      {expanded && (
        <div className="spam-warning-details">
          <div className="spam-warning-meta">
            Lá chắn AI đánh giá mức rủi ro <strong>{risk}</strong>
          </div>
          {reasons.length > 0 && (
            <ul className="spam-warning-reasons">
              {reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
          <small className="spam-warning-tip">{tip}</small>
        </div>
      )}
    </div>
  );
}
