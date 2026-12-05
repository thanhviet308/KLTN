import { ShieldAlert } from 'lucide-react';
import type { ScamRiskInfo } from '../../lib/chat-model';

export function SpamWarning({
  score,
  spam,
}: {
  score: number;
  spam?: ScamRiskInfo | null;
}) {
  const effectiveScore = spam?.score ?? score;
  const risk = new Intl.NumberFormat('vi-VN', {
    style: 'percent',
    maximumFractionDigits: 0,
  }).format(effectiveScore);
  const title = spam?.categoryLabel || 'Tin nhắn có dấu hiệu đáng ngờ';
  const primaryReason = spam?.reasons?.[0];
  const tip =
    spam?.safetyTip ||
    'Không cung cấp mật khẩu, mã OTP hoặc chuyển tiền khi chưa xác minh người gửi.';

  return (
    <div
      className={`spam-warning${spam?.severity === 'high' ? ' is-high' : ''}`}
      role="status"
    >
      <ShieldAlert size={18} aria-hidden="true" />
      <span>
        <strong>
          Lá chắn AI · {title} <em>({risk})</em>
        </strong>
        {primaryReason && (
          <small className="spam-reason">{primaryReason}</small>
        )}
        <small>{tip}</small>
      </span>
    </div>
  );
}
