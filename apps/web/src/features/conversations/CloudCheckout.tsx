import { useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, ReceiptText, X } from 'lucide-react';
import {
  cloudName,
  cloudFileLimit,
  type CloudUsage,
} from '@chat/contracts/cloud';
import {
  formatVnd,
  formatOrderCountdown,
  planLabel,
} from '@chat/contracts/business-rules';
import { useCloudCheckout } from '@chat/contracts/use-cloud-checkout';
import type { DemoInvoice } from '@chat/contracts/use-business-checkout';
import * as api from '../../lib/api';
import { InvoiceDialog } from '../home/DemoInvoiceView';
import { CloudAvatar } from './CloudAvatar';
import './cloud-checkout.css';

const date = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');

export function CloudOffer({
  usage,
  onClick,
}: {
  usage?: CloudUsage;
  onClick: () => void;
}) {
  const paid = usage?.tier && usage.tier !== 'free';
  return (
    <button type="button" className="cloud-offer" onClick={onClick}>
      <span>
        <b>{paid ? cloudName(usage.tier) : 'PingPong Cloud+'}</b>
        <small>
          {paid && usage.expiresAt
            ? 'Hạn dùng đến ' + date(usage.expiresAt)
            : 'Lưu ảnh gốc, tạo thư mục và khôi phục tệp'}
        </small>
        <strong>
          {paid ? 'Quản lý gói' : 'Nâng cấp dung lượng'}{' '}
          <ChevronRight size={15} />
        </strong>
      </span>
      <CloudAvatar />
    </button>
  );
}

export function CloudCheckout({
  onClose,
  onPaid,
}: {
  onClose: () => void;
  onPaid: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [invoice, setInvoice] = useState<DemoInvoice>();
  const {
    status,
    plans,
    billing,
    setBilling,
    order,
    remaining,
    paid,
    error,
    busy,
    buy,
    back,
    retry,
    invoices,
  } = useCloudCheckout(api, onPaid);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="cloud-checkout"
      aria-labelledby="cloud-checkout-title"
      onClose={onClose}
    >
      <header>
        <CloudAvatar />
        <div>
          <h2 id="cloud-checkout-title">
            {order ? 'Thanh toán Cloud+' : 'PingPong Cloud+'}
          </h2>
          <p>Dung lượng cá nhân · Độc lập với Business</p>
        </div>
        <button type="button" aria-label="Đóng" onClick={onClose}>
          <X size={20} />
        </button>
      </header>
      {error && (
        <p role="alert">
          {error}{' '}
          <button type="button" onClick={retry}>
            Thử lại
          </button>
        </p>
      )}
      {!status && !error && <p role="status">Đang tải gói Cloud…</p>}
      {paid && (
        <p className="cloud-paid" role="status">
          Thanh toán thành công. Dung lượng đã được cập nhật.
        </p>
      )}
      {order ? (
        <div className="cloud-payment">
          {remaining > 0 ? (
            <>
              <img
                width="206"
                height="206"
                referrerPolicy="no-referrer"
                alt="Mã QR chuyển khoản SePay"
                src={order.qrUrl}
              />
              <h3>{formatVnd(order.amount)}</h3>
              <p>
                {order.bank} · <b>{order.account}</b>
              </p>
              <p>
                Nội dung chuyển khoản <strong>{order.code}</strong>
              </p>
              <p>
                Đang chờ xác nhận · Mã còn hiệu lực{' '}
                {formatOrderCountdown(remaining)}
              </p>
            </>
          ) : (
            <p>
              Mã QR đã hết hạn. Nếu đã chuyển tiền, hãy chờ xác nhận trước khi
              tạo mã mới.
            </p>
          )}
          <button type="button" onClick={back}>
            Quay lại chọn gói
          </button>
        </div>
      ) : (
        status && (
          <>
            <div className="cloud-current">
              <strong>{cloudName(status.tier)}</strong>
              <span>
                {status.expiresAt
                  ? 'Hết hạn ' + date(status.expiresAt)
                  : '500 MB · Tối đa 20 MB/tệp'}
              </span>
            </div>
            {status.tier === 'max' && status.plusUntil && (
              <p>Cloud+ được bảo lưu sau Max đến {date(status.plusUntil)}.</p>
            )}
            <div
              className="cloud-period"
              role="group"
              aria-label="Chu kỳ thanh toán"
            >
              {(['monthly', 'yearly'] as const).map((period) => (
                <button
                  type="button"
                  key={period}
                  disabled={busy}
                  aria-pressed={billing === period}
                  onClick={() => setBilling(period)}
                >
                  {period === 'monthly' ? 'Theo tháng' : 'Theo năm'}
                </button>
              ))}
            </div>
            {!plans.length && (
              <p role="status">Các gói Cloud đang tạm ngừng bán.</p>
            )}
            <div className="cloud-plans">
              {plans.map((plan) => {
                const current = status.tier === plan.tier;
                const blocked = status.tier === 'max' && !current;
                return (
                  <section key={plan.id}>
                    <div>
                      <h3>{cloudName(plan.tier)}</h3>
                      <span>
                        {current
                          ? 'Đang dùng'
                          : plan.tier === 'plus'
                            ? 'Đề xuất'
                            : 'Lớn nhất'}
                      </span>
                    </div>
                    <b>{plan.limitBytes / 1024 ** 3} GB</b>
                    <p>
                      <strong>{formatVnd(plan.amount)}</strong> / {plan.days}{' '}
                      ngày
                    </p>
                    <ul>
                      {[
                        'Tệp đến ' + cloudFileLimit(plan.maxFileMb),
                        'Lưu ảnh gốc và tạo thư mục',
                        'Khôi phục trong ' + plan.trashDays + ' ngày',
                        'Khóa màn hình Cloud bằng PIN',
                      ].map((text) => (
                        <li key={text}>
                          <Check size={15} /> {text}
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      disabled={blocked || busy}
                      onClick={() => void buy(plan)}
                    >
                      {blocked
                        ? 'Đã có gói cao hơn'
                        : current
                          ? 'Gia hạn'
                          : 'Chọn ' + cloudName(plan.tier)}
                    </button>
                  </section>
                );
              })}
            </div>
            <p>
              Thanh toán một lần qua SePay. Khi nâng lên Max, thời gian Cloud+
              còn lại được bảo lưu. Hết hạn, bạn vẫn có thể tải và xóa tệp. Nếu
              vượt 500 MB, hãy giảm dung lượng hoặc gia hạn để tải thêm.
            </p>
            {invoices.length > 0 && (
              <details>
                <summary>Hóa đơn Cloud (mô phỏng)</summary>
                {invoices.map((row) => (
                  <button
                    className="cloud-invoice"
                    key={row.number}
                    type="button"
                    onClick={() => setInvoice(row)}
                  >
                    <ReceiptText size={16} />
                    {planLabel(row.planId)} · {date(row.issuedAt)} ·{' '}
                    {formatVnd(row.total)}
                  </button>
                ))}
              </details>
            )}
          </>
        )
      )}
      {invoice && (
        <InvoiceDialog invoice={invoice} close={() => setInvoice(undefined)} />
      )}
    </dialog>
  );
}
