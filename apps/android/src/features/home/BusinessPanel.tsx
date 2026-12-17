import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Pressable,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as api from '../../api';
import { BusinessBadge } from '../../components/Common';
import { styles } from '../../styles';
import {
  formatOrderCountdown,
  invoiceLines,
  formatVnd,
  planLabel,
  tierLabel,
  useBusinessCheckout,
  type BusinessBilling,
  type BusinessCheckoutSignal,
  type BusinessTier,
} from '@chat/contracts';

const FREE_PERKS = [
  'Nhóm tối đa 100 thành viên',
  'Gửi tệp tối đa 10 MB',
  '3 mẫu tin nhắn nhanh',
  '6 nền đoạn chat cơ bản',
];

const LITE_PERKS = [
  '1 cộng đồng (tối đa 1.000 người)',
  'Gửi tệp lớn tới 25 MB',
  '15 mẫu tin nhắn nhanh',
];

const PRO_PERKS = [
  '5 cộng đồng (1.000 người / nhóm)',
  'Phản hồi tự động ngoài giờ',
  'Gửi tệp lớn tới 50 MB',
  '50 mẫu tin nhắn nhanh',
  '3 nền đoạn chat độc quyền',
];

export function BusinessPanel({
  user,
  signal,
  onPaid,
  onExpired,
  onOpenAutoReply,
}: {
  user?: api.User;
  signal?: BusinessCheckoutSignal;
  onPaid?: (tier: BusinessTier | null) => void;
  onExpired?: () => void;
  onOpenAutoReply?: () => void;
}) {
  const onExpiredRef = useRef(onExpired);
  onExpiredRef.current = onExpired;

  const request = useCallback(async <T,>(path: string, body?: object) => {
    try {
      return await api.authenticated<T>(path, body);
    } catch (next) {
      if (next instanceof api.ApiError && next.status === 401) {
        onExpiredRef.current?.();
      }
      throw next;
    }
  }, []);

  const checkout = useBusinessCheckout(request, api.errorMessage, signal);
  const { status, order } = checkout;
  const {
    buyer,
    chooseBuyer,
    setBuyer,
    fields,
    history,
    setHistory,
    invoices,
    invoiceError,
  } = checkout.invoice;
  const [billing, setBilling] = useState<BusinessBilling>('yearly');

  const expiresMs = status?.expiresAt ? Date.parse(status.expiresAt) : NaN;
  const hasExpiry = Number.isFinite(expiresMs);
  const activeTier = status?.tier ?? null;
  const isActive = activeTier !== null && hasExpiry && expiresMs > Date.now();

  useEffect(() => {
    if (!status || !user) return;
    if (
      checkout.paid ||
      (status.tier === 'pro') !== Boolean(user.isBusiness) ||
      (status.tier ?? undefined) !== user.businessTier
    ) {
      onPaid?.(status.tier);
    }
  }, [checkout.paid, status, user, onPaid]);

  const litePlan = status?.plans.find(
    plan => plan.tier === 'lite' && plan.billing === billing,
  );
  const proPlan = status?.plans.find(
    plan => plan.tier === 'pro' && plan.billing === billing,
  );

  return (
    <View style={styles.accountOptionsStack}>
      <Text style={styles.formTitle}>PingPong Business</Text>
      <Text style={styles.settingCaption}>
        Mở rộng cộng đồng 1.000 thành viên, gửi tệp lớn, phản hồi tự động ngoài
        giờ và nhận diện Business Pro.
      </Text>

      {hasExpiry && status?.expiresAt && (
        <View
          style={[
            styles.settingsCard,
            {
              backgroundColor: isActive ? '#eef9f2' : '#fff8ec',
              borderColor: isActive ? '#b9dfc7' : '#efd5a4',
              gap: 6,
            },
          ]}
        >
          <Text
            style={{
              fontWeight: '700',
              color: isActive ? '#165b36' : '#8a5110',
            }}
          >
            {isActive && activeTier
              ? `Đang dùng ${tierLabel(activeTier)} · Hạn: ${new Date(status.expiresAt).toLocaleString('vi-VN')}`
              : `Đã hết hạn vào ${new Date(status.expiresAt).toLocaleString('vi-VN')}`}
          </Text>
          {isActive && (
            <Text style={{ fontSize: 12.5, color: '#28593c' }}>
              Cộng đồng: {status.communitiesUsed}/{status.communityLimit} · Tệp:{' '}
              {status.maxFileMb} MB · Mẫu nhanh: {status.quickReplyLimit}
            </Text>
          )}
          {isActive && activeTier === 'pro' && onOpenAutoReply && (
            <Pressable
              accessibilityRole="button"
              onPress={onOpenAutoReply}
              style={[styles.smallPrimary, { alignSelf: 'flex-start' }]}
            >
              <Text style={styles.smallPrimaryText}>Phản hồi tự động</Text>
            </Pressable>
          )}
        </View>
      )}

      {checkout.paid && (
        <View style={styles.listSuccessNotice}>
          <Text style={styles.successNoticeText}>
            Thanh toán thành công — Đã kích hoạt gói Business!
          </Text>
        </View>
      )}

      {!!checkout.error && (
        <Pressable
          accessibilityRole="button"
          onPress={checkout.retry}
          style={styles.accountOptionCard}
        >
          <Text style={{ color: '#9f2920' }}>{checkout.error} · Thử lại</Text>
        </Pressable>
      )}

      {!status && !checkout.error && <Text>Đang tải gói dịch vụ…</Text>}

      {!order ? (
        status && (
          <>
            <View style={{ gap: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={{ flex: 1 }}>
                  Ghi thông tin người mua trên hóa đơn (tùy chọn)
                </Text>
                <Switch
                  accessibilityLabel="Ghi thông tin người mua"
                  disabled={checkout.busy}
                  value={!!buyer}
                  onValueChange={on => chooseBuyer(on ? 'personal' : undefined)}
                />
              </View>
              {buyer && (
                <>
                  <Text>Hóa đơn mô phỏng · Chỉ nhập dữ liệu giả lập</Text>
                  <View style={{ flexDirection: 'row', gap: 16 }}>
                    {(['personal', 'business'] as const).map(kind => (
                      <Pressable
                        key={kind}
                        disabled={checkout.busy}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: buyer.kind === kind }}
                        onPress={() => {
                          if (buyer.kind !== kind) chooseBuyer(kind);
                        }}
                      >
                        <Text>
                          {buyer.kind === kind ? '◉ ' : '○ '}
                          {kind === 'personal' ? 'Cá nhân' : 'Doanh nghiệp'}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  {fields.map(field => (
                    <TextInput
                      key={field.key}
                      accessibilityLabel={field.label}
                      placeholder={field.label}
                      editable={!checkout.busy}
                      maxLength={field.max}
                      value={buyer[field.key]}
                      onChangeText={text =>
                        setBuyer({ ...buyer, [field.key]: text })
                      }
                      style={{
                        borderWidth: 1,
                        borderColor: '#aaa',
                        borderRadius: 8,
                        padding: 10,
                      }}
                    />
                  ))}
                </>
              )}
              <Pressable onPress={() => setHistory(!history)}>
                <Text style={styles.settingTitle}>
                  {history ? 'Ẩn hóa đơn' : 'Hóa đơn của tôi'}
                </Text>
              </Pressable>
              {history &&
                (invoiceError || !invoices?.length ? (
                  <Text>
                    {invoiceError ||
                      (invoices ? 'Chưa có hóa đơn.' : 'Đang tải…')}
                  </Text>
                ) : (
                  invoices.map(row => (
                    <Pressable
                      key={row.number}
                      onPress={() =>
                        Alert.alert(
                          'Hóa đơn GTGT mô phỏng',
                          'Không có giá trị pháp lý\n' +
                            invoiceLines(row)
                              .map(pair => pair.join(': '))
                              .join('\n'),
                        )
                      }
                    >
                      <Text>
                        {new Date(row.issuedAt).toLocaleDateString('vi-VN')} ·{' '}
                        {planLabel(row.planId)} · {formatVnd(row.total)} · Xem
                      </Text>
                    </Pressable>
                  ))
                ))}
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setBilling('yearly')}
                style={[
                  styles.accountOptionCard,
                  {
                    flex: 1,
                    borderColor: billing === 'yearly' ? '#b75020' : '#e5d8c8',
                    backgroundColor:
                      billing === 'yearly' ? '#fff6ec' : '#fffdf9',
                  },
                ]}
              >
                <Text style={styles.settingTitle}>Gói năm (-17%)</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => setBilling('monthly')}
                style={[
                  styles.accountOptionCard,
                  {
                    flex: 1,
                    borderColor: billing === 'monthly' ? '#b75020' : '#e5d8c8',
                    backgroundColor:
                      billing === 'monthly' ? '#fff6ec' : '#fffdf9',
                  },
                ]}
              >
                <Text style={styles.settingTitle}>Gói tháng</Text>
              </Pressable>
            </View>

            {/* Standard Free */}
            <View style={[styles.settingsCard, { gap: 6 }]}>
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <Text style={styles.settingTitle}>Tiêu chuẩn · 0đ</Text>
                <Text style={{ fontSize: 12, color: '#7c6755' }}>
                  {!isActive ? 'Đang dùng' : 'Mặc định'}
                </Text>
              </View>
              {FREE_PERKS.map(perk => (
                <Text key={perk} style={styles.settingCaption}>
                  ✓ {perk}
                </Text>
              ))}
            </View>

            {/* Business Lite */}
            {litePlan && (
              <View style={[styles.settingsCard, { gap: 8 }]}>
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <Text style={styles.settingTitle}>Business Lite</Text>
                  <Text style={{ fontWeight: '700', color: '#2d1d11' }}>
                    {formatVnd(litePlan.amount)} /{' '}
                    {billing === 'yearly' ? 'năm' : '30 ngày'}
                  </Text>
                </View>
                {LITE_PERKS.map(perk => (
                  <Text key={perk} style={styles.settingCaption}>
                    ✓ {perk}
                  </Text>
                ))}
                <Pressable
                  accessibilityRole="button"
                  disabled={checkout.busy || (isActive && activeTier === 'pro')}
                  onPress={() => void checkout.select(litePlan.id)}
                  style={[
                    styles.smallSecondary,
                    isActive && activeTier === 'pro' && { opacity: 0.55 },
                  ]}
                >
                  <Text style={styles.smallSecondaryText}>
                    {isActive && activeTier === 'pro'
                      ? 'Đã bao gồm trong gói Pro'
                      : isActive && activeTier === 'lite'
                        ? 'Gia hạn gói Lite'
                        : 'Chọn Business Lite'}
                  </Text>
                </Pressable>
              </View>
            )}

            {/* Business Pro */}
            {proPlan && (
              <View
                style={[
                  styles.settingsCard,
                  {
                    gap: 8,
                    borderColor: '#c55a27',
                    backgroundColor: '#fffaf4',
                  },
                ]}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 6,
                  }}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <Text style={styles.settingTitle}>Business Pro</Text>
                    <BusinessBadge compact />
                  </View>
                  <Text style={{ fontWeight: '800', color: '#a54216' }}>
                    {formatVnd(proPlan.amount)} /{' '}
                    {billing === 'yearly' ? 'năm' : '30 ngày'}
                  </Text>
                </View>
                <Text style={styles.settingCaption}>
                  ✓ Khung avatar ánh đồng &amp; vương miện góc phải
                </Text>
                {PRO_PERKS.map(perk => (
                  <Text key={perk} style={styles.settingCaption}>
                    ✓ {perk}
                  </Text>
                ))}
                <Pressable
                  accessibilityRole="button"
                  disabled={checkout.busy}
                  onPress={() => void checkout.select(proPlan.id)}
                  style={styles.primaryButton}
                >
                  <Text style={styles.primaryButtonText}>
                    {isActive && activeTier === 'pro'
                      ? 'Gia hạn Business Pro'
                      : 'Nâng cấp Business Pro'}
                  </Text>
                </Pressable>
              </View>
            )}
          </>
        )
      ) : (
        <View style={[styles.settingsCard, { gap: 8 }]}>
          <Text style={styles.settingTitle}>
            {order.planId ? planLabel(order.planId) : 'Chuyển khoản'} ·{' '}
            {formatVnd(order.amount)}
          </Text>
          <Image
            accessibilityLabel="Mã QR thanh toán SePay"
            resizeMode="contain"
            source={{ uri: order.qrUrl }}
            style={{ width: 220, height: 220, alignSelf: 'center' }}
          />
          <Text selectable style={styles.settingCaption}>
            Ngân hàng: {order.bank} · STK: {order.account}
          </Text>
          <Text selectable style={{ fontWeight: '700', color: '#2d1d11' }}>
            Nội dung chuyển khoản: {order.code}
          </Text>
          <Text style={{ color: '#165b36', fontSize: 12.5, fontWeight: '600' }}>
            {checkout.remainingSeconds !== null
              ? `Đang chờ xác nhận · Hết hạn sau ${formatOrderCountdown(checkout.remainingSeconds)}`
              : 'Đang chờ xác nhận từ ngân hàng…'}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={checkout.back}
            style={styles.smallSecondary}
          >
            <Text style={styles.smallSecondaryText}>Đổi sang gói khác</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
