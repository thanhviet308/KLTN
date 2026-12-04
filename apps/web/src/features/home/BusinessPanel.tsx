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
  Palette,
  QrCode,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import * as api from '../../lib/api';
import { Avatar } from '../../components/Avatar';
import { BusinessBadge } from '../../components/BusinessBadge';
import { AutoReplySection } from './AutoReplySection';
import {
  formatVnd,
  planLabel,
  tierLabel,
  useBusinessCheckout,
  type BusinessBilling,
  type BusinessTier,
} from '../../../../../packages/contracts/src/use-business-checkout';
import './business-panel.css';

const freeFeatures = [
  'Nhóm trò chuyện tối đa 100 thành viên',
  'Gửi tệp & tài liệu tối đa 10 MB / tệp',
  'Lưu tối đa 3 mẫu tin nhắn nhanh (/phím tắt)',
  '6 chủ đề nền đoạn chat tiêu chuẩn',
];

const liteFeatures = [
  'Sở hữu 1 cộng đồng quy mô tới 1.000 thành viên',
  'Phản hồi tự động thông minh ngoài giờ làm việc (1-1)',
  'Gửi tệp & tài liệu dung lượng lớn tới 25 MB / tệp',
  'Lưu tới 15 mẫu tin nhắn nhanh (/phím tắt) trong khung chat',
];

const proFeatures = [
  'Mở rộng đến 5 cộng đồng (1.000 thành viên / cộng đồng)',
  'Phản hồi tự động thông minh ngoài giờ & chế độ Đang bận',
  'Gửi tệp, báo cáo & tài liệu lớn tới 50 MB / tệp',
  'Lưu tới 50 mẫu tin nhắn nhanh (/phím tắt) chuẩn kinh doanh',
  '3 chủ đề nền đoạn chat độc quyền: Hổ phách, Cẩm thạch, Đêm sao',
];

const previewThemes = [
  { id: 'amber', label: 'Hổ phách' },
  { id: 'jade', label: 'Cẩm thạch' },
  { id: 'midnight', label: 'Đêm sao' },
] as const;

export function BusinessPanel({
  user,
  onBack,
  onPaid,
}: {
  user: api.User;
  onBack?: () => void;
  onPaid?: (tier: BusinessTier | null) => void;
}) {
  const checkout = useBusinessCheckout(api.authenticated, api.errorMessage);
  const { status, order } = checkout;
  const [billing, setBilling] = useState<BusinessBilling>('yearly');
  const [previewTheme, setPreviewTheme] =
    useState<(typeof previewThemes)[number]['id']>('amber');
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const expiresMs = status?.expiresAt ? Date.parse(status.expiresAt) : NaN;
  const hasExpiry = Number.isFinite(expiresMs);
  const activeTier = status?.tier ?? null;
  const isActive = activeTier !== null && hasExpiry && expiresMs > Date.now();
  const formattedExpiry = hasExpiry
    ? new Date(expiresMs).toLocaleString('vi-VN')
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
          Chọn gói phù hợp để mở rộng cộng đồng 1.000 thành viên, gửi tệp lớn
          tới 50 MB, lưu 50 mẫu tin nhắn nhanh và khẳng định dấu ấn riêng với
          nhận diện Business Pro.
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
                ? `Cộng đồng: ${status?.communitiesUsed ?? 0}/${status?.communityLimit ?? 0} · Tệp tối đa: ${status?.maxFileMb ?? 10} MB · Tin nhắn nhanh: ${status?.quickReplyLimit ?? 3} mẫu.${activeTier === 'lite' ? ' Nâng cấp lên Pro bất cứ lúc nào để mở 5 cộng đồng, tệp 50 MB, 50 mẫu câu, huy hiệu và 3 nền độc quyền.' : ' Gia hạn trước hạn sẽ được tự động cộng dồn số ngày.'}`
                : 'Toàn bộ thành viên hiện có trong cộng đồng vẫn được giữ nguyên. Gia hạn để tiếp tục mời thêm thành viên trên mốc 100 người.'}
            </span>
          </div>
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
                  Trải nghiệm nhắn tin, gọi điện và chia sẻ tệp cơ bản cho cá
                  nhân &amp; nhóm nhỏ.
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
                    Giải pháp gọn nhẹ cho lớp học, câu lạc bộ cần 1 cộng đồng
                    lớn, tệp 25 MB và 15 mẫu câu nhanh.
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
                  className="business-plan-cta is-secondary"
                  disabled={checkout.busy}
                  onClick={() => void checkout.select(litePlan.id)}
                >
                  {checkout.busy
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
                    Trọn bộ đặc quyền cho công việc chuyên nghiệp: 5 cộng đồng,
                    tệp 50 MB, 50 mẫu câu nhanh &amp; nhận diện Pro.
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
                      <span>Khung avatar ánh đồng &amp; huy hiệu</span>
                      <BusinessBadge compact />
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

          {/* Smart Auto-Reply Configuration */}
          <AutoReplySection isEligible={isActive} />

          {/* Interactive Live Preview Showcase */}
          <div
            className="business-showcase"
            aria-label="Xem trước đặc quyền Business Pro"
          >
            <div className="business-showcase-identity">
              <span className="business-showcase-kicker">
                <Crown size={13} aria-hidden="true" />
                Xem trước hồ sơ của bạn trên Business Pro
              </span>
              <div className="business-identity-card">
                <span className="peer-avatar business-preview-avatar">
                  <Avatar peer={{ ...user, isBusiness: true }} />
                </span>
                <div className="business-identity-meta">
                  <div className="business-identity-name-row">
                    <strong>{user.displayName}</strong>
                    <BusinessBadge />
                  </div>
                  <span>Chủ cộng đồng · Tệp 50 MB · 50 mẫu tin nhắn nhanh</span>
                </div>
              </div>
              <p className="business-showcase-note">
                Viền avatar ánh đồng và huy hiệu Business xuất hiện đồng bộ
                trong danh sách thành viên nhóm, tìm kiếm và hồ sơ cá nhân.
              </p>
            </div>

            <div className="business-showcase-themes">
              <div className="business-showcase-theme-head">
                <span className="business-showcase-kicker">
                  <Palette size={13} aria-hidden="true" />
                  Thử trực tiếp 3 nền đoạn chat độc quyền Pro
                </span>
                <div
                  className="business-theme-tabs"
                  role="tablist"
                  aria-label="Chọn nền xem trước"
                >
                  {previewThemes.map((theme) => (
                    <button
                      key={theme.id}
                      type="button"
                      role="tab"
                      aria-selected={previewTheme === theme.id}
                      className={`business-theme-tab ${previewTheme === theme.id ? 'is-active' : ''}`}
                      onClick={() => setPreviewTheme(theme.id)}
                    >
                      <span
                        className={`business-theme-dot is-${theme.id}`}
                        aria-hidden="true"
                      />
                      <span>{theme.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className={`business-chat-mock is-${previewTheme}`}>
                <div className="business-mock-bubble is-peer">
                  Chào mọi người! Nhóm mình đã nâng lên cộng đồng 1.000 thành
                  viên rồi nhé.
                </div>
                <div className="business-mock-bubble is-mine">
                  Gửi tài liệu 50 MB và gõ /phimtat trả lời nhanh cực tiện!
                </div>
              </div>
            </div>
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
                Đang chờ xác nhận từ ngân hàng…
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
