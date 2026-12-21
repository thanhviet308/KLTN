import { BusinessPanel } from './BusinessPanel';
import type { BusinessCheckoutSignal } from '@chat/contracts';
import React, { useContext, useEffect, useState } from 'react';
import {
  Alert,
  AppState,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { launchImageLibrary } from 'react-native-image-picker';
import * as api from '../../api';
import { nativePush } from '../../push';
import { Avatar, InlineNotice, ScreenIntro } from '../../components/Common';
import { UiGlyph } from '../../components/Icons';
import { styles } from '../../styles';

const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };
const MAX_AVATAR_DATA_URI_LENGTH = 700000;

function CallScreenSetting() {
  const [allowed, setAllowed] = useState<boolean>();
  const supported = Platform.OS === 'android' && Number(Platform.Version) >= 34;
  useEffect(() => {
    const bridge = nativePush;
    if (!supported || !bridge?.canShowFullScreen) return;
    const refresh = () => {
      void bridge
        .canShowFullScreen()
        .then(setAllowed)
        .catch(() => setAllowed(undefined));
    };
    refresh();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
    });
    return () => listener.remove();
  }, [supported]);
  if (!supported || !nativePush?.openFullScreenSettings) return null;
  async function openSettings() {
    if (!(await nativePush?.openFullScreenSettings().catch(() => false))) {
      Alert.alert(
        'Cuộc gọi toàn màn hình',
        'Trong Cài đặt Android, tìm quyền thông báo toàn màn hình và chọn PingPong.',
      );
    }
  }
  return (
    <Pressable
      accessibilityRole="button"
      onPress={openSettings}
      style={({ pressed }) => [accStyles.tileCard, pressed && styles.pressed]}
    >
      <View style={[accStyles.tileIcon, accStyles.toneSage]}>
        <UiGlyph name="phone" color="#1f744c" size={17} />
      </View>
      <View style={accStyles.tileCopy}>
        <Text style={accStyles.tileTitle}>Cuộc gọi toàn màn hình</Text>
        <Text style={accStyles.tileSubtitle}>
          {allowed === true
            ? 'Đã cấp quyền hiển thị khi khóa máy'
            : 'Mở cài đặt để cho phép hiển thị khi khóa máy'}
        </Text>
      </View>
      <Text style={accStyles.chevronText}>›</Text>
    </Pressable>
  );
}

export function AccountScreen({
  active = true,
  user,
  onUser,
  onLogout,
  onExpired,
  onOpenAutoReply,
  onOpenSessions,
  onSubpageChange,
  autoReplyEnabled,
  businessSignal,
  openBusinessToken,
}: {
  active?: boolean;
  user: api.User;
  onUser: (user: api.User) => void;
  onLogout: () => Promise<void>;
  onExpired: () => void;
  onOpenAutoReply?: () => void;
  onOpenSessions?: () => void;
  onSubpageChange?: (inSubpage: boolean) => void;
  autoReplyEnabled?: boolean;
  businessSignal?: BusinessCheckoutSignal;
  openBusinessToken?: number;
}) {
  const insets = useContext(SafeAreaInsetsContext) ?? ZERO_INSETS;
  const [section, setSection] = useState<
    'main' | 'name' | 'password' | 'details' | 'business'
  >(() => (openBusinessToken ? 'business' : 'main'));
  const [name, setName] = useState(user.displayName);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const isProBusiness = Boolean(user.isBusiness || user.businessTier === 'pro');
  const isLiteBusiness = user.businessTier === 'lite';

  useEffect(() => {
    if (!openBusinessToken) return;
    setSection('business');
    setError('');
    setNotice('');
  }, [openBusinessToken]);

  useEffect(() => {
    onSubpageChange?.(section !== 'main');
  }, [onSubpageChange, section]);

  useEffect(() => {
    return () => {
      onSubpageChange?.(false);
    };
  }, [onSubpageChange]);

  function returnToAccount() {
    setSection('main');
    setError('');
    setNotice('');
  }

  useEffect(() => {
    if (!active || section === 'main') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      returnToAccount();
      return true;
    });
    return () => sub.remove();
  }, [active, section]);

  async function run(work: () => Promise<void>, success: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
      if (success) setNotice(success);
    } catch (next) {
      if (next instanceof api.ApiError && next.status === 401) onExpired();
      else setError(api.errorMessage(next));
    } finally {
      setBusy(false);
    }
  }

  function pickNewAvatar() {
    if (busy) return;
    void (async () => {
      const result = await launchImageLibrary({
        mediaType: 'photo',
        selectionLimit: 1,
        includeBase64: true,
        maxWidth: 512,
        maxHeight: 512,
        quality: 0.7,
        assetRepresentationMode: 'compatible',
      });
      if (result.didCancel) return;
      if (result.errorCode) {
        setError(result.errorMessage ?? 'Không thể chọn ảnh.');
        return;
      }
      const image = result.assets?.[0];
      if (!image?.base64) {
        setError('Không thể đọc ảnh đã chọn.');
        return;
      }
      const cleanBase64 = image.base64.replace(/\s+/g, '');
      const sniffedMime = api.detectImageMimeFromBase64(cleanBase64);
      const rawType = api.normalizeUploadMimeType(image.type);
      const normalizedType =
        sniffedMime ??
        (rawType === 'image/jpeg' ||
        rawType === 'image/png' ||
        rawType === 'image/webp'
          ? rawType
          : null);
      if (!normalizedType) {
        setError(
          'Định dạng ảnh chưa được hỗ trợ (kể cả HEIC/HEIF chưa chuyển đổi). Hãy chọn ảnh PNG, JPEG hoặc WebP.',
        );
        return;
      }
      const dataUri = `data:${normalizedType};base64,${cleanBase64}`;
      if (dataUri.length > MAX_AVATAR_DATA_URI_LENGTH) {
        setError(
          'Ảnh đại diện quá lớn. Vui lòng chọn ảnh có dung lượng nhỏ hơn hoặc định dạng JPEG.',
        );
        return;
      }
      await run(async () => {
        const updated = await api.authenticated<{ user: api.User }>(
          '/users/me/avatar',
          { image: dataUri },
          'PATCH',
        );
        onUser(updated.user);
      }, 'Đã cập nhật ảnh đại diện.');
    })().catch(next => setError(api.errorMessage(next)));
  }

  function confirmRemoveAvatar() {
    if (busy || !user.avatarUrl) return;
    Alert.alert('Gỡ ảnh đại diện?', 'Tài khoản sẽ hiển thị chữ cái mặc định.', [
      { text: 'Giữ lại', style: 'cancel' },
      {
        text: 'Gỡ ảnh',
        style: 'destructive',
        onPress: () =>
          void run(async () => {
            const result = await api.authenticated<{ user: api.User }>(
              '/users/me/avatar',
              undefined,
              'DELETE',
            );
            onUser(result.user);
          }, 'Đã gỡ ảnh đại diện.'),
      },
    ]);
  }

  const joinedLabel = user.createdAt
    ? new Intl.DateTimeFormat('vi-VN').format(new Date(user.createdAt))
    : '';

  return (
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={insets.top + 112}
      style={{ flex: 1 }}
    >
      <ScrollView
        key={section === 'business' ? 'business' : 'account'}
        contentContainerStyle={[
          accStyles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 16) + 20 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {section === 'main' && (
          <ScreenIntro
            eyebrow="KHÔNG GIAN CỦA BẠN"
            title="Tài khoản"
            caption="Quản lý hồ sơ cá nhân, đặc quyền Business và bảo mật phiên đăng nhập."
          />
        )}

        {!!notice && (
          <View style={styles.listSuccessNotice}>
            <Text style={styles.successNoticeText}>{notice}</Text>
          </View>
        )}
        {!!error && (
          <View style={styles.listNotice}>
            <InlineNotice message={error} />
          </View>
        )}

        {section === 'main' ? (
          <View style={accStyles.hubStack}>
            {/* Hero Profile Card */}
            <View style={accStyles.heroCard}>
              <View style={accStyles.heroMainRow}>
                <View style={accStyles.heroAvatarWrap}>
                  <Avatar peer={user} size={70} />
                  <Pressable
                    accessibilityLabel="Đổi ảnh đại diện"
                    disabled={busy}
                    onPress={pickNewAvatar}
                    style={accStyles.avatarEditBadge}
                  >
                    <UiGlyph name="plus" color="#ffffff" size={12} />
                  </Pressable>
                </View>
                <View style={accStyles.heroCopy}>
                  <Text numberOfLines={2} style={accStyles.heroName}>
                    {user.displayName}
                  </Text>
                  <Text numberOfLines={1} style={accStyles.heroEmail}>
                    {user.email}
                  </Text>
                  <View style={accStyles.heroPillsRow}>
                    {isProBusiness ? (
                      <View style={[accStyles.pill, accStyles.pillPro]}>
                        <Text style={accStyles.pillProText}>
                          ★ Business Pro
                        </Text>
                      </View>
                    ) : isLiteBusiness ? (
                      <View style={[accStyles.pill, accStyles.pillLite]}>
                        <Text style={accStyles.pillLiteText}>
                          ✦ Business Lite
                        </Text>
                      </View>
                    ) : (
                      <View style={accStyles.pill}>
                        <Text style={accStyles.pillText}>Tiêu chuẩn</Text>
                      </View>
                    )}
                    {!!joinedLabel && (
                      <View style={[accStyles.pill, accStyles.pillMuted]}>
                        <Text style={accStyles.pillMutedText}>
                          Tham gia {joinedLabel}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
              </View>
              <View style={accStyles.heroFooterActions}>
                <Pressable
                  disabled={busy}
                  onPress={() => {
                    setName(user.displayName);
                    setSection('name');
                  }}
                  style={({ pressed }) => [
                    accStyles.heroSecondaryBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <UiGlyph name="compose" color="#533a28" size={14} />
                  <Text style={accStyles.heroSecondaryBtnText}>
                    Sửa tên hiển thị
                  </Text>
                </Pressable>
                {!!user.avatarUrl && (
                  <Pressable
                    disabled={busy}
                    onPress={confirmRemoveAvatar}
                    style={({ pressed }) => [
                      accStyles.heroGhostDangerBtn,
                      pressed && styles.pressed,
                    ]}
                  >
                    <UiGlyph name="trash" color="#a13528" size={14} />
                    <Text style={accStyles.heroGhostDangerText}>Gỡ ảnh</Text>
                  </Pressable>
                )}
              </View>
            </View>

            {/* Business Spotlight Banner */}
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => setSection('business')}
              style={({ pressed }) => [
                accStyles.spotlightCard,
                pressed && styles.pressed,
              ]}
            >
              <View style={accStyles.spotlightIconBox}>
                <Text style={accStyles.spotlightCrownGlyph}>♛</Text>
              </View>
              <View style={accStyles.spotlightCopy}>
                <View style={accStyles.spotlightTitleRow}>
                  <Text style={accStyles.spotlightTitle}>
                    PingPong Business
                  </Text>
                  <View style={accStyles.spotlightTag}>
                    <Text style={accStyles.spotlightTagText}>
                      {isProBusiness
                        ? 'Đang dùng Pro'
                        : isLiteBusiness
                          ? 'Đang dùng Lite'
                          : 'Lite & Pro'}
                    </Text>
                  </View>
                </View>
                <Text style={accStyles.spotlightDesc}>
                  {isProBusiness
                    ? 'Đang kích hoạt cộng đồng 1.000 người, mẫu nhanh & tự động trả lời.'
                    : 'Mở khóa cộng đồng 1.000 thành viên, mẫu nhanh & đặc quyền Pro.'}
                </Text>
              </View>
              <Text style={accStyles.chevronText}>›</Text>
            </Pressable>

            {/* Group 1: Hồ sơ cá nhân */}
            <View style={accStyles.groupBlock}>
              <Text style={accStyles.groupLabel}>HỒ SƠ CÁ NHÂN</Text>

              <Pressable
                disabled={busy}
                onPress={pickNewAvatar}
                style={({ pressed }) => [
                  accStyles.tileCard,
                  pressed && styles.pressed,
                ]}
              >
                <View style={[accStyles.tileIcon, accStyles.tonePeach]}>
                  <UiGlyph name="plus" color="#b75020" size={17} />
                </View>
                <View style={accStyles.tileCopy}>
                  <Text style={accStyles.tileTitle}>Ảnh đại diện</Text>
                  <Text style={accStyles.tileSubtitle}>
                    {user.avatarUrl
                      ? 'Đang dùng ảnh cá nhân · Chạm để chọn ảnh mới'
                      : 'Đang dùng chữ cái mặc định · Tải ảnh từ thư viện'}
                  </Text>
                </View>
                <Text style={accStyles.chevronText}>›</Text>
              </Pressable>

              <Pressable
                disabled={busy}
                onPress={() => {
                  setName(user.displayName);
                  setSection('name');
                }}
                style={({ pressed }) => [
                  accStyles.tileCard,
                  pressed && styles.pressed,
                ]}
              >
                <View style={[accStyles.tileIcon, accStyles.toneSand]}>
                  <UiGlyph name="compose" color="#8f5c24" size={17} />
                </View>
                <View style={accStyles.tileCopy}>
                  <Text style={accStyles.tileTitle}>Tên hiển thị</Text>
                  <Text numberOfLines={1} style={accStyles.tileSubtitle}>
                    Hiện tại: {user.displayName}
                  </Text>
                </View>
                <Text style={accStyles.chevronText}>›</Text>
              </Pressable>

              <Pressable
                disabled={busy}
                onPress={() => setSection('details')}
                style={({ pressed }) => [
                  accStyles.tileCard,
                  pressed && styles.pressed,
                ]}
              >
                <View style={[accStyles.tileIcon, accStyles.toneSage]}>
                  <UiGlyph name="mail" color="#1f744c" size={17} />
                </View>
                <View style={accStyles.tileCopy}>
                  <Text style={accStyles.tileTitle}>Thông tin tài khoản</Text>
                  <Text numberOfLines={1} style={accStyles.tileSubtitle}>
                    {user.email} · Mã định danh & ngày tham gia
                  </Text>
                </View>
                <Text style={accStyles.chevronText}>›</Text>
              </Pressable>

              {isProBusiness && onOpenAutoReply && (
                <Pressable
                  disabled={busy}
                  onPress={onOpenAutoReply}
                  style={({ pressed }) => [
                    accStyles.tileCard,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={[accStyles.tileIcon, accStyles.toneGold]}>
                    <UiGlyph name="bell" color="#9c610d" size={17} />
                  </View>
                  <View style={accStyles.tileCopy}>
                    <View style={accStyles.tileTitleInline}>
                      <Text style={accStyles.tileTitle}>Phản hồi tự động</Text>
                      <View
                        style={[
                          accStyles.inlineStatusBadge,
                          autoReplyEnabled && accStyles.inlineStatusBadgeOn,
                        ]}
                      >
                        <Text
                          style={[
                            accStyles.inlineStatusText,
                            autoReplyEnabled && accStyles.inlineStatusTextOn,
                          ]}
                        >
                          {autoReplyEnabled ? 'Đang bật' : 'Đang tắt'}
                        </Text>
                      </View>
                    </View>
                    <Text style={accStyles.tileSubtitle}>
                      Lịch trực và tin nhắn trả lời ngoài giờ làm việc
                    </Text>
                  </View>
                  <Text style={accStyles.chevronText}>›</Text>
                </Pressable>
              )}
            </View>

            <CallScreenSetting />

            {/* Group 2: Bảo mật & Phiên đăng nhập */}
            <View style={accStyles.groupBlock}>
              <Text style={accStyles.groupLabel}>
                BẢO MẬT & PHIÊN ĐĂNG NHẬP
              </Text>

              <Pressable
                disabled={busy}
                onPress={() => setSection('password')}
                style={({ pressed }) => [
                  accStyles.tileCard,
                  pressed && styles.pressed,
                ]}
              >
                <View style={[accStyles.tileIcon, accStyles.toneTerracotta]}>
                  <UiGlyph name="lock" color="#ae3625" size={17} />
                </View>
                <View style={accStyles.tileCopy}>
                  <Text style={accStyles.tileTitle}>Đổi mật khẩu</Text>
                  <Text style={accStyles.tileSubtitle}>
                    Cập nhật mật khẩu và đăng xuất khỏi các thiết bị cũ
                  </Text>
                </View>
                <Text style={accStyles.chevronText}>›</Text>
              </Pressable>

              {onOpenSessions && (
                <Pressable
                  disabled={busy}
                  onPress={onOpenSessions}
                  style={({ pressed }) => [
                    accStyles.tileCard,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={[accStyles.tileIcon, accStyles.toneSage]}>
                    <UiGlyph name="search" color="#1f744c" size={17} />
                  </View>
                  <View style={accStyles.tileCopy}>
                    <Text style={accStyles.tileTitle}>
                      Thiết bị đang đăng nhập
                    </Text>
                    <Text style={accStyles.tileSubtitle}>
                      Kiểm tra phiên hoạt động và đăng xuất từ xa
                    </Text>
                  </View>
                  <Text style={accStyles.chevronText}>›</Text>
                </Pressable>
              )}

              <Pressable
                disabled={busy}
                onPress={() => void onLogout()}
                style={({ pressed }) => [
                  accStyles.logoutCard,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={accStyles.logoutCardText}>
                  Đăng xuất khỏi thiết bị này
                </Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View
            style={
              section === 'business'
                ? accStyles.businessWrap
                : accStyles.subPanelWrap
            }
          >
            {section !== 'business' && (
              <Pressable
                onPress={returnToAccount}
                style={({ pressed }) => [
                  accStyles.backPill,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={accStyles.backPillText}>‹ Quay lại Tài khoản</Text>
              </Pressable>
            )}

            {section === 'business' ? (
              <BusinessPanel
                onBack={returnToAccount}
                user={user}
                signal={businessSignal}
                onExpired={onExpired}
                onOpenAutoReply={onOpenAutoReply}
                onPaid={tier => {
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
            ) : section === 'name' ? (
              <View style={accStyles.detailCard}>
                <View style={accStyles.detailHead}>
                  <View style={[accStyles.tileIcon, accStyles.toneSand]}>
                    <UiGlyph name="compose" color="#8f5c24" size={18} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={accStyles.detailHeadTitle}>Tên hiển thị</Text>
                    <Text style={accStyles.detailHeadSub}>
                      Tên giúp bạn bè và đồng nghiệp nhận ra bạn trên PingPong.
                    </Text>
                  </View>
                </View>

                <View style={accStyles.fieldRowTop}>
                  <Text style={accStyles.fieldLabel}>Tên hiển thị của bạn</Text>
                  <Text style={accStyles.fieldCounter}>
                    {name.trim().length}/100 ký tự
                  </Text>
                </View>
                <TextInput
                  editable={!busy}
                  maxLength={100}
                  onChangeText={setName}
                  placeholder="Nhập tên hiển thị…"
                  placeholderTextColor="#9c8977"
                  style={accStyles.cleanInput}
                  value={name}
                />
                <Pressable
                  disabled={
                    busy || !name.trim() || name.trim() === user.displayName
                  }
                  onPress={() =>
                    void run(async () => {
                      const result = await api.authenticated<{
                        user: api.User;
                      }>('/users/me', { displayName: name.trim() }, 'PATCH');
                      onUser(result.user);
                    }, 'Đã lưu tên hiển thị.')
                  }
                  style={[
                    styles.primaryButton,
                    (busy ||
                      !name.trim() ||
                      name.trim() === user.displayName) &&
                      styles.disabled,
                  ]}
                >
                  <Text style={styles.primaryButtonText}>
                    {busy ? 'Đang lưu…' : 'Lưu thay đổi'}
                  </Text>
                </Pressable>
              </View>
            ) : section === 'password' ? (
              <View style={accStyles.detailCard}>
                <View style={accStyles.detailHead}>
                  <View style={[accStyles.tileIcon, accStyles.toneTerracotta]}>
                    <UiGlyph name="lock" color="#ae3625" size={18} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={accStyles.detailHeadTitle}>Đổi mật khẩu</Text>
                    <Text style={accStyles.detailHeadSub}>
                      Sử dụng mật khẩu tối thiểu 8 ký tự để bảo vệ tài khoản.
                    </Text>
                  </View>
                </View>

                <View style={accStyles.securityBanner}>
                  <Text style={accStyles.securityBannerText}>
                    Sau khi đổi mật khẩu thành công, hệ thống sẽ tự động đăng
                    xuất trên toàn bộ thiết bị đang đăng nhập.
                  </Text>
                </View>

                {(
                  [
                    [
                      'Mật khẩu hiện tại',
                      currentPassword,
                      setCurrentPassword,
                      'Nhập mật khẩu đang dùng…',
                    ],
                    [
                      'Mật khẩu mới',
                      newPassword,
                      setNewPassword,
                      'Tối thiểu 8 ký tự…',
                    ],
                    [
                      'Xác nhận mật khẩu mới',
                      confirmPassword,
                      setConfirmPassword,
                      'Nhập lại mật khẩu mới…',
                    ],
                  ] as const
                ).map(([label, value, setter, placeholder]) => (
                  <View key={label} style={{ gap: 6 }}>
                    <Text style={accStyles.fieldLabel}>{label}</Text>
                    <TextInput
                      editable={!busy}
                      maxLength={128}
                      onChangeText={setter}
                      placeholder={placeholder}
                      placeholderTextColor="#9c8977"
                      secureTextEntry
                      style={accStyles.cleanInput}
                      value={value}
                    />
                  </View>
                ))}
                <Pressable
                  disabled={
                    busy ||
                    !currentPassword ||
                    newPassword.length < 8 ||
                    !confirmPassword
                  }
                  onPress={() => {
                    if (newPassword !== confirmPassword) {
                      setError('Mật khẩu xác nhận chưa khớp.');
                      return;
                    }
                    void run(async () => {
                      await api.authenticated('/auth/change-password', {
                        currentPassword,
                        newPassword,
                        confirmPassword,
                      });
                      await onLogout();
                    }, '');
                  }}
                  style={[
                    styles.primaryButton,
                    (busy ||
                      !currentPassword ||
                      newPassword.length < 8 ||
                      !confirmPassword) &&
                      styles.disabled,
                  ]}
                >
                  <Text style={styles.primaryButtonText}>
                    {busy ? 'Đang cập nhật…' : 'Cập nhật mật khẩu'}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View style={accStyles.detailCard}>
                <View style={accStyles.detailHead}>
                  <View style={[accStyles.tileIcon, accStyles.toneSage]}>
                    <UiGlyph name="mail" color="#1f744c" size={18} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={accStyles.detailHeadTitle}>
                      Thông tin tài khoản
                    </Text>
                    <Text style={accStyles.detailHeadSub}>
                      Chi tiết định danh và trạng thái gói dịch vụ trên
                      PingPong.
                    </Text>
                  </View>
                </View>

                <View style={accStyles.infoBox}>
                  <Text style={accStyles.infoBoxLabel}>TÊN HIỂN THỊ</Text>
                  <Text selectable style={accStyles.infoBoxValue}>
                    {user.displayName}
                  </Text>
                </View>

                <View style={accStyles.infoBox}>
                  <Text style={accStyles.infoBoxLabel}>ĐỊA CHỈ EMAIL</Text>
                  <Text selectable style={accStyles.infoBoxValue}>
                    {user.email}
                  </Text>
                </View>

                <View style={accStyles.infoBox}>
                  <Text style={accStyles.infoBoxLabel}>GÓI TÀI KHOẢN</Text>
                  <Text style={accStyles.infoBoxValue}>
                    {isProBusiness
                      ? 'PingPong Business Pro'
                      : isLiteBusiness
                        ? 'PingPong Business Lite'
                        : 'Tiêu chuẩn (Miễn phí)'}
                  </Text>
                </View>

                {!!joinedLabel && (
                  <View style={accStyles.infoBox}>
                    <Text style={accStyles.infoBoxLabel}>NGÀY THAM GIA</Text>
                    <Text style={accStyles.infoBoxValue}>{joinedLabel}</Text>
                  </View>
                )}

                <View style={accStyles.infoBox}>
                  <Text style={accStyles.infoBoxLabel}>MÃ TÀI KHOẢN</Text>
                  <Text selectable style={accStyles.infoBoxCode}>
                    {user.id}
                  </Text>
                </View>
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const accStyles = StyleSheet.create({
  scrollContent: {
    paddingBottom: 28,
  },
  hubStack: {
    paddingHorizontal: 14,
    gap: 14,
  },
  heroCard: {
    padding: 16,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#e7d9c9',
    backgroundColor: '#fcf6ec',
    gap: 14,
  },
  heroMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  heroAvatarWrap: {
    position: 'relative',
    width: 70,
    height: 70,
  },
  avatarEditBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#b75020',
    borderWidth: 2,
    borderColor: '#fcf6ec',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  heroName: {
    fontSize: 19,
    fontWeight: '800',
    color: '#2b2018',
  },
  heroEmail: {
    fontSize: 13,
    color: '#7c6858',
  },
  heroPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  pill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#e4d6c5',
    backgroundColor: '#ffffff',
  },
  pillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#5c493a',
  },
  pillPro: {
    backgroundColor: '#fdf1d6',
    borderColor: '#e2be78',
  },
  pillProText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#824f08',
  },
  pillLite: {
    backgroundColor: '#fbeee4',
    borderColor: '#ebc5ac',
  },
  pillLiteText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#a34419',
  },
  pillMuted: {
    backgroundColor: '#f5ece1',
    borderColor: '#e6d8c8',
  },
  pillMutedText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#7a6656',
  },
  heroFooterActions: {
    flexDirection: 'row',
    gap: 8,
  },
  heroSecondaryBtn: {
    flex: 1,
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#dfd0be',
    backgroundColor: '#ffffff',
    paddingHorizontal: 12,
  },
  heroSecondaryBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#463528',
  },
  heroGhostDangerBtn: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#e7c2b9',
    backgroundColor: '#fff6f4',
    paddingHorizontal: 12,
  },
  heroGhostDangerText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#a13528',
  },
  spotlightCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 15,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: '#e5c69b',
    backgroundColor: '#fcf2df',
  },
  spotlightIconBox: {
    width: 44,
    height: 44,
    borderRadius: 13,
    backgroundColor: '#c36424',
    alignItems: 'center',
    justifyContent: 'center',
  },
  spotlightCrownGlyph: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: '800',
  },
  spotlightCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  spotlightTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  spotlightTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#2e2015',
  },
  spotlightTag: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(183, 80, 32, 0.14)',
  },
  spotlightTagText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#9f4015',
  },
  spotlightDesc: {
    fontSize: 12,
    lineHeight: 17,
    color: '#6f5843',
  },
  groupBlock: {
    gap: 8,
  },
  groupLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    color: '#87715f',
    marginLeft: 4,
    marginTop: 2,
  },
  tileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 68,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#e8ddd0',
    backgroundColor: '#fffdf9',
  },
  tileIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tonePeach: {
    backgroundColor: '#fceee5',
    borderColor: '#efcbb6',
  },
  toneSand: {
    backgroundColor: '#f8efe1',
    borderColor: '#e7d3b5',
  },
  toneSage: {
    backgroundColor: '#e9f5ee',
    borderColor: '#c3e1cf',
  },
  toneGold: {
    backgroundColor: '#fef4df',
    borderColor: '#eccd8f',
  },
  toneTerracotta: {
    backgroundColor: '#fdede8',
    borderColor: '#edc3b8',
  },
  tileCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  tileTitleInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexWrap: 'wrap',
  },
  tileTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#2c2018',
  },
  tileSubtitle: {
    fontSize: 12,
    lineHeight: 16.5,
    color: '#826d5c',
  },
  inlineStatusBadge: {
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: 999,
    backgroundColor: '#f2eae0',
  },
  inlineStatusBadgeOn: {
    backgroundColor: '#e4f4eb',
  },
  inlineStatusText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#786555',
  },
  inlineStatusTextOn: {
    color: '#1d734a',
  },
  chevronText: {
    fontSize: 22,
    lineHeight: 24,
    fontWeight: '600',
    color: '#b75020',
  },
  logoutCard: {
    minHeight: 46,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e7c2b9',
    backgroundColor: '#fff6f4',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  logoutCardText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#a62b1f',
  },
  businessWrap: { paddingHorizontal: 14 },
  subPanelWrap: {
    paddingHorizontal: 14,
    paddingTop: 12,
    gap: 12,
  },
  backPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#e3d5c5',
    backgroundColor: '#fffdf9',
  },
  backPillText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#5b4636',
  },
  detailCard: {
    padding: 18,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#e8ddd0',
    backgroundColor: '#fffdf9',
    gap: 14,
  },
  detailHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#f0e6da',
  },
  detailHeadTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#2b2018',
  },
  detailHeadSub: {
    fontSize: 12.5,
    lineHeight: 18,
    color: '#7c6858',
    marginTop: 2,
  },
  fieldRowTop: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#3a2b20',
  },
  fieldCounter: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#8a7563',
  },
  cleanInput: {
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#dfd1c0',
    backgroundColor: '#ffffff',
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontSize: 14.5,
    color: '#2c2018',
  },
  securityBanner: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e6d4bc',
    backgroundColor: '#fbf3e6',
  },
  securityBannerText: {
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 18,
    color: '#6b4924',
  },
  infoBox: {
    padding: 13,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: '#ede2d4',
    backgroundColor: '#fcf8f2',
    gap: 4,
  },
  infoBoxLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#836e5c',
    letterSpacing: 0.4,
  },
  infoBoxValue: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#2c2018',
  },
  infoBoxCode: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#4a392c',
  },
});
