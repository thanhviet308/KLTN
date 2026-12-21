import { useState, useEffect, useRef, type ReactNode } from 'react';
import {
  ArrowRight,
  ArrowLeft,
  Cloud,
  Layers3,
  HardDrive,
  LayoutGrid,
  Users,
  Wallet,
  RotateCw,
  Search,
  Settings2,
  ReceiptText,
  UserPlus,
  X,
  AlarmClock,
  CircleAlert,
} from 'lucide-react';
import type { CloudTier, CloudPlanId } from '@chat/contracts/cloud';
import { cloudName, cloudFileLimit } from '@chat/contracts/cloud';
import { formatVnd, planLabel } from '@chat/contracts/business-rules';
import type { DemoInvoice } from '@chat/contracts/use-business-checkout';
import * as api from '../../lib/api';
import { InvoiceDialog } from '../home/DemoInvoiceView';
import { formatBytes, formatDateTime } from './admin-export';
import './admin-cloud.css';

type Paid = Exclude<CloudTier, 'free'>;
interface Plan {
  tier: Paid;
  monthly: number;
  yearly: number;
  quotaGb: number;
  maxFileMb: number;
  trashDays: number;
  enabled: boolean;
  revision: number;
}
interface Overview {
  accounts: number;
  storing: number;
  plus: number;
  max: number;
  usedBytes: string;
  nearFull: number;
  expiring: number;
  paid: number;
  revenue: string;
  plans: Plan[];
}
interface Member {
  id: string;
  email: string;
  displayName: string;
  status: string;
  tier: CloudTier;
  lastTier: Paid | null;
  source: 'manual' | 'payment' | null;
  startedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  usedBytes: string;
  limitBytes: string;
}
interface Order {
  code: string;
  displayName: string;
  email: string;
  planId: CloudPlanId;
  amount: number;
  transactionId: string | null;
  state: 'paid' | 'pending' | 'expired';
  createdAt: string;
  paidAt: string | null;
}
const tabs = {
  summary: 'Tổng quan',
  plans: 'Gói dịch vụ',
  members: 'Đăng ký',
  orders: 'Giao dịch',
  storage: 'Dung lượng',
};
type Tab = keyof typeof tabs;
const orderLabels = {
  paid: 'Đã thanh toán',
  pending: 'Chờ thanh toán',
  expired: 'QR hết hạn',
};
const memberFilters = {
  active: 'Còn hạn',
  expiring: 'Hết hạn trong 7 ngày',
  ended: 'Đã hết hạn hoặc thu hồi',
  free: 'Cloud Free',
  plus: 'Cloud+',
  max: 'Cloud+ Max',
  near: 'Đã dùng từ 90%',
};
const tabIcons: Record<Tab, typeof Cloud> = {
  summary: LayoutGrid,
  plans: Layers3,
  members: Users,
  orders: ReceiptText,
  storage: HardDrive,
};
const initials = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (
    parts.length === 1
      ? parts[0].slice(0, 2)
      : parts[0][0] + parts[parts.length - 1][0]
  ).toUpperCase();
};
const tierPill = (tier: CloudTier) =>
  tier === 'max' ? 'ac-pill max' : tier === 'plus' ? 'ac-pill plus' : 'ac-pill';
const base = '/cloud/admin/';
const count = (n: number) => n.toLocaleString('vi-VN');
const usage = (row: Member) => Number(row.usedBytes) / Number(row.limitBytes);
const date = (value: string | null) => (value ? formatDateTime(value) : '—');

function CloudDialog({
  title,
  close,
  children,
  busy,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      className="admin-dialog ac-dialog"
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button
          type="button"
          className="admin-button"
          disabled={busy}
          onClick={close}
          aria-label="Đóng"
        >
          <X size={18} />
        </button>
      </header>
      {children}
    </dialog>
  );
}

function EditPlan({
  plan,
  close,
  done,
}: {
  plan: Plan;
  close: () => void;
  done: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fields = [
    ['monthly', 'Giá 30 ngày (đ)', 1000, 100000000],
    ['yearly', 'Giá 365 ngày (đ)', 1000, 100000000],
    ['quotaGb', 'Dung lượng (GB)', 1, 10240],
    ['maxFileMb', 'Tối đa mỗi tệp (MB)', 21, 1024],
    ['trashDays', 'Khôi phục (ngày)', 1, 365],
  ] as const;
  return (
    <CloudDialog
      title={'Chỉnh gói ' + cloudName(plan.tier)}
      busy={busy}
      close={close}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const data = new FormData(e.currentTarget);
          const next = { ...plan, enabled: data.has('enabled') };
          for (const [key] of fields) next[key] = Number(data.get(key));
          setBusy(true);
          setError('');
          try {
            await api.authenticated(base + 'plans/' + plan.tier, next, 'PUT');
            done('Đã cập nhật ' + cloudName(plan.tier) + '.');
          } catch (err) {
            setError(api.errorMessage(err));
            setBusy(false);
          }
        }}
      >
        <div className="ac-fields">
          {fields.map(([key, label, min, max]) => (
            <label key={key}>
              {label}
              <input
                type="number"
                name={key}
                required
                min={min}
                max={max}
                defaultValue={plan[key]}
              />
            </label>
          ))}
          <label className="ac-check">
            <input
              type="checkbox"
              name="enabled"
              defaultChecked={plan.enabled}
            />{' '}
            Mở bán
          </label>
        </div>
        <p className="ac-hint">
          Hạn mức mới áp dụng cả cho người đang dùng. Tệp hiện có được giữ lại.
          Tắt mở bán sẽ ngừng tạo đơn mới và giữ nguyên thời hạn đã cấp.
        </p>
        {error && <p role="alert">{error}</p>}
        <button className="admin-button primary" disabled={busy}>
          {busy ? 'Đang lưu…' : 'Lưu thay đổi'}
        </button>
      </form>
    </CloudDialog>
  );
}

function ManageMember({
  member: m,
  close,
  done,
}: {
  member: Member;
  close: () => void;
  done: (msg: string) => void;
}) {
  const free = m.tier === 'free';
  const [action, setAction] = useState(
    free ? 'grant' : m.status === 'active' ? 'extend' : 'revoke',
  );
  const [tier, setTier] = useState<Paid>(m.tier === 'free' ? 'plus' : 'max');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const revoke = action === 'revoke';
  const label = revoke
    ? 'Thu hồi gói'
    : action === 'extend'
      ? 'Gia hạn'
      : 'Cấp gói';
  return (
    <CloudDialog title="Quản lý đăng ký" busy={busy} close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const data = new FormData(e.currentTarget);
          const reason = String(data.get('reason') ?? '').trim();
          if (!reason) {
            setError('Vui lòng nhập lý do.');
            return;
          }
          if (revoke && !data.has('confirm')) return;
          setBusy(true);
          setError('');
          try {
            await api.authenticated(base + 'members/' + m.id, {
              action,
              reason,
              tier: action === 'grant' ? tier : m.tier,
              days: revoke ? undefined : Number(data.get('days')),
              expectedTier: m.tier,
              expectedUntil: free ? null : m.expiresAt,
            });
            done('Đã cập nhật gói của ' + m.email + '.');
          } catch (err) {
            setError(api.errorMessage(err));
            setBusy(false);
          }
        }}
      >
        <div className="ac-person">
          <strong>{m.displayName}</strong>
          <span>{m.email}</span>
          <span>
            {cloudName(m.tier)}
            {!free ? ' · Hết hạn ' + date(m.expiresAt) : ''}
          </span>
        </div>
        <label>
          Thao tác
          <select
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setError('');
            }}
          >
            {m.status === 'active' && !free && (
              <option value="extend">Gia hạn gói hiện tại</option>
            )}
            {m.status === 'active' && m.tier !== 'max' && (
              <option value="grant">
                {free ? 'Tặng gói' : 'Nâng lên Cloud+ Max'}
              </option>
            )}
            {!free && <option value="revoke">Thu hồi gói hiện tại</option>}
          </select>
        </label>
        {action === 'grant' && free && (
          <label>
            Gói tặng
            <select
              value={tier}
              onChange={(e) => setTier(e.target.value as Paid)}
            >
              <option value="plus">Cloud+</option>
              <option value="max">Cloud+ Max</option>
            </select>
          </label>
        )}
        {!revoke && (
          <label>
            Số ngày {action === 'extend' ? 'gia hạn' : 'tặng'}
            <input
              type="number"
              min="1"
              max="3650"
              required
              name="days"
              defaultValue={30}
            />
          </label>
        )}
        <label>
          Lý do ghi vào nhật ký
          <textarea
            required
            name="reason"
            maxLength={300}
            rows={2}
            placeholder="Nhập lý do thực hiện…"
          />
        </label>
        {revoke ? (
          <>
            <p className="ac-hint warn">
              Toàn bộ thời gian còn lại của {cloudName(m.tier)} sẽ kết thúc
              ngay, kể cả phần đã mua. Tệp và hóa đơn vẫn được giữ. Thao tác này
              không hoàn tiền.
              {m.tier === 'max'
                ? ' Cloud+ được bảo lưu sẽ tiếp tục nếu còn hạn.'
                : ''}
            </p>
            <label className="ac-check">
              <input name="confirm" required type="checkbox" />
              Xác nhận thu hồi {cloudName(m.tier)}
            </label>
          </>
        ) : (
          <p className="ac-hint">
            Thao tác thủ công được ghi vào nhật ký và không tính vào doanh thu.
            {action === 'grant' && !free
              ? ' Thời gian Cloud+ còn lại được bảo lưu.'
              : ''}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <button
          disabled={busy}
          className={'admin-button ' + (revoke ? 'danger' : 'primary')}
        >
          {busy ? 'Đang xử lý…' : label}
        </button>
      </form>
    </CloudDialog>
  );
}

function Summary({
  data: d,
  go,
}: {
  data: Overview;
  go: (tab: Tab, filter?: string) => void;
}) {
  const cards = [
    [Users, 'Tài khoản', count(d.accounts), count(d.storing) + ' đang lưu tệp'],
    [Cloud, 'Gói còn hạn', count(d.plus + d.max), 'Gồm gói được tặng'],
    [
      Wallet,
      'Doanh thu',
      formatVnd(Number(d.revenue)),
      count(d.paid) + ' đơn đã thanh toán',
    ],
    [
      HardDrive,
      'Đã sử dụng',
      formatBytes(Number(d.usedBytes)),
      'Tổng dữ liệu cá nhân',
    ],
  ] as const;
  return (
    <>
      <div className="ac-stats">
        {cards.map(([Icon, title, value, note]) => (
          <article className="admin-panel" key={title}>
            <span>
              <Icon size={18} />
              {title}
            </span>
            <strong>{value}</strong>
            <small>{note}</small>
          </article>
        ))}
      </div>
      <div className="ac-grid">
        <section className="admin-panel ac-box">
          <h2>Phân bố gói đang dùng</h2>
          <div className="ac-distribution" aria-hidden="true">
            {(['free', 'plus', 'max'] as const).map((t) => (
              <i
                key={t}
                className={t}
                style={{
                  flexGrow:
                    t === 'free'
                      ? Math.max(0, d.accounts - d.plus - d.max)
                      : d[t],
                }}
              />
            ))}
          </div>
          {(['free', 'plus', 'max'] as const).map((t) => (
            <button className="ac-row" key={t} onClick={() => go('members', t)}>
              <i className={t} />
              {cloudName(t)}
              <b>
                {count(
                  t === 'free'
                    ? Math.max(0, d.accounts - d.plus - d.max)
                    : d[t],
                )}
              </b>
              <ArrowRight size={16} />
            </button>
          ))}
        </section>
        <section className="admin-panel ac-box">
          <h2>Cần chú ý</h2>
          <button className="ac-row" onClick={() => go('storage', 'near')}>
            <CircleAlert size={18} />
            Đã dùng từ 90%<b>{count(d.nearFull)}</b>
            <ArrowRight size={16} />
          </button>
          <button className="ac-row" onClick={() => go('members', 'expiring')}>
            <AlarmClock size={18} />
            Hết hạn trong 7 ngày<b>{count(d.expiring)}</b>
            <ArrowRight size={16} />
          </button>
          <button
            className="admin-button primary"
            onClick={() => go('members', 'all')}
          >
            <UserPlus size={17} />
            Cấp gói cho tài khoản
          </button>
        </section>
      </div>
    </>
  );
}

function PlanCards({
  plans,
  edit,
}: {
  plans: Plan[];
  edit: (plan: Plan) => void;
}) {
  return (
    <div className="ac-grid">
      {plans.map((p) => (
        <section key={p.tier} className="admin-panel ac-box">
          <header>
            <h2>{cloudName(p.tier)}</h2>
            <span className={'ac-pill ' + (p.enabled ? 'good' : '')}>
              {p.enabled ? 'Đang bán' : 'Tạm ngừng'}
            </span>
          </header>
          <div className="ac-limit">
            <Layers3 size={26} />
            {p.quotaGb} GB
          </div>
          <dl>
            {[
              ['Giá 30 ngày', formatVnd(p.monthly)],
              ['Giá 365 ngày', formatVnd(p.yearly)],
              ['Tối đa mỗi tệp', cloudFileLimit(p.maxFileMb)],
              ['Khôi phục', p.trashDays + ' ngày'],
            ].map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <button className="admin-button" onClick={() => edit(p)}>
            <Settings2 size={16} />
            Chỉnh gói {cloudName(p.tier)}
          </button>
        </section>
      ))}
    </div>
  );
}

interface Page<T> {
  items: T[];
  more: boolean;
}
function Records({
  tab,
  revision,
  initialFilter,
  manage,
}: {
  tab: 'members' | 'storage' | 'orders';
  revision: string;
  initialFilter: string;
  manage: (m: Member) => void;
}) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState(initialFilter);
  const [result, setResult] = useState<Page<Member> | Page<Order>>();
  const [busy, setBusy] = useState(true);
  const [issue, setIssue] = useState('');
  const [loadingInvoice, setLoadingInvoice] = useState(false);
  const [invoice, setInvoice] = useState<DemoInvoice>();
  const orders = tab === 'orders',
    storage = tab === 'storage';
  useEffect(() => {
    let live = true;
    setBusy(true);
    setIssue('');
    setResult(undefined);
    const timer = setTimeout(
      () => {
        const params = new URLSearchParams({
          page: String(page),
          filter,
          q: query.trim(),
        });
        void api
          .authenticated<Page<Member> | Page<Order>>(
            base + (orders ? 'orders' : 'members') + '?' + params,
          )
          .then((data) => {
            if (live) setResult(data);
          })
          .catch((e) => {
            if (live) setIssue(api.errorMessage(e));
          })
          .finally(() => {
            if (live) setBusy(false);
          });
      },
      query ? 250 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [orders, filter, query, page, revision]);
  async function openInvoice(code: string) {
    setIssue('');
    setLoadingInvoice(true);
    try {
      setInvoice(
        await api.authenticated<DemoInvoice>(base + 'invoices/' + code),
      );
    } catch (e) {
      setIssue(api.errorMessage(e));
    } finally {
      setLoadingInvoice(false);
    }
  }
  const hasActiveFilter = Boolean(query.trim()) || filter !== 'all';
  const EmptyIcon = storage ? HardDrive : orders ? ReceiptText : Users;
  return (
    <section className="admin-panel ac-records">
      <div className="admin-panel-heading">
        <div>
          <h2>
            {storage
              ? 'Dung lượng theo tài khoản'
              : orders
                ? 'Lịch sử giao dịch'
                : 'Đăng ký theo tài khoản'}
          </h2>
          <p>
            {storage
              ? 'Theo dõi mức sử dụng PingPong Cloud và phát hiện tài khoản sắp đầy hạn mức.'
              : orders
                ? 'Đối soát đơn thanh toán SePay và xem hóa đơn đã phát hành.'
                : 'Quản lý gói Cloud+, gia hạn, tặng thêm hoặc thu hồi thời hạn theo tài khoản.'}
          </p>
        </div>
        <div className="ac-search">
          <div className="ac-search-box">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              value={query}
              maxLength={100}
              aria-label="Tìm trong Cloud"
              placeholder={
                orders
                  ? 'Tên, email, mã đơn hoặc giao dịch'
                  : 'Tên, email hoặc ID tài khoản'
              }
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <select
            aria-label="Lọc danh sách"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">
              {orders ? 'Tất cả giao dịch' : 'Tất cả tài khoản'}
            </option>
            {Object.entries(orders ? orderLabels : memberFilters).map(
              ([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ),
            )}
          </select>
          {hasActiveFilter && (
            <button
              type="button"
              className="admin-button ac-clear-btn"
              onClick={() => {
                setQuery('');
                setFilter('all');
                setPage(1);
              }}
            >
              <X size={14} />
              Xóa lọc
            </button>
          )}
        </div>
      </div>
      {issue && (
        <p className="ac-message" role="alert">
          {issue}
        </p>
      )}
      {busy ? (
        <div className="ac-empty" role="status">
          <span className="ac-empty-icon is-loading">
            <RotateCw size={22} />
          </span>
          <strong>Đang tải dữ liệu Cloud…</strong>
          <span>Vui lòng chờ trong giây lát.</span>
        </div>
      ) : result && !result.items.length ? (
        <div className="ac-empty">
          <span className="ac-empty-icon">
            <EmptyIcon size={22} />
          </span>
          <strong>Không có kết quả phù hợp</strong>
          <span>
            {hasActiveFilter
              ? 'Thử thay đổi từ khóa tìm kiếm hoặc chọn bộ lọc khác.'
              : orders
                ? 'Chưa có đơn thanh toán PingPong Cloud nào được ghi nhận.'
                : 'Chưa có tài khoản nào trong danh sách này.'}
          </span>
          {hasActiveFilter && (
            <button
              type="button"
              className="admin-button"
              onClick={() => {
                setQuery('');
                setFilter('all');
                setPage(1);
              }}
            >
              Đặt lại bộ lọc
            </button>
          )}
        </div>
      ) : (
        result && (
          <div className="admin-table-wrap">
            <table>
              <thead>
                <tr>
                  {(orders
                    ? [
                        'Người mua',
                        'Mã đơn / giao dịch',
                        'Gói và số tiền',
                        'Trạng thái',
                        'Hóa đơn',
                      ]
                    : storage
                      ? [
                          'Tài khoản',
                          'Gói hiện tại',
                          'Dung lượng đã dùng',
                          'Mức sử dụng',
                          'Thao tác',
                        ]
                      : [
                          'Tài khoản',
                          'Gói hiện tại',
                          'Lần cấp gần nhất',
                          'Thời hạn',
                          'Thao tác',
                        ]
                  ).map((h) => (
                    <th scope="col" key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {orders
                  ? (result.items as Order[]).map((o) => (
                      <tr key={o.code}>
                        <td>
                          <div className="ac-user-cell">
                            <span className="ac-avatar" aria-hidden="true">
                              {initials(o.displayName)}
                            </span>
                            <div>
                              <strong>{o.displayName}</strong>
                              <small>{o.email}</small>
                            </div>
                          </div>
                        </td>
                        <td>
                          <code className="ac-code">{o.code}</code>
                          <small>
                            {o.transactionId
                              ? 'SePay ' + o.transactionId
                              : date(o.createdAt)}
                          </small>
                        </td>
                        <td>
                          <strong>{planLabel(o.planId)}</strong>
                          <small>{formatVnd(o.amount)}</small>
                        </td>
                        <td>
                          <span
                            className={
                              'ac-pill ' +
                              (o.state === 'paid'
                                ? 'good'
                                : o.state === 'pending'
                                  ? 'warn'
                                  : '')
                            }
                          >
                            {orderLabels[o.state]}
                          </span>
                          <small>{o.paidAt && date(o.paidAt)}</small>
                        </td>
                        <td>
                          {o.state === 'paid' ? (
                            <button
                              disabled={loadingInvoice}
                              className="admin-button"
                              onClick={() => void openInvoice(o.code)}
                            >
                              <ReceiptText size={16} />
                              Xem
                            </button>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))
                  : (result.items as Member[]).map((m) => {
                      const fraction = usage(m);
                      const full = fraction >= 0.9;
                      const mid = !full && fraction >= 0.7;
                      const pct = Math.min(999, Math.floor(fraction * 100));
                      return (
                        <tr key={m.id}>
                          <td>
                            <div className="ac-user-cell">
                              <span
                                className={'ac-avatar ' + m.tier}
                                aria-hidden="true"
                              >
                                {initials(m.displayName)}
                              </span>
                              <div>
                                <strong>{m.displayName}</strong>
                                <small>{m.email}</small>
                                {m.status !== 'active' && (
                                  <small className="ac-locked-tag">
                                    Đã khóa tài khoản
                                  </small>
                                )}
                              </div>
                            </div>
                          </td>
                          <td>
                            <span className={tierPill(m.tier)}>
                              {cloudName(m.tier)}
                            </span>
                          </td>
                          {storage ? (
                            <>
                              <td>
                                <div className="ac-usage">
                                  <div className="ac-usage-head">
                                    <strong>
                                      {formatBytes(Number(m.usedBytes))}
                                    </strong>
                                    <span>
                                      / {formatBytes(Number(m.limitBytes))}
                                    </span>
                                  </div>
                                  <progress
                                    className={full ? 'warn' : mid ? 'mid' : ''}
                                    value={Math.min(fraction, 1)}
                                    max={1}
                                    aria-label={
                                      'Dung lượng của ' + m.displayName
                                    }
                                  />
                                </div>
                              </td>
                              <td>
                                <span
                                  className={
                                    'ac-pill ' +
                                    (full ? 'warn' : mid ? 'plus' : 'good')
                                  }
                                >
                                  {pct}%
                                  {fraction > 1
                                    ? ' · Vượt hạn mức'
                                    : fraction === 1
                                      ? ' · Đã đầy'
                                      : full
                                        ? ' · Sắp đầy'
                                        : ''}
                                </span>
                              </td>
                            </>
                          ) : (
                            <>
                              <td>
                                {date(m.startedAt)}
                                <small>
                                  {m.source === 'manual'
                                    ? 'Admin cấp'
                                    : m.source === 'payment'
                                      ? 'Thanh toán SePay'
                                      : ''}
                                </small>
                              </td>
                              <td>
                                {date(m.revokedAt ?? m.expiresAt)}
                                <small>
                                  {m.tier === 'free'
                                    ? m.lastTier
                                      ? cloudName(m.lastTier) +
                                        (m.revokedAt
                                          ? ' · Đã thu hồi'
                                          : ' · Hết hạn')
                                      : 'Chưa đăng ký'
                                    : 'Còn hạn'}
                                </small>
                              </td>
                            </>
                          )}
                          <td>
                            <button
                              className={
                                'admin-button' +
                                (m.tier === 'free' ? ' primary' : '')
                              }
                              disabled={
                                m.status !== 'active' && m.tier === 'free'
                              }
                              onClick={() => manage(m)}
                            >
                              {m.tier === 'free' ? 'Cấp gói' : 'Quản lý'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
              </tbody>
            </table>
          </div>
        )
      )}
      <footer>
        <span>
          Trang {page}
          {result ? ` · ${count(result.items.length)} kết quả` : ''}
        </span>
        <button
          className="admin-button"
          disabled={busy || page <= 1}
          onClick={() => setPage((p) => p - 1)}
          aria-label="Trang trước"
        >
          <ArrowLeft size={16} />
          Trước
        </button>
        <button
          className="admin-button"
          disabled={busy || !result?.more}
          onClick={() => setPage((p) => p + 1)}
          aria-label="Trang sau"
        >
          Sau
          <ArrowRight size={16} />
        </button>
      </footer>
      {invoice && (
        <InvoiceDialog invoice={invoice} close={() => setInvoice(undefined)} />
      )}
    </section>
  );
}

export function AdminCloud({ refreshSeq }: { refreshSeq: number }) {
  const [tab, setTab] = useState<Tab>('summary');
  const [filter, setFilter] = useState('all');
  const [data, setData] = useState<Overview>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [version, setVersion] = useState(0);
  const [plan, setPlan] = useState<Plan>();
  const [member, setMember] = useState<Member>();
  const revision = refreshSeq + '-' + version;
  useEffect(() => {
    let live = true;
    setError('');
    void api
      .authenticated<Overview>(base + 'overview')
      .then((d) => {
        if (live) setData(d);
      })
      .catch((e) => {
        if (live) setError(api.errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [revision]);
  function go(t: Tab, f = 'all') {
    setTab(t);
    setFilter(f);
    setNotice('');
  }
  function close() {
    setPlan(undefined);
    setMember(undefined);
  }
  function done(message: string) {
    close();
    setVersion((v) => v + 1);
    setNotice(message);
  }
  return (
    <div className="ac">
      <div className="ac-toolbar">
        <div role="group" aria-label="Quản lý Cloud">
          {(Object.keys(tabs) as Tab[]).map((t) => {
            const Icon = tabIcons[t];
            return (
              <button key={t} aria-pressed={tab === t} onClick={() => go(t)}>
                <Icon size={15} aria-hidden="true" />
                {tabs[t]}
              </button>
            );
          })}
        </div>
        <button
          className="admin-button"
          onClick={() => {
            setVersion((v) => v + 1);
            setNotice('');
          }}
        >
          <RotateCw size={16} />
          Làm mới
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {notice && (
        <p role="status" className="ac-success">
          {notice}
        </p>
      )}
      {!data && !error && <p role="status">Đang tải thống kê…</p>}
      {tab === 'summary' ? (
        data && <Summary data={data} go={go} />
      ) : tab === 'plans' ? (
        data && <PlanCards plans={data.plans} edit={setPlan} />
      ) : (
        <Records
          key={tab + filter}
          tab={tab}
          initialFilter={filter}
          revision={revision}
          manage={setMember}
        />
      )}
      {plan && <EditPlan plan={plan} close={close} done={done} />}
      {member && <ManageMember member={member} close={close} done={done} />}
    </div>
  );
}
