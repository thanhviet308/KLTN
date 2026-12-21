import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Calendar,
  Camera,
  Check,
  ChevronRight,
  Clock,
  Copy,
  Crown,
  Download,
  IdCard,
  KeyRound,
  LogOut,
  Mail,
  Monitor,
  MonitorSmartphone,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UserCog,
  UserPen,
} from 'lucide-react';
import type { BusinessCheckoutSignal } from '@chat/contracts';
import * as api from '../../lib/api';
import { isStandalone, supportsBadge } from '../../lib/pwa';
import {
  needsHomeScreen,
  supportsPush,
  wantsPush,
  togglePush,
} from '../../lib/push';
import { Avatar } from '../../components/Avatar';
import {
  MAX_AVATAR_SOURCE_BYTES,
  prepareAvatarDataUrl,
} from '../chat/image-upload';
import { copyPlainText } from '../chat/touch-message-gestures';
import { BusinessPanel } from './BusinessPanel';

export type ProfileSection =
  'avatar' | 'name' | 'password' | 'details' | 'business' | null;

export class UserFacingError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'UserFacingError';
  }
}

export function ProfileSettingsPanel({
  user,
  busy,
  isProBusiness,
  autoReplyEnabled,
  runningInDesktop,
  showBadge,
  onShowBadge,
  businessSignal,
  section,
  onSelectSection,
  onOpenAutoReply,
  onOpenSessions,
  onUser,
  onLogout,
  onError,
  onAction,
}: {
  user: api.User;
  busy: boolean;
  isProBusiness: boolean;
  autoReplyEnabled: boolean;
  runningInDesktop: boolean;
  showBadge: boolean;
  onShowBadge: (next: boolean) => void;
  businessSignal: BusinessCheckoutSignal;
  section: ProfileSection;
  onSelectSection: (next: ProfileSection) => void;
  onOpenAutoReply: () => void;
  onOpenSessions: () => void;
  onUser: (user: api.User) => void;
  onLogout: () => Promise<void>;
  onError: (message: string) => void;
  onAction: (
    work: () => Promise<void>,
    message: string,
    reload?: boolean,
  ) => Promise<boolean | undefined>;
}) {
  const [name, setName] = useState(user.displayName);
  const [requestingBadge, setRequestingBadge] = useState(false);
  const [push, setPush] = useState(() => wantsPush(user.id));
  const [switching, setSwitching] = useState(false);
  async function switchPush() {
    setSwitching(true);
    try {
      if (await togglePush(user.id, !push)) {
        setPush(!push);
        onError('');
      } else
        onError(
          'Hãy cho phép PingPong gửi thông báo trong cài đặt thiết bị hoặc trình duyệt.',
        );
    } catch {
      onError(
        'Chưa thể cập nhật thông báo. Kiểm tra kết nối và quyền thông báo, rồi thử lại.',
      );
    } finally {
      setSwitching(false);
    }
  }
  async function toggleBadge() {
    setRequestingBadge(true);
    try {
      if (!showBadge && Notification.permission !== 'granted') {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
          onError(
            'Cho phép thông báo cho PingPong trong Cài đặt để hiển thị số tin chưa đọc.',
          );
          return;
        }
      }
      localStorage.setItem(
        `pingpong-badge:${user.id}`,
        showBadge ? 'off' : 'on',
      );
      onShowBadge(!showBadge);
    } catch {
      onError('Chưa thể thay đổi huy hiệu trên thiết bị này.');
    } finally {
      setRequestingBadge(false);
    }
  }
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [copiedAccountId, setCopiedAccountId] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setName(user.displayName);
  }, [user.displayName]);

  function selectSection(next: ProfileSection) {
    onSelectSection(next);
    setName(user.displayName);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
  }

  return (
    <section className="profile-panel account-hub">
      {section === null ? (
        <div className="account-hub-stack">
          <div className="account-hero-card">
            <div className="account-hero-main">
              <div className="account-hero-avatar-wrap">
                <span className="peer-avatar account-hero-avatar">
                  <Avatar peer={user} />
                </span>
                <button
                  type="button"
                  className="account-avatar-edit-badge"
                  disabled={busy}
                  onClick={() => selectSection('avatar')}
                  aria-label="Thay đổi ảnh đại diện"
                  title="Đổi ảnh đại diện"
                >
                  <Camera size={14} aria-hidden="true" />
                </button>
              </div>
              <div className="account-hero-copy">
                <div className="account-hero-name-row">
                  <h2>{user.displayName}</h2>
                </div>
                <p className="account-hero-email">{user.email}</p>
                <div className="account-hero-pills">
                  {isProBusiness ? (
                    <span className="account-pill is-pro">
                      <Crown size={13} aria-hidden="true" />
                      Business Pro
                    </span>
                  ) : user.businessTier === 'lite' ? (
                    <span className="account-pill is-lite">
                      <Sparkles size={13} aria-hidden="true" />
                      Business Lite
                    </span>
                  ) : (
                    <span className="account-pill">Thành viên tiêu chuẩn</span>
                  )}
                  {user.role === 'admin' && (
                    <span className="account-pill is-admin">
                      <ShieldCheck size={13} aria-hidden="true" />
                      Quản trị viên
                    </span>
                  )}
                  <span className="account-pill is-muted">
                    <Calendar size={13} aria-hidden="true" />
                    Tham gia{' '}
                    {new Intl.DateTimeFormat('vi-VN').format(
                      new Date(user.createdAt),
                    )}
                  </span>
                </div>
              </div>
            </div>
            <div className="account-hero-actions">
              <button
                type="button"
                className="account-hero-btn"
                disabled={busy}
                onClick={() => selectSection('name')}
              >
                <UserPen size={15} aria-hidden="true" />
                Sửa tên
              </button>
            </div>
          </div>

          <button
            type="button"
            className="account-business-spotlight"
            disabled={busy}
            onClick={() => selectSection('business')}
          >
            <span className="account-spotlight-icon">
              <Crown size={22} aria-hidden="true" />
            </span>
            <span className="account-spotlight-copy">
              <strong>
                PingPong Business
                {isProBusiness ? (
                  <span className="account-spotlight-tag">Đang dùng Pro</span>
                ) : user.businessTier === 'lite' ? (
                  <span className="account-spotlight-tag">Đang dùng Lite</span>
                ) : (
                  <span className="account-spotlight-tag">Lite &amp; Pro</span>
                )}
              </strong>
              <small>
                {isProBusiness
                  ? 'Đang kích hoạt đặc quyền cộng đồng 1.000 người, tin nhắn nhanh và phản hồi tự động ngoài giờ.'
                  : 'Mở khóa cộng đồng tới 1.000 thành viên, tin nhắn nhanh & phản hồi tự động ngoài giờ.'}
              </small>
            </span>
            <span className="account-spotlight-arrow" aria-hidden="true">
              <ChevronRight size={20} />
            </span>
          </button>

          <div className="account-group">
            <h3 className="account-group-title">Hồ sơ cá nhân</h3>
            <div className="account-grid">
              <button
                type="button"
                className="account-card-tile"
                disabled={busy}
                onClick={() => selectSection('avatar')}
              >
                <span className="account-tile-icon tone-peach">
                  <Camera size={19} aria-hidden="true" />
                </span>
                <span className="account-tile-copy">
                  <strong>Ảnh đại diện</strong>
                  <small>
                    {user.avatarUrl
                      ? 'Đang dùng ảnh cá nhân · Nhấn để đổi hoặc gỡ'
                      : 'Đang dùng chữ cái mặc định · Tải ảnh lên'}
                  </small>
                </span>
                <ChevronRight
                  size={18}
                  className="account-tile-chevron"
                  aria-hidden="true"
                />
              </button>

              <button
                type="button"
                className="account-card-tile"
                disabled={busy}
                onClick={() => selectSection('name')}
              >
                <span className="account-tile-icon tone-sand">
                  <UserPen size={19} aria-hidden="true" />
                </span>
                <span className="account-tile-copy">
                  <strong>Tên hiển thị</strong>
                  <small>Hiện tại: {user.displayName}</small>
                </span>
                <ChevronRight
                  size={18}
                  className="account-tile-chevron"
                  aria-hidden="true"
                />
              </button>

              <button
                type="button"
                className="account-card-tile"
                disabled={busy}
                onClick={() => selectSection('details')}
              >
                <span className="account-tile-icon tone-sage">
                  <IdCard size={19} aria-hidden="true" />
                </span>
                <span className="account-tile-copy">
                  <strong>Thông tin tài khoản</strong>
                  <small>{user.email} · Mã định danh &amp; ngày tạo</small>
                </span>
                <ChevronRight
                  size={18}
                  className="account-tile-chevron"
                  aria-hidden="true"
                />
              </button>

              {isProBusiness && (
                <button
                  type="button"
                  className="account-card-tile"
                  disabled={busy}
                  onClick={onOpenAutoReply}
                >
                  <span className="account-tile-icon tone-gold">
                    <Clock size={19} aria-hidden="true" />
                  </span>
                  <span className="account-tile-copy">
                    <strong>
                      Phản hồi tự động &amp; Lễ tân AI
                      <span
                        className={`account-inline-status ${autoReplyEnabled ? 'is-on' : ''}`}
                      >
                        {autoReplyEnabled ? 'Đang bật' : 'Đang tắt'}
                      </span>
                    </strong>
                    <small>
                      Lịch trực 24/7 và tư vấn tự động theo tri thức cửa hàng
                    </small>
                  </span>
                  <ChevronRight
                    size={18}
                    className="account-tile-chevron"
                    aria-hidden="true"
                  />
                </button>
              )}
            </div>
          </div>

          <div className="account-group">
            <h3 className="account-group-title">
              Bảo mật &amp; Phiên đăng nhập
            </h3>
            <div className="account-grid">
              <button
                type="button"
                className="account-card-tile"
                disabled={busy}
                onClick={() => selectSection('password')}
              >
                <span className="account-tile-icon tone-terracotta">
                  <KeyRound size={19} aria-hidden="true" />
                </span>
                <span className="account-tile-copy">
                  <strong>Đổi mật khẩu</strong>
                  <small>
                    Cập nhật mật khẩu và đăng xuất khỏi các thiết bị cũ
                  </small>
                </span>
                <ChevronRight
                  size={18}
                  className="account-tile-chevron"
                  aria-hidden="true"
                />
              </button>

              <button
                type="button"
                className="account-card-tile"
                disabled={busy}
                onClick={onOpenSessions}
              >
                <span className="account-tile-icon tone-sage">
                  <MonitorSmartphone size={19} aria-hidden="true" />
                </span>
                <span className="account-tile-copy">
                  <strong>Thiết bị đang đăng nhập</strong>
                  <small>Kiểm tra lịch sử truy cập và đăng xuất từ xa</small>
                </span>
                <ChevronRight
                  size={18}
                  className="account-tile-chevron"
                  aria-hidden="true"
                />
              </button>
            </div>

            {!runningInDesktop &&
              (needsHomeScreen() ? (
                <div className="account-desktop-banner">
                  <span className="account-tile-icon tone-sage">
                    <Bell size={19} />
                  </span>
                  <span className="account-tile-copy">
                    <strong>Thông báo trên iPhone</strong>
                    <small>
                      Trong Safari, chọn Chia sẻ → Thêm vào Màn hình chính. Mở
                      PingPong từ biểu tượng mới để bật thông báo trên iOS 16.4
                      trở lên.
                    </small>
                  </span>
                </div>
              ) : (
                supportsPush() && (
                  <button
                    type="button"
                    className={`account-desktop-banner${push ? ' is-active' : ''}`}
                    aria-pressed={push}
                    disabled={switching}
                    onClick={switchPush}
                  >
                    <span className="account-tile-icon tone-sage">
                      <Bell size={19} aria-hidden="true" />
                    </span>
                    <span className="account-tile-copy">
                      <strong>Thông báo tin nhắn và cuộc gọi</strong>
                      <small>
                        Hiện tên người gửi trên thiết bị này khi PingPong chạy
                        nền hoặc đã đóng.
                      </small>
                    </span>
                    <span className="account-inline-status">
                      {switching ? 'Đang lưu…' : push ? 'Tắt' : 'Bật'}
                    </span>
                  </button>
                )
              ))}
            {runningInDesktop ? (
              <div className="account-desktop-banner is-active" role="status">
                <span className="account-tile-icon tone-sage">
                  <Monitor size={19} aria-hidden="true" />
                </span>
                <span className="account-tile-copy">
                  <strong>
                    Đang chạy trên PingPong Desktop
                    <span className="account-inline-status is-on">
                      Ứng dụng Máy tính
                    </span>
                  </strong>
                  <small>
                    Hỗ trợ thu nhỏ xuống khay hệ thống Windows, huy hiệu tin
                    nhắn chưa đọc và gọi thoại/video tối ưu.
                  </small>
                </span>
              </div>
            ) : isStandalone() ? (
              supportsBadge() && (
                <button
                  type="button"
                  className={`account-desktop-banner${showBadge ? ' is-active' : ''}`}
                  aria-pressed={showBadge}
                  disabled={requestingBadge}
                  onClick={toggleBadge}
                >
                  <span className="account-tile-icon tone-sage">
                    <Bell size={19} aria-hidden="true" />
                  </span>
                  <span className="account-tile-copy">
                    <strong>Số tin chưa đọc trên biểu tượng</strong>
                    <small>
                      Cần quyền thông báo. Số tin cập nhật khi PingPong đang mở.
                    </small>
                  </span>
                  <span className="account-inline-status">
                    {showBadge ? 'Tắt' : 'Bật'}
                  </span>
                </button>
              )
            ) : (
              <a
                className="account-desktop-banner"
                href="/download"
                target="_blank"
                rel="noopener noreferrer"
              >
                <span className="account-tile-icon tone-peach">
                  <Download size={19} aria-hidden="true" />
                </span>
                <span className="account-tile-copy">
                  <strong>Tải ứng dụng</strong>
                  <small>PingPong cho máy tính và điện thoại</small>
                </span>
                <ChevronRight size={18} aria-hidden="true" />
              </a>
            )}

            <button
              type="button"
              className="account-logout-bar"
              disabled={busy}
              onClick={() => void onAction(onLogout, '', false)}
            >
              <LogOut size={16} aria-hidden="true" />
              <span>Đăng xuất khỏi thiết bị này</span>
            </button>
          </div>
        </div>
      ) : section !== 'business' ? (
        <button
          type="button"
          className="account-back-btn"
          disabled={busy}
          onClick={() => selectSection(null)}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          <span>Quay lại Tài khoản</span>
        </button>
      ) : null}

      {section === 'business' && (
        <BusinessPanel
          user={user}
          signal={businessSignal}
          onBack={() => selectSection(null)}
          onOpenAutoReply={onOpenAutoReply}
          onPaid={(tier) => {
            const nextPro = tier === 'pro';
            if (
              user.isBusiness !== nextPro ||
              user.businessTier !== (tier ?? undefined)
            ) {
              onUser({
                ...user,
                isBusiness: nextPro,
                businessTier: tier ?? undefined,
              });
            }
          }}
        />
      )}

      {section === 'avatar' && (
        <div className="account-detail-card">
          <div className="account-detail-head">
            <span className="account-tile-icon tone-peach">
              <Camera size={20} aria-hidden="true" />
            </span>
            <div>
              <h2>Ảnh đại diện</h2>
              <p>
                Ảnh hiển thị trên hồ sơ cá nhân, danh bạ và mọi cuộc trò chuyện
                của bạn.
              </p>
            </div>
          </div>

          <div className="account-avatar-stage">
            <span className="peer-avatar profile-photo account-stage-photo">
              <Avatar peer={user} />
            </span>
            <div className="account-avatar-stage-info">
              <strong>{user.displayName}</strong>
              <small>
                Hỗ trợ PNG, JPEG, WebP hoặc BMP (tối đa 15 MB) · Tự động căn
                vuông &amp; tối ưu độ nét.
              </small>
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/bmp"
                hidden
                disabled={busy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file) return;
                  if (file.size > MAX_AVATAR_SOURCE_BYTES) {
                    onError('Ảnh quá lớn (hỗ trợ tối đa 15 MB).');
                    return;
                  }
                  void onAction(
                    async () => {
                      let image: string;
                      try {
                        image = await prepareAvatarDataUrl(file);
                      } catch (err) {
                        const code = err instanceof Error ? err.message : '';
                        if (code === 'AVATAR_EMPTY') {
                          throw new UserFacingError(
                            'Không thể tải lên tệp ảnh rỗng.',
                            { cause: err },
                          );
                        }
                        if (code === 'AVATAR_SOURCE_TOO_LARGE') {
                          throw new UserFacingError(
                            'Ảnh quá lớn (hỗ trợ tối đa 15 MB).',
                            { cause: err },
                          );
                        }
                        if (code === 'AVATAR_UNSUPPORTED_FORMAT') {
                          throw new UserFacingError(
                            'Vui lòng chọn tệp ảnh hợp lệ (PNG, JPEG, WebP hoặc BMP).',
                            { cause: err },
                          );
                        }
                        throw new UserFacingError(
                          'Không thể xử lý ảnh này. Hãy thử một ảnh PNG, JPEG hoặc WebP khác.',
                          { cause: err },
                        );
                      }
                      const result = await api.authenticated<{
                        user: api.User;
                      }>('/users/me/avatar', { image }, 'PATCH');
                      onUser(result.user);
                    },
                    'Đã đổi ảnh đại diện.',
                    false,
                  );
                }}
              />
              <div className="account-avatar-buttons">
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => avatarInputRef.current?.click()}
                >
                  <Upload size={16} aria-hidden="true" />
                  {busy ? 'Đang tải lên…' : 'Chọn ảnh mới'}
                </button>
                {user.avatarUrl && (
                  <button
                    type="button"
                    className="secondary account-danger-soft"
                    disabled={busy}
                    onClick={() =>
                      void onAction(
                        async () => {
                          const result = await api.authenticated<{
                            user: api.User;
                          }>('/users/me/avatar', undefined, 'DELETE');
                          onUser(result.user);
                        },
                        'Đã gỡ ảnh đại diện.',
                        false,
                      )
                    }
                  >
                    <Trash2 size={15} aria-hidden="true" />
                    Gỡ ảnh hiện tại
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {section === 'name' && (
        <div className="account-detail-card">
          <div className="account-detail-head">
            <span className="account-tile-icon tone-sand">
              <UserPen size={20} aria-hidden="true" />
            </span>
            <div>
              <h2>Tên hiển thị</h2>
              <p>
                Tên hiển thị giúp bạn bè và đồng nghiệp dễ dàng tìm thấy bạn
                trên PingPong.
              </p>
            </div>
          </div>
          <form
            className="account-clean-form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim() || name.trim().length > 100) {
                onError('Tên hiển thị cần từ 1 đến 100 ký tự.');
                return;
              }
              void onAction(
                async () => {
                  const result = await api.authenticated<{
                    user: api.User;
                  }>('/users/me', { displayName: name.trim() }, 'PATCH');
                  onUser(result.user);
                },
                'Đã lưu tên hiển thị.',
                false,
              );
            }}
          >
            <label>
              <span>
                Tên hiển thị của bạn
                <small>{name.trim().length}/100 ký tự</small>
              </span>
              <input
                value={name}
                maxLength={100}
                disabled={busy}
                placeholder="Nhập tên hiển thị…"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <div className="account-form-actions">
              <button
                className="primary"
                disabled={busy || name.trim() === user.displayName}
              >
                {busy ? 'Đang lưu…' : 'Lưu thay đổi'}
              </button>
              {name !== user.displayName && (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => setName(user.displayName)}
                >
                  Khôi phục
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {section === 'password' && (
        <div className="account-detail-card">
          <div className="account-detail-head">
            <span className="account-tile-icon tone-terracotta">
              <KeyRound size={20} aria-hidden="true" />
            </span>
            <div>
              <h2>Đổi mật khẩu</h2>
              <p>
                Sử dụng mật khẩu tối thiểu 8 ký tự để bảo vệ tài khoản an toàn.
              </p>
            </div>
          </div>
          <div className="account-security-note">
            <ShieldCheck size={17} aria-hidden="true" />
            <span>
              Sau khi đổi mật khẩu thành công, hệ thống sẽ tự động đăng xuất
              trên toàn bộ thiết bị đang đăng nhập.
            </span>
          </div>
          <form
            className="account-clean-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (newPassword !== confirmPassword) {
                onError('Mật khẩu xác nhận chưa khớp.');
                return;
              }
              void onAction(
                async () => {
                  await api.authenticated('/auth/change-password', {
                    currentPassword,
                    newPassword,
                    confirmPassword,
                  });
                  setCurrentPassword('');
                  setNewPassword('');
                  setConfirmPassword('');
                  api.clearSession();
                  await onLogout();
                },
                '',
                false,
              );
            }}
          >
            <label>
              <span>Mật khẩu hiện tại</span>
              <input
                type="password"
                autoComplete="current-password"
                required
                maxLength={128}
                disabled={busy}
                placeholder="Nhập mật khẩu đang dùng…"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
              />
            </label>
            <label>
              <span>Mật khẩu mới</span>
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                maxLength={128}
                disabled={busy}
                placeholder="Tối thiểu 8 ký tự…"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
              />
            </label>
            <label>
              <span>Xác nhận mật khẩu mới</span>
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                maxLength={128}
                disabled={busy}
                placeholder="Nhập lại mật khẩu mới…"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
              />
            </label>
            <div className="account-form-actions">
              <button className="primary" disabled={busy}>
                {busy ? 'Đang cập nhật…' : 'Cập nhật mật khẩu'}
              </button>
            </div>
          </form>
        </div>
      )}

      {section === 'details' && (
        <div className="account-detail-card">
          <div className="account-detail-head">
            <span className="account-tile-icon tone-sage">
              <IdCard size={20} aria-hidden="true" />
            </span>
            <div>
              <h2>Thông tin tài khoản</h2>
              <p>
                Chi tiết định danh và trạng thái gói dịch vụ của tài khoản
                PingPong.
              </p>
            </div>
          </div>

          <div className="account-info-grid">
            <div className="account-info-item">
              <span className="account-info-label">
                <UserCog size={14} aria-hidden="true" />
                Tên hiển thị
              </span>
              <strong>{user.displayName}</strong>
            </div>
            <div className="account-info-item">
              <span className="account-info-label">
                <Mail size={14} aria-hidden="true" />
                Địa chỉ Email
              </span>
              <strong>{user.email}</strong>
            </div>
            <div className="account-info-item">
              <span className="account-info-label">
                <Crown size={14} aria-hidden="true" />
                Gói tài khoản
              </span>
              <strong>
                {isProBusiness
                  ? 'PingPong Business Pro'
                  : user.businessTier === 'lite'
                    ? 'PingPong Business Lite'
                    : 'Tiêu chuẩn (Miễn phí)'}
              </strong>
            </div>
            <div className="account-info-item">
              <span className="account-info-label">
                <Calendar size={14} aria-hidden="true" />
                Ngày tham gia
              </span>
              <strong>
                {new Intl.DateTimeFormat('vi-VN', {
                  dateStyle: 'long',
                }).format(new Date(user.createdAt))}
              </strong>
            </div>
            <div className="account-info-item is-full">
              <span className="account-info-label">
                <ShieldCheck size={14} aria-hidden="true" />
                Mã tài khoản
              </span>
              <div className="account-uuid-row">
                <code>{user.id}</code>
                <button
                  type="button"
                  className="secondary account-copy-btn"
                  onClick={() => {
                    void copyPlainText(user.id).then((copied) => {
                      if (!copied) {
                        onError(
                          'Không thể sao chép tự động. Bạn có thể chọn và sao chép mã tài khoản trực tiếp.',
                        );
                        return;
                      }
                      setCopiedAccountId(true);
                      window.setTimeout(() => setCopiedAccountId(false), 2000);
                    });
                  }}
                >
                  {copiedAccountId ? (
                    <>
                      <Check size={14} aria-hidden="true" />
                      Đã sao chép
                    </>
                  ) : (
                    <>
                      <Copy size={14} aria-hidden="true" />
                      Sao chép
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
