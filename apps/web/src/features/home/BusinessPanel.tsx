import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  MessageCircle,
  QrCode,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import * as api from '../../lib/api';
import {
  formatOrderCountdown,
  formatVnd,
  planLabel,
  tierLabel,
  useBusinessCheckout,
  type BusinessBilling,
  type BusinessCheckoutSignal,
  type BusinessTier,
} from '@chat/contracts';
import './business-panel.css';

const freeFeatures = [
  'Nhóm tối đa 100 thành viên',
  'Gửi tệp tối đa 10 MB',
  '3 mẫu tin nhắn nhanh',
  '6 nền đoạn chat cơ bản',
];

const liteFeatures = [
  '1 cộng đồng (tối đa 1.000 người)',
  'Gửi tệp lớn tới 25 MB',
  '15 mẫu tin nhắn nhanh',
];

const proFeatures = [
  '5 cộng đồng (1.000 người / nhóm)',
  'Phản hồi tự động ngoài giờ',
  'Gửi tệp lớn tới 50 MB',
  '50 mẫu tin nhắn nhanh',
  '3 nền đoạn chat độc quyền',
];

export function BusinessPanel({
  user,
  signal,
  onBack,
  onOpenAutoReply,
  onPaid,
}: {
  user: api.User;
  signal?: BusinessCheckoutSignal;
  onBack?: () => void;
  onOpenAutoReply?: () => void;
  onPaid?: (tier: BusinessTier | null) => void;
}) {
  const checkout = useBusinessCheckout(
    api.authenticated,
    api.errorMessage,
    signal,
  );
  const { status, order } = checkout;
  const [billing, setBilling] = useState<BusinessBilling>('yearly');
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const expiresMs = status?.expiresAt ? Date.parse(status.expiresAt) : NaN;
  const hasExpiry = Number.isFinite(expiresMs);
  const activeTier = status?.tier ?? null;
  const isActive = activeTier !== null && hasExpiry && expiresMs > Date.now();
  const formattedExpiry = hasExpiry
    ? new Date(expiresMs).toLocaleString('vi-VN')
    : '';
  const liteExpiresMs = status?.liteExpiresAt
    ? Date.parse(status.liteExpiresAt)
    : NaN;
  const deferredLiteExpiry =
    isActive &&
    activeTier === 'pro' &&
    Number.isFinite(liteExpiresMs) &&
    liteExpiresMs > expiresMs
      ? new Date(liteExpiresMs).toLocaleDateString('vi-VN')
      : '';

  useEffect(() => {
    if (!status) return;
    if (
      checkout.paid ||
      (status.tier === 'pro') !== Boolean(user.isBusiness) ||
      (status.tier ?? undefined) !== user.businessTier
    ) {
      onPaid?.(status.tier);
    }
  }, [checkout.paid, status, user.isBusiness, user.businessTier, onPaid]);

  async function copyValue(field: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((current) => (current === field ? null : current));
      }, 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  const litePlan = status?.plans.find(
    (plan) => plan.tier === 'lite' && plan.billing === billing,
  );
  const proPlan = status?.plans.find(
    (plan) => plan.tier === 'pro' && plan.billing === billing,
  );
  const liteMonthlyBase =
    status?.plans.find(
      (plan) => plan.tier === 'lite' && plan.billing === 'monthly',
    )?.amount ?? 29000;
  const proMonthlyBase =
    status?.plans.find(
      (plan) => plan.tier === 'pro' && plan.billing === 'monthly',
    )?.amount ?? 59000;

  return (
    <section className="business-panel" aria-label="PingPong Business">
      {onBack && (
        <div className="business-topbar">
          <button type="button" className="business-back-btn" onClick={onBack}>
            <ArrowLeft size={16} aria-hidden="true" />
            <span>Quay lại tài khoản</span>
          </button>
          <span className="business-topbar-trust">
            <QrCode size={14} aria-hidden="true" />
            Thanh toán VietQR · Không tự động trừ tiền
          </span>
        </div>
      )}

      <header className="business-hero">
        <span className="business-eyebrow">
          <Crown size={13} aria-hidden="true" />
          PingPong Business
        </span>
        <h1>Nâng tầm cộng đồng &amp; hiệu suất trò chuyện</h1>
        <p className="business-hero-subtitle">
          Mở rộng cộng đồng 1.000 thành viên, gửi tệp lớn, phản hồi tự động
          ngoài giờ và nhận diện Business Pro.
        </p>

        {!order && (
          <div
            className="business-billing-toggle-wrap"
            role="tablist"
            aria-label="Chọn chu kỳ thanh toán"
          >
            <div className="business-billing-toggle">
              <button
                type="button"
                role="tab"
                aria-selected={billing === 'yearly'}
                className={`business-billing-tab ${billing === 'yearly' ? 'is-selected' : ''}`}
                onClick={() => setBilling('yearly')}
              >
                <span>Thanh toán năm</span>
                <span className="business-discount-pill">Tiết kiệm 17%</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={billing === 'monthly'}
                className={`business-billing-tab ${billing === 'monthly' ? 'is-selected' : ''}`}
                onClick={() => setBilling('monthly')}
              >
                <span>Thanh toán tháng</span>
              </button>
            </div>
          </div>
        )}
      </header>

      {hasExpiry && (
        <div
          className={`business-banner ${isActive ? 'is-active' : 'is-expired'}`}
          role="status"
        >
          {isActive ? (
            <ShieldCheck
              size={19}
              className="business-banner-icon"
              aria-hidden="true"
            />
          ) : (
            <Clock
              size={19}
              className="business-banner-icon"
              aria-hidden="true"
            />
          )}
          <div className="business-banner-body">
            <strong>
              {isActive
                ? `Đang sử dụng ${tierLabel(activeTier)} · Hiệu lực đến ${formattedExpiry}`
                : `Gói Business đã hết hạn vào ${formattedExpiry}`}
            </strong>
            <span>
              {isActive
                ? `Cộng đồng: ${status?.communitiesUsed ?? 0}/${status?.communityLimit ?? 0} · Tệp tối đa: ${status?.maxFileMb ?? 10} MB · Tin nhắn nhanh: ${status?.quickReplyLimit ?? 3} mẫu.${deferredLiteExpiry ? ` Gói Lite còn dư được bảo lưu đến ${deferredLiteExpiry}.` : ''}`
                : 'Thành viên hiện có vẫn được giữ nguyên. Gia hạn để tiếp tục mời thêm trên 100 người.'}
            </span>
          </div>
          {isActive && activeTier === 'pro' && onOpenAutoReply && (
            <button
              type="button"
              className="business-banner-action"
              onClick={onOpenAutoReply}
            >
              Phản hồi tự động
            </button>
          )}
        </div>
      )}

      {checkout.paid && (
        <div className="business-banner is-success" role="status">
          <CheckCircle2
            size={19}
            className="business-banner-icon"
            aria-hidden="true"
          />
          <div className="business-banner-body">
            <strong>Thanh toán thành công — Đã kích hoạt đặc quyền!</strong>
            <span>
              Tài khoản của bạn đã được cập nhật gói PingPong Business ngay lập
              tức.
            </span>
          </div>
        </div>
      )}

      {checkout.error && (
        <div className="business-banner is-error" role="alert">
          <AlertCircle
            size={19}
            className="business-banner-icon"
            aria-hidden="true"
          />
          <div className="business-banner-body">
            <strong>Không thể kết nối cổng gói dịch vụ</strong>
            <span>{checkout.error}</span>
          </div>
          <button
            type="button"
            className="business-banner-action"
            onClick={checkout.retry}
          >
            Thử lại
          </button>
        </div>
      )}

      {!status && !checkout.error && (
        <div className="business-plans-grid" aria-busy="true" role="status">
          <div className="business-skeleton" />
          <div className="business-skeleton" />
          <div className="business-skeleton" />
        </div>
      )}

      {!order && status && (
        <>
          <div className="business-plans-grid">
            {/* Tier 0: Standard Free */}
            <article className="business-plan-card is-free">
              <div className="business-plan-top">
                <span className="business-tier-icon is-free" aria-hidden="true">
                  <MessageCircle size={18} />
                </span>
                {!isActive ? (
                  <span className="business-plan-badge is-active-tier">
                    Đang dùng
                  </span>
                ) : (
                  <span className="business-plan-badge is-subtle">
                    Mặc định
                  </span>
                )}
              </div>

              <div>
                <h2 className="business-plan-name">Tiêu chuẩn</h2>
                <p className="business-plan-desc">
                  Nhắn tin, gọi điện và chia sẻ tệp cho cá nhân &amp; nhóm nhỏ.
                </p>
              </div>

              <div className="business-price-block">
                <div className="business-plan-price-row">
                  <span className="business-plan-price">0đ</span>
                  <span className="business-plan-period">/ vĩnh viễn</span>
                </div>
                <p className="business-plan-subprice">
                  Miễn phí trọn đời cho mọi tài khoản PingPong
                </p>
              </div>

              <button
                type="button"
                className="business-plan-cta is-muted"
                disabled
              >
                {!isActive ? 'Gói hiện tại của bạn' : 'Đã bao gồm sẵn'}
              </button>

              <hr className="business-plan-divider" />

              <p className="business-feature-heading">Quyền lợi tiêu chuẩn:</p>
              <ul className="business-feature-list">
                {freeFeatures.map((feature) => (
                  <li key={feature}>
                    <Check
                      size={16}
                      className="business-feature-check is-muted"
                      aria-hidden="true"
                    />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </article>

            {/* Tier 1: Business Lite */}
            {litePlan && (
              <article
                className={`business-plan-card ${isActive && activeTier === 'lite' ? 'is-current' : ''}`}
              >
                <div className="business-plan-top">
                  <span
                    className="business-tier-icon is-lite"
                    aria-hidden="true"
                  >
                    <Zap size={18} />
                  </span>
                  {isActive && activeTier === 'lite' ? (
                    <span className="business-plan-badge is-active-tier">
                      Đang dùng
                    </span>
                  ) : (
                    <span className="business-plan-badge is-subtle">
                      Mở rộng nhóm
                    </span>
                  )}
                </div>

                <div>
                  <h2 className="business-plan-name">Business Lite</h2>
                  <p className="business-plan-desc">
                    Dành cho lớp học, câu lạc bộ cần mở rộng 1 cộng đồng lớn.
                  </p>
                </div>

                <div className="business-price-block">
                  <div className="business-plan-price-row">
                    <span className="business-plan-price">
                      {formatVnd(litePlan.amount)}
                    </span>
                    <span className="business-plan-period">
                      / {billing === 'yearly' ? 'năm' : '30 ngày'}
                    </span>
                  </div>
                  <p className="business-plan-subprice">
                    {billing === 'yearly' ? (
                      <>
                        <s>{formatVnd(liteMonthlyBase * 12)}</s> · Tiết kiệm{' '}
                        <strong>
                          {formatVnd(liteMonthlyBase * 12 - litePlan.amount)}
                        </strong>{' '}
                        (2 tháng miễn phí)
                      </>
                    ) : (
                      'Thanh toán linh hoạt 30 ngày · Gia hạn thủ công'
                    )}
                  </p>
                </div>

                <button
                  type="button"
                  className={`business-plan-cta ${isActive && activeTier === 'pro' ? 'is-muted' : 'is-secondary'}`}
                  disabled={checkout.busy || (isActive && activeTier === 'pro')}
                  onClick={() => void checkout.select(litePlan.id)}
                >
                  {isActive && activeTier === 'pro'
                    ? 'Đã bao gồm trong gói Pro'
                    : checkout.busy
                      ? 'Đang tạo mã QR…'
                      : isActive && activeTier === 'lite'
                        ? 'Gia hạn gói Lite'
                        : 'Chọn Business Lite'}
                </button>

                <hr className="business-plan-divider" />

                <p className="business-feature-heading">
                  Mọi quyền lợi Tiêu chuẩn, cộng thêm:
                </p>
                <ul className="business-feature-list">
                  {liteFeatures.map((feature) => (
                    <li key={feature}>
                      <Check
                        size={16}
                        className="business-feature-check"
                        aria-hidden="true"
                      />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </article>
            )}

            {/* Tier 2: Business Pro (Featured) */}
            {proPlan && (
              <article className="business-plan-card is-featured">
                <div className="business-featured-ribbon">
                  <Sparkles size={12} aria-hidden="true" />
                  <span>Phổ biến nhất · Đầy đủ đặc quyền</span>
                </div>

                <div className="business-plan-top">
                  <span
                    className="business-tier-icon is-pro"
                    aria-hidden="true"
                  >
                    <Crown size={18} />
                  </span>
                  {isActive && activeTier === 'pro' ? (
                    <span className="business-plan-badge is-active-tier">
                      Đang dùng
                    </span>
                  ) : (
                    <span className="business-plan-badge">Khuyên dùng</span>
                  )}
                </div>

                <div>
                  <h2 className="business-plan-name">Business Pro</h2>
                  <p className="business-plan-desc">
                    Trọn bộ đặc quyền cho công việc chuyên nghiệp &amp; nhiều
                    cộng đồng.
                  </p>
                </div>

                <div className="business-price-block">
                  <div className="business-plan-price-row">
                    <span className="business-plan-price">
                      {formatVnd(proPlan.amount)}
                    </span>
                    <span className="business-plan-period">
                      / {billing === 'yearly' ? 'năm' : '30 ngày'}
                    </span>
                  </div>
                  <p className="business-plan-subprice is-highlight">
                    {billing === 'yearly' ? (
                      <>
                        <s>{formatVnd(proMonthlyBase * 12)}</s> · Tiết kiệm{' '}
                        <strong>
                          {formatVnd(proMonthlyBase * 12 - proPlan.amount)}
                        </strong>{' '}
                        (2 tháng miễn phí)
                      </>
                    ) : (
                      'Mở khóa ngay huy hiệu, 5 cộng đồng & 3 nền độc quyền'
                    )}
                  </p>
                </div>

                <button
                  type="button"
                  className="business-plan-cta is-primary"
                  disabled={checkout.busy}
                  onClick={() => void checkout.select(proPlan.id)}
                >
                  {checkout.busy
                    ? 'Đang tạo mã QR…'
                    : isActive && activeTier === 'pro'
                      ? 'Gia hạn Business Pro'
                      : 'Nâng cấp Business Pro'}
                </button>

                <hr className="business-plan-divider" />

                <p className="business-feature-heading">
                  Mọi quyền lợi Lite, cộng thêm:
                </p>
                <ul className="business-feature-list">
                  <li>
                    <Check
                      size={16}
                      className="business-feature-check"
                      aria-hidden="true"
                    />
                    <span className="business-feature-badge-row">
                      <span>
                        Khung avatar ánh đồng &amp; vương miện góc phải
                      </span>
                    </span>
                  </li>
                  {proFeatures.map((feature) => (
                    <li key={feature}>
                      <Check
                        size={16}
                        className="business-feature-check"
                        aria-hidden="true"
                      />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </article>
            )}
          </div>
        </>
      )}

      {order && (
        <div className="business-checkout-wrap">
          <ol className="business-steps" aria-label="Tiến trình thanh toán">
            <li className="is-done">
              <span>1</span> Chọn gói dịch vụ
            </li>
            <li className="is-current" aria-current="step">
              <span>2</span> Quét mã VietQR
            </li>
            <li>
              <span>3</span> Tự động kích hoạt
            </li>
          </ol>

          <div className="business-checkout-card">
            <div className="business-qr-column">
              <div className="business-qr-frame">
                <img
                  width="210"
                  height="210"
                  alt="Mã QR thanh toán SePay"
                  src={order.qrUrl}
                />
              </div>
              <p className="business-qr-caption">
                Mở ứng dụng ngân hàng bất kỳ để quét mã VietQR
              </p>
              <div className="business-waiting-pill" role="status">
                <span className="business-waiting-dot" aria-hidden="true" />
                {checkout.remainingSeconds !== null
                  ? `Đang chờ xác nhận · Hết hạn sau ${formatOrderCountdown(checkout.remainingSeconds)}`
                  : 'Đang chờ xác nhận từ ngân hàng…'}
              </div>
            </div>

            <div className="business-transfer-column">
              <div className="business-transfer-heading">
                <span>
                  {order.planId
                    ? planLabel(order.planId)
                    : 'Thông tin chuyển khoản'}
                </span>
                <h3>{formatVnd(order.amount)}</h3>
              </div>

              <div className="business-transfer-rows">
                <div className="business-transfer-row">
                  <div className="business-transfer-meta">
                    <small>Ngân hàng thụ hưởng</small>
                    <strong>{order.bank}</strong>
                  </div>
                </div>

                <div className="business-transfer-row">
                  <div className="business-transfer-meta">
                    <small>Số tài khoản</small>
                    <strong>{order.account}</strong>
                  </div>
                  <button
                    type="button"
                    className="business-copy-btn"
                    onClick={() => void copyValue('account', order.account)}
                  >
                    {copiedField === 'account' ? (
                      <>
                        <Check size={14} aria-hidden="true" /> Đã sao chép
                      </>
                    ) : (
                      <>
                        <Copy size={14} aria-hidden="true" /> Sao chép
                      </>
                    )}
                  </button>
                </div>

                <div className="business-transfer-row">
                  <div className="business-transfer-meta">
                    <small>Số tiền chính xác</small>
                    <strong>{formatVnd(order.amount)}</strong>
                  </div>
                  <button
                    type="button"
                    className="business-copy-btn"
                    onClick={() =>
                      void copyValue('amount', String(order.amount))
                    }
                  >
                    {copiedField === 'amount' ? (
                      <>
                        <Check size={14} aria-hidden="true" /> Đã sao chép
                      </>
                    ) : (
                      <>
                        <Copy size={14} aria-hidden="true" /> Sao chép
                      </>
                    )}
                  </button>
                </div>

                <div className="business-transfer-row is-code">
                  <div className="business-transfer-meta">
                    <small>Nội dung chuyển khoản (bắt buộc giữ nguyên)</small>
                    <strong>{order.code}</strong>
                  </div>
                  <button
                    type="button"
                    className="business-copy-btn"
                    onClick={() => void copyValue('code', order.code)}
                  >
                    {copiedField === 'code' ? (
                      <>
                        <Check size={14} aria-hidden="true" /> Đã sao chép
                      </>
                    ) : (
                      <>
                        <Copy size={14} aria-hidden="true" /> Sao chép
                      </>
                    )}
                  </button>
                </div>
              </div>

              <p className="business-transfer-note">
                Hệ thống SePay tự động đối soát mã <code>{order.code}</code> và
                kích hoạt gói trong vài giây sau khi chuyển khoản thành công.
              </p>

              <div className="business-checkout-actions">
                <button
                  type="button"
                  className="business-back-btn"
                  onClick={checkout.back}
                >
                  <ArrowLeft size={15} aria-hidden="true" />
                  <span>Đổi sang gói khác</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
