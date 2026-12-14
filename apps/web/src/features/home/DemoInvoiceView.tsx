import { useEffect, useRef, useState } from 'react';
import {
  X,
  FilePlus2,
  FileCheck2,
  ReceiptText,
  ChevronRight,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import {
  invoiceLines,
  planLabel,
  formatVnd,
  type DemoInvoice,
  type InvoiceBuyer,
  type useBusinessCheckout,
} from '@chat/contracts';
import './demo-invoice.css';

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
  return createPortal(
    <dialog
      className="pp-invoice"
      ref={ref}
      onCancel={close}
      aria-label="Hóa đơn GTGT mô phỏng"
    >
      <strong>DEMO · KHÔNG CÓ GIÁ TRỊ PHÁP LÝ</strong>
      <h2>Hóa đơn giá trị gia tăng</h2>
      <dl>
        {invoiceLines(invoice).map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <footer>
        <button type="button" onClick={close}>
          Đóng
        </button>
        <button type="button" onClick={() => window.print()}>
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
