import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ArrowRight,
  BadgeCheck,
  ChevronDown,
  QrCode,
  ShieldCheck,
} from 'lucide-react';
import * as api from '../../lib/api';
import {
  formatOrderCountdown,
  formatVnd,
  planLabel,
  tierLabel,
  useBusinessCheckout,
  type BusinessBilling,
  type BusinessPlan,
  type BusinessCheckoutSignal,
  type BusinessTier,
} from '@chat/contracts';
import './business-panel.css';
import { InvoiceHistory, InvoiceOptions } from './DemoInvoiceView';
import { PlanArtwork } from './PlanArtwork';

function PlanCard({
  plan,
  monthly,
  active,
  pending,
  select,
}: {
  plan?: BusinessPlan;
  monthly?: number;
  active: BusinessTier | null;
  pending?: BusinessPlan;
  select: (plan: BusinessPlan) => void;
}) {
  const tier = plan?.tier ?? 'free';
  const [expanded, setExpanded] = useState(false);
  const current = (active ?? 'free') === tier;
  const included = tier === 'lite' && active === 'pro';
  const name =
    tier === 'free'
      ? 'Tiêu chuẩn'
      : tier === 'lite'
        ? 'Business Lite'
        : 'Business Pro';
  const features = plan
    ? [
        plan.communityLimit === 1
          ? '1 cộng đồng tối đa 1.000 người'
          : plan.communityLimit + ' cộng đồng, mỗi nhóm tới 1.000 người',
        'Gửi tệp tới ' + plan.maxFileMb + ' MB',
        plan.quickReplyLimit + ' mẫu tin nhắn nhanh',
        ...(tier === 'pro'
          ? [
              'Phản hồi tự động ngoài giờ',
              'Huy hiệu Pro và khung ảnh đại diện',
              '3 hình nền trò chuyện độc quyền',
            ]
          : []),
      ]
    : [
        'Nhóm tối đa 100 thành viên',
        'Gửi tệp tới 10 MB',
        '3 mẫu tin nhắn nhanh',
        'Nhắn tin và gọi điện miễn phí',
      ];
  const saving =
    plan?.billing === 'yearly' && monthly ? monthly * 12 - plan.amount : 0;
  return (
    <article className={'business-plan-card is-' + tier}>
      <div className="business-plan-top">
        <PlanArtwork tier={tier} />
        {current ? (
          <span className="business-plan-badge is-current">
            <BadgeCheck size={15} aria-hidden />
            Đang dùng
          </span>
        ) : (
          tier === 'pro' && <span className="business-plan-badge">Đề xuất</span>
        )}
      </div>
      <h2>{name}</h2>
      <p className="business-plan-desc">
        {tier === 'free'
          ? 'Trò chuyện hằng ngày'
          : tier === 'lite'
            ? 'Cho lớp học và câu lạc bộ'
            : 'Quản lý nhiều cộng đồng'}
      </p>
      <div className="business-plan-price">
        <strong>{formatVnd(plan?.amount ?? 0)}</strong>
        <span>
          {!plan
            ? '/ trọn đời'
            : plan.billing === 'yearly'
              ? '/ năm'
              : '/ 30 ngày'}
        </span>
      </div>
      <p className="business-plan-subprice">
        {saving > 0 && monthly ? (
          <>
            <s>{formatVnd(monthly * 12)}</s>{' '}
            <b>Tiết kiệm {formatVnd(saving)}</b>
          </>
        ) : plan ? (
          'Gia hạn thủ công sau 30 ngày'
        ) : (
          'Miễn phí cho mọi tài khoản'
        )}
      </p>
      <button
        type="button"
        className="business-plan-cta"
        disabled={!plan || included || !!pending}
        onClick={() => plan && select(plan)}
      >
        {!plan
          ? current
            ? 'Gói hiện tại'
            : 'Đã bao gồm'
          : included
            ? 'Đã bao gồm trong Pro'
            : pending?.id === plan.id
              ? 'Đang tạo mã QR…'
              : (current ? 'Gia hạn ' : 'Chọn ') + name}
        {plan && !included && pending?.id !== plan.id && (
          <ArrowRight size={16} aria-hidden />
        )}
      </button>
      <h3>
        {tier === 'free'
          ? 'Quyền lợi cơ bản'
          : tier === 'lite'
            ? 'Nâng cấp từ Tiêu chuẩn'
            : 'Nâng cấp từ Business Lite'}
      </h3>
      <button
        type="button"
        className="business-perks-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        {expanded ? 'Thu gọn' : 'Xem quyền lợi'}{' '}
        <ChevronDown size={16} aria-hidden />
      </button>
      <ul>
        {features.map((feature) => (
          <li key={feature}>
            <Check size={16} aria-hidden />
            <span>{feature}</span>
          </li>
        ))}
      </ul>
    </article>
  );
}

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

  const [pendingPlan, setPendingPlan] = useState<BusinessPlan>();
  function selectPlan(plan: BusinessPlan) {
    setPendingPlan(plan);
    void checkout.select(plan.id);
  }
  const active = isActive ? activeTier : null;
  return (
    <section className="business-panel" aria-label="PingPong Business">
      <div className="business-topbar">
        {onBack && (
          <button type="button" className="business-back-btn" onClick={onBack}>
            <ArrowLeft size={17} aria-hidden /> Tài khoản
          </button>
        )}
        {!order && <InvoiceHistory checkout={checkout} />}
      </div>
      <header className="business-hero">
        <h1>
          {order ? (
            'Thanh toán qua VietQR'
          ) : (
            <>
              Chọn gói <span>PingPong</span>
            </>
          )}
        </h1>
        <p>
          {order
            ? 'Quét mã bằng ứng dụng ngân hàng để kích hoạt gói.'
            : 'So sánh các gói dành cho cá nhân, nhóm và cộng đồng.'}
        </p>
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
            <strong>Chưa thể tiếp tục</strong>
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
          <div className="business-controls">
            <div
              className="business-billing-toggle"
              role="group"
              aria-label="Chu kỳ thanh toán"
            >
              {(['monthly', 'yearly'] as const).map((cycle) => (
                <button
                  key={cycle}
                  type="button"
                  disabled={checkout.busy}
                  aria-pressed={billing === cycle}
                  onClick={() => setBilling(cycle)}
                >
                  {cycle === 'monthly' ? (
                    'Theo tháng'
                  ) : (
                    <>
                      Theo năm <span>−17%</span>
                    </>
                  )}
                </button>
              ))}
            </div>
            <InvoiceOptions checkout={checkout} />
          </div>
          <div className="business-plans-grid">
            <PlanCard active={active} select={selectPlan} />
            {[litePlan, proPlan].map(
              (plan) =>
                plan && (
                  <PlanCard
                    key={plan.id}
                    plan={plan}
                    active={active}
                    monthly={
                      status.plans.find(
                        (p) => p.tier === plan.tier && p.billing === 'monthly',
                      )?.amount
                    }
                    pending={checkout.busy ? pendingPlan : undefined}
                    select={selectPlan}
                  />
                ),
            )}
          </div>
          <p className="business-payment-hint">
            <QrCode size={16} aria-hidden />
            Thanh toán qua VietQR · Không tự động trừ tiền
          </p>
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

              {checkout.invoice.buyer && (
                <p className="business-transfer-note">
                  Người mua trên hóa đơn mô phỏng:{' '}
                  <strong>{checkout.invoice.buyer.name}</strong>
                </p>
              )}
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
