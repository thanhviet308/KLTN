import * as api from '../../lib/api';
import {
  formatVnd,
  planLabel,
  useBusinessCheckout,
} from '../../../../../packages/contracts/src/use-business-checkout';
export function BusinessPanel() {
  const checkout = useBusinessCheckout(api.authenticated, api.errorMessage);
  const { status, order } = checkout;
  return (
    <section aria-label="PingPong Business">
      <h2>PingPong Business</h2>
      <p>
        Nâng một nhóm đủ 100 thành viên thành cộng đồng tối đa 1.000 người. Gia
        hạn thủ công.
      </p>
      {status?.expiresAt && (
        <p>
          {Date.parse(status.expiresAt) > Date.now()
            ? 'Còn hạn đến: '
            : 'Đã hết hạn vào: '}
          {new Date(status.expiresAt).toLocaleString('vi-VN')}
        </p>
      )}
      {checkout.paid && (
        <p role="status">Đã nhận thanh toán và cập nhật thời hạn Business.</p>
      )}
      {checkout.error && (
        <p role="alert">
          {checkout.error} <button onClick={checkout.retry}>Tải lại</button>
        </p>
      )}
      {!status && !checkout.error && <p role="status">Đang tải gói…</p>}
      {!order ? (
        <div className="account-options">
          {status?.plans.map((plan) => (
            <button
              type="button"
              className="account-option"
              key={plan.id}
              disabled={checkout.busy}
              onClick={() => void checkout.select(plan.id)}
            >
              <span>
                <strong>{planLabel(plan.id)}</strong>
                <small>{plan.days} ngày</small>
              </span>
              <strong>{formatVnd(plan.amount)}</strong>
            </button>
          ))}
        </div>
      ) : (
        <div className="business-payment">
          <h3>Chuyển khoản {formatVnd(order.amount)}</h3>
          <img
            width="220"
            height="220"
            style={{ maxWidth: '100%', objectFit: 'contain' }}
            alt="Mã QR thanh toán SePay"
            src={order.qrUrl}
          />
          <p>
            {order.bank} · {order.account}
          </p>
          <p>
            Nội dung chuyển khoản: <strong>{order.code}</strong>
          </p>
          <p role="status">Đang chờ xác nhận từ ngân hàng…</p>
          <button className="secondary" onClick={checkout.back}>
            Quay lại chọn gói
          </button>
        </div>
      )}
    </section>
  );
}
