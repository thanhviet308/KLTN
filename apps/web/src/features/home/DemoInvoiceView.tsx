import { useEffect, useRef, useState } from 'react';
import {
  X,
  FilePlus2,
  FileCheck2,
  ReceiptText,
  ChevronRight,
  ShieldCheck,
  Printer,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import {
  planLabel,
  formatVnd,
  type DemoInvoice,
  type InvoiceBuyer,
  type useBusinessCheckout,
} from '@chat/contracts';
import './demo-invoice.css';

function readThreeDigits(num: number, showLeadingZero: boolean) {
  const digits = [
    'không',
    'một',
    'hai',
    'ba',
    'bốn',
    'năm',
    'sáu',
    'bảy',
    'tám',
    'chín',
  ];
  const h = Math.floor(num / 100);
  const t = Math.floor((num % 100) / 10);
  const u = num % 10;
  const parts: string[] = [];
  if (h > 0 || showLeadingZero) parts.push(`${digits[h]} trăm`);
  if (t > 1) {
    parts.push(`${digits[t]} mươi`);
    if (u === 1) parts.push('mốt');
    else if (u === 4) parts.push('tư');
    else if (u === 5) parts.push('lăm');
    else if (u > 0) parts.push(digits[u]);
  } else if (t === 1) {
    parts.push('mười');
    if (u === 5) parts.push('lăm');
    else if (u > 0) parts.push(digits[u]);
  } else if (u > 0) {
    if (h > 0 || showLeadingZero) parts.push('linh');
    parts.push(digits[u]);
  }
  return parts.join(' ');
}

function vndToWords(amount: number) {
  const value = Math.max(0, Math.round(amount));
  if (value === 0) return 'Không đồng';
  const units = ['', 'nghìn', 'triệu', 'tỷ'];
  const groups: number[] = [];
  let remaining = value;
  while (remaining > 0) {
    groups.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }
  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const group = groups[i];
    if (group === 0) continue;
    const text = readThreeDigits(group, i < groups.length - 1);
    parts.push(units[i] ? `${text} ${units[i]}` : text);
  }
  const sentence = `${parts.join(' ')} đồng chẵn.`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

function formatVnInvoiceDate(iso: string) {
  const parts = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const day = get('day');
  const month = get('month');
  const year = get('year');
  const time = `${get('hour')}:${get('minute')}:${get('second')}`;
  return {
    fullDate: `Ngày ${day} tháng ${month} năm ${year}`,
    dateTime: `${day}/${month}/${year} ${time}`,
    symbol: `1C${year.slice(-2)}TPP`,
  };
}

export function InvoiceDialog({
  invoice,
  close,
}: {
  invoice: DemoInvoice;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  const { buyer } = invoice;
  const dateInfo = formatVnInvoiceDate(invoice.issuedAt);
  const amountWords = vndToWords(invoice.total);

  return createPortal(
    <dialog
      className="pp-invoice"
      ref={ref}
      onCancel={close}
      aria-label="Hóa đơn GTGT mô phỏng"
    >
      <div className="pp-inv-sheet">
        <div className="pp-inv-watermark" aria-hidden="true">
          HÓA ĐƠN MẪU · DEMO
        </div>

        <div className="pp-inv-demo-bar">
          DEMO · MÔ PHỎNG HÓA ĐƠN ĐIỆN TỬ — KHÔNG CÓ GIÁ TRỊ PHÁP LÝ
        </div>

        <header className="pp-inv-head">
          <div className="pp-inv-brand">
            <span className="pp-inv-logo">PINGPONG</span>
            <p className="pp-inv-seller-name">
              CÔNG TY TNHH PINGPONG (MÔ PHỎNG)
            </p>
            <p>
              Mã số thuế: <strong>0000000000</strong>
            </p>
            <p>Địa chỉ: TP. Hồ Chí Minh, Việt Nam</p>
            <p>Website: pingpong.id.vn</p>
          </div>
          <div className="pp-inv-title-col">
            <h2>HÓA ĐƠN GIÁ TRỊ GIA TĂNG</h2>
            <p className="pp-inv-subtitle">(Bản thể hiện mô phỏng)</p>
            <p className="pp-inv-date">{dateInfo.fullDate}</p>
          </div>
          <div className="pp-inv-meta">
            <div>
              <span>Mẫu số - Ký hiệu:</span>
              <strong>{dateInfo.symbol}</strong>
            </div>
            <div>
              <span>Số hóa đơn:</span>
              <strong className="pp-inv-code">{invoice.number}</strong>
            </div>
            <div>
              <span>Trạng thái:</span>
              <strong className="pp-inv-paid">Đã thanh toán</strong>
            </div>
          </div>
        </header>

        <section className="pp-inv-buyer" aria-label="Thông tin người mua">
          <div className="pp-inv-row">
            <span>
              {buyer?.kind === 'business' ? 'Tên đơn vị:' : 'Họ tên người mua:'}
            </span>
            <strong>{buyer?.name ?? 'Bán cho người tiêu dùng'}</strong>
          </div>
          {buyer && (
            <>
              <div className="pp-inv-row">
                <span>
                  {buyer.kind === 'personal'
                    ? 'Số định danh (CCCD):'
                    : 'Mã số thuế:'}
                </span>
                <strong className="pp-inv-mono">{buyer.identifier}</strong>
              </div>
              <div className="pp-inv-row">
                <span>Địa chỉ:</span>
                <strong>{buyer.address}</strong>
              </div>
            </>
          )}
          <div className="pp-inv-row-split">
            <div className="pp-inv-row">
              <span>Hình thức thanh toán:</span>
              <strong>Chuyển khoản (VietQR)</strong>
            </div>
            <div className="pp-inv-row">
              <span>Đơn vị tiền tệ:</span>
              <strong>VND</strong>
            </div>
          </div>
        </section>

        <div className="pp-inv-table-wrap">
          <table className="pp-inv-table">
            <thead>
              <tr>
                <th className="is-center">STT</th>
                <th>Tên hàng hóa, dịch vụ</th>
                <th className="is-center">ĐVT</th>
                <th className="is-center">SL</th>
                <th className="is-right">Đơn giá</th>
                <th className="is-right">Thành tiền</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="is-center">1</td>
                <td>
                  <strong>
                    Dịch vụ PingPong — {planLabel(invoice.planId)}
                  </strong>
                </td>
                <td className="is-center">Gói</td>
                <td className="is-center">1</td>
                <td className="is-right">{formatVnd(invoice.net)}</td>
                <td className="is-right">{formatVnd(invoice.net)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <section className="pp-inv-totals" aria-label="Tổng hợp thanh toán">
          <div className="pp-inv-total-row">
            <span>Cộng tiền hàng (trước thuế):</span>
            <strong>{formatVnd(invoice.net)}</strong>
          </div>
          <div className="pp-inv-total-row">
            <span>Thuế suất GTGT ({invoice.rate}% minh họa):</span>
            <strong>{formatVnd(invoice.tax)}</strong>
          </div>
          <div className="pp-inv-total-row is-grand">
            <span>Tổng cộng tiền thanh toán:</span>
            <strong>{formatVnd(invoice.total)}</strong>
          </div>
          <p className="pp-inv-words">
            <span>Số tiền viết bằng chữ: </span>
            <em>{amountWords}</em>
          </p>
        </section>

        <section className="pp-inv-signatures" aria-label="Chữ ký">
          <div className="pp-inv-sig-col">
            <strong>Người mua hàng</strong>
            <span>(Ký, ghi rõ họ tên)</span>
            <p className="pp-inv-sig-note">
              Không bắt buộc ký trên hóa đơn điện tử
            </p>
          </div>
          <div className="pp-inv-sig-col">
            <strong>Người bán hàng</strong>
            <span>(Ký điện tử mô phỏng)</span>
            <div className="pp-inv-stamp">
              <div className="pp-inv-stamp-head">
                <ShieldCheck size={16} aria-hidden />
                <span>Signature Valid (Demo)</span>
              </div>
              <p>Ký bởi: CÔNG TY TNHH PINGPONG (MÔ PHỎNG)</p>
              <p>Ký ngày: {dateInfo.dateTime}</p>
            </div>
          </div>
        </section>

        <p className="pp-inv-footnote">
          Đây là bản thể hiện hóa đơn GTGT mô phỏng phục vụ kiểm thử / đồ án,
          không phát hành lên Tổng cục Thuế và không có giá trị pháp lý.
        </p>
      </div>

      <footer className="pp-inv-actions">
        <button type="button" onClick={close}>
          Đóng
        </button>
        <button type="button" onClick={() => window.print()}>
          <Printer size={16} aria-hidden />
          In / Lưu PDF
        </button>
      </footer>
    </dialog>,
    document.body,
  );
}

type Checkout = ReturnType<typeof useBusinessCheckout>;

function BillingModal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      onCancel={close}
      className="pp-billing"
      aria-label={title}
    >
      <header>
        <h2>{title}</h2>
        <button type="button" onClick={close} aria-label="Đóng">
          <X size={19} />
        </button>
      </header>
      {children}
    </dialog>,
    document.body,
  );
}

export function InvoiceHistory({ checkout }: { checkout: Checkout }) {
  const { history, setHistory, invoices, invoiceError } = checkout.invoice;
  const [selected, setSelected] = useState<DemoInvoice>();
  return (
    <>
      <button
        type="button"
        className="business-history"
        onClick={() => setHistory(true)}
        aria-haspopup="dialog"
      >
        <ReceiptText size={17} aria-hidden />
        Hóa đơn của tôi
      </button>
      {history &&
        (selected ? (
          <InvoiceDialog
            invoice={selected}
            close={() => setSelected(undefined)}
          />
        ) : (
          <BillingModal title="Hóa đơn của tôi" close={() => setHistory(false)}>
            <p>Hóa đơn GTGT mô phỏng, không có giá trị pháp lý.</p>
            <div aria-live="polite" className="pp-history">
              {invoiceError ||
                (!invoices
                  ? 'Đang tải…'
                  : !invoices.length
                    ? 'Chưa có hóa đơn.'
                    : invoices.map((row) => (
                        <button
                          type="button"
                          key={row.number}
                          onClick={() => setSelected(row)}
                        >
                          <span>
                            {planLabel(row.planId)}
                            <small>
                              {new Date(row.issuedAt).toLocaleDateString(
                                'vi-VN',
                              )}{' '}
                              · {row.number}
                            </small>
                          </span>
                          <strong>{formatVnd(row.total)}</strong>
                          <ChevronRight size={17} aria-hidden />
                        </button>
                      )))}
            </div>
          </BillingModal>
        ))}
    </>
  );
}

export function InvoiceOptions({ checkout }: { checkout: Checkout }) {
  const { buyer, setBuyer, fields, chooseBuyer } = checkout.invoice;
  const [edit, setEdit] = useState<{ previous?: InvoiceBuyer }>();
  function cancel() {
    setBuyer(edit?.previous);
    setEdit(undefined);
  }
  return (
    <>
      <button
        type="button"
        className="business-buyer"
        disabled={checkout.busy}
        aria-haspopup="dialog"
        onClick={() => {
          setEdit({ previous: buyer });
          if (!buyer) chooseBuyer('personal');
        }}
      >
        {buyer ? (
          <>
            <FileCheck2 size={17} aria-hidden />
            <span>{buyer.name || 'Thông tin hóa đơn'}</span> · Sửa
          </>
        ) : (
          <>
            <FilePlus2 size={17} aria-hidden />
            Thêm thông tin hóa đơn
          </>
        )}
      </button>
      {edit && buyer && (
        <BillingModal title="Thông tin hóa đơn" close={cancel}>
          <p>
            Chỉ nhập dữ liệu giả lập. Bỏ qua bước này để ghi “Bán cho người tiêu
            dùng” trên hóa đơn.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setEdit(undefined);
            }}
          >
            <div role="group" aria-label="Người mua">
              {(['personal', 'business'] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={buyer.kind === kind}
                  onClick={() => {
                    if (buyer.kind !== kind) chooseBuyer(kind);
                  }}
                >
                  {kind === 'personal' ? 'Cá nhân' : 'Doanh nghiệp'}
                </button>
              ))}
            </div>
            {fields.map((field) => {
              const id = field.key === 'identifier';
              const personal = buyer.kind === 'personal';
              return (
                <label key={field.key}>
                  {field.label}
                  <input
                    required
                    autoComplete="off"
                    value={buyer[field.key]}
                    maxLength={field.max}
                    inputMode={id && personal ? 'numeric' : 'text'}
                    pattern={
                      id
                        ? personal
                          ? '[0-9]{12}'
                          : '[0-9]{10}(-[0-9]{3})?'
                        : '.*\\S.*'
                    }
                    title={field.label}
                    onChange={(e) =>
                      setBuyer({ ...buyer, [field.key]: e.target.value })
                    }
                  />
                </label>
              );
            })}
            <footer>
              {edit.previous && (
                <button
                  type="button"
                  onClick={() => {
                    chooseBuyer();
                    setEdit(undefined);
                  }}
                >
                  Xóa thông tin
                </button>
              )}
              <button type="button" onClick={cancel}>
                Hủy
              </button>
              <button type="submit">Lưu thông tin</button>
            </footer>
          </form>
        </BillingModal>
      )}
    </>
  );
}
