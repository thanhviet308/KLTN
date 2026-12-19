import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  StyleSheet,
  Modal,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as api from '../../api';
import { UiGlyph } from '../../components/Icons';
import { styles } from '../../styles';
import { artwork, icons, rays } from './business-icons';
import {
  formatOrderCountdown,
  invoiceLines,
  formatVnd,
  planLabel,
  tierLabel,
  useBusinessCheckout,
  type BusinessPlan,
  type BusinessBilling,
  type BusinessCheckoutSignal,
  type BusinessTier,
} from '@chat/contracts';

const ink = '#302821';
const muted = '#716358';
const accent = '#b64719';
const border = '#e7ded3';

function Icon({
  name,
  color = accent,
  size = 17,
  back = false,
}: {
  name: keyof typeof icons;
  color?: string;
  size?: number;
  back?: boolean;
}) {
  return (
    <Image
      accessible={false}
      source={icons[name]}
      fadeDuration={0}
      style={[{ width: size, height: size, tintColor: color }, back && s.up]}
    />
  );
}

type Invoice = ReturnType<typeof useBusinessCheckout>['invoice'];

function BillingDialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  return (
    <Modal transparent animationType="fade" onRequestClose={close}>
      <View style={s.scrim}>
        <View style={s.dialog}>
          <View style={s.row}>
            <Text accessibilityRole="header" style={[s.planName, s.fill]}>
              {title}
            </Text>
            <Pressable
              accessibilityLabel="Đóng"
              accessibilityRole="button"
              onPress={close}
              style={s.close}
            >
              <UiGlyph name="close" color={ink} size={20} />
            </Pressable>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={s.form}
          >
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function InvoiceHistory({ invoices, invoiceError }: Invoice) {
  if (!invoices?.length) {
    return (
      <Text style={s.caption}>
        {invoiceError || (invoices ? 'Chưa có hóa đơn.' : 'Đang tải hóa đơn…')}
      </Text>
    );
  }
  return (
    <View style={s.form}>
      {invoices.map(row => (
        <Pressable
          key={row.number}
          accessibilityRole="button"
          style={({ pressed }) => [s.row, s.touch, pressed && styles.pressed]}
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
          <View style={s.fill}>
            <Text style={s.label}>{planLabel(row.planId)}</Text>
            <Text style={s.caption}>
              {new Date(row.issuedAt).toLocaleDateString('vi-VN')} ·{' '}
              {formatVnd(row.total)}
            </Text>
          </View>
          <Text style={s.link}>Xem</Text>
        </Pressable>
      ))}
    </View>
  );
}

function InvoiceOptions({
  invoice,
  busy,
}: {
  invoice: Invoice;
  busy: boolean;
}) {
  const { buyer, chooseBuyer, fields, setBuyer } = invoice;

  const [edit, setEdit] = useState<{ previous: Invoice['buyer'] }>();
  const [error, setError] = useState('');
  function cancel() {
    setBuyer(edit?.previous);
    setEdit(undefined);
  }
  function save() {
    if (!buyer) return;
    const validId =
      buyer.kind === 'personal' ? /^\d{12}$/ : /^\d{10}(-\d{3})?$/;
    if (
      !buyer.name.trim() ||
      !buyer.address.trim() ||
      !validId.test(buyer.identifier.trim())
    ) {
      setError(
        'Hãy nhập đủ thông tin và kiểm tra ' +
          fields[1].label.toLowerCase() +
          '.',
      );
      return;
    }
    setEdit(undefined);
  }
  return (
    <>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        style={({ pressed }) => [
          s.centerRow,
          s.touch,
          pressed && styles.pressed,
        ]}
        onPress={() => {
          setError('');
          setEdit({ previous: buyer });
          if (!buyer) chooseBuyer('personal');
        }}
      >
        <Icon name={buyer ? 'saved' : 'add'} />
        <Text style={s.navText} numberOfLines={1}>
          {buyer ? buyer.name + ' · Sửa' : 'Thêm thông tin hóa đơn'}
        </Text>
      </Pressable>
      {edit && buyer && (
        <BillingDialog title="Thông tin hóa đơn" close={cancel}>
          <Text style={s.body}>
            Chỉ nhập dữ liệu giả lập. Bỏ qua bước này để ghi “Bán cho người tiêu
            dùng” trên hóa đơn.
          </Text>
          <View style={s.row} accessibilityRole="radiogroup">
            {(['personal', 'business'] as const).map(kind => (
              <Pressable
                key={kind}
                disabled={busy}
                accessibilityRole="radio"
                accessibilityState={{ checked: buyer.kind === kind }}
                onPress={() => {
                  if (buyer.kind !== kind) chooseBuyer(kind);
                  setError('');
                }}
                style={({ pressed }) => [
                  s.fill,
                  s.secondary,
                  buyer.kind === kind && s.chosenKind,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={buyer.kind === kind ? s.link : s.label}>
                  {kind === 'personal' ? 'Cá nhân' : 'Doanh nghiệp'}
                </Text>
              </Pressable>
            ))}
          </View>
          {fields.map(field => (
            <View key={field.key} style={s.field}>
              <Text style={s.label}>{field.label}</Text>
              <TextInput
                accessibilityLabel={field.label}
                keyboardType={
                  field.key === 'identifier' && buyer.kind === 'personal'
                    ? 'number-pad'
                    : 'default'
                }
                maxLength={field.max}
                value={buyer[field.key]}
                onChangeText={text => setBuyer({ ...buyer, [field.key]: text })}
                style={s.input}
              />
            </View>
          ))}

          {!!error && (
            <Text accessibilityRole="alert" style={s.error}>
              {error}
            </Text>
          )}
          <View style={s.footer}>
            {edit.previous && (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  chooseBuyer();
                  setEdit(undefined);
                }}
                style={s.touch}
              >
                <Text style={s.link}>Xóa thông tin</Text>
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              onPress={cancel}
              style={s.secondary}
            >
              <Text style={s.label}>Hủy</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={save}
              style={[s.secondary, s.primary]}
            >
              <Text style={s.white}>Lưu thông tin</Text>
            </Pressable>
          </View>
        </BillingDialog>
      )}
    </>
  );
}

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
  const name = plan ? tierLabel(plan.tier) : 'Tiêu chuẩn';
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

  const creating = !!plan && pending?.id === plan.id;
  const disabled = included || !!pending;
  const checkColor = { free: '#1e826c', lite: '#5566bb', pro: '#c95219' }[tier];
  return (
    <View style={[s.plan, s[tier]]}>
      <View style={s.planTop}>
        <Image
          testID={`business-plan-art-${tier}`}
          accessible={false}
          source={artwork[tier]}
          fadeDuration={0}
          style={s.art}
          resizeMode="contain"
        />
        {current ? (
          <View style={[s.badge, s.current]}>
            <Icon name="badge" color="#176653" size={15} />
            <Text style={[s.badgeText, s.currentText]}>Đang dùng</Text>
          </View>
        ) : (
          tier === 'pro' && (
            <View style={s.badge}>
              <Text style={s.badgeText}>Đề xuất</Text>
            </View>
          )
        )}
      </View>
      <Text accessibilityRole="header" style={s.planName}>
        {name}
      </Text>
      <Text style={s.description}>
        {tier === 'free'
          ? 'Trò chuyện hằng ngày'
          : tier === 'lite'
            ? 'Cho lớp học và câu lạc bộ'
            : 'Quản lý nhiều cộng đồng'}
      </Text>
      <View style={s.priceRow}>
        <Text style={s.price}>{formatVnd(plan?.amount ?? 0)}</Text>
        <Text style={s.caption}>
          {!plan
            ? '/ trọn đời'
            : plan.billing === 'yearly'
              ? '/ năm'
              : '/ 30 ngày'}
        </Text>
      </View>
      {plan && (
        <>
          <View style={s.subprice}>
            {saving > 0 && monthly ? (
              <>
                <Text style={[s.caption, s.strike]}>
                  {formatVnd(monthly * 12)}
                </Text>
                <Text style={s.saving}>Tiết kiệm {formatVnd(saving)}</Text>
              </>
            ) : (
              <Text style={s.caption}>
                {plan.billing === 'monthly'
                  ? 'Gia hạn thủ công sau 30 ngày'
                  : 'Gia hạn thủ công sau 1 năm'}
              </Text>
            )}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled, busy: creating }}
            disabled={disabled}
            onPress={() => select(plan)}
            style={({ pressed }) => [
              s.action,
              tier === 'pro' && s.primary,
              disabled && s.disabled,
              pressed && styles.pressed,
            ]}
          >
            <Text
              style={[
                s.actionText,
                tier === 'pro' && s.white,
                disabled && s.disabledText,
              ]}
            >
              {included
                ? 'Đã bao gồm trong Pro'
                : creating
                  ? 'Đang tạo mã QR…'
                  : (current ? 'Gia hạn ' : 'Chọn ') + name}
            </Text>
            {!included && !creating && (
              <Icon
                name="arrow"
                size={16}
                color={disabled ? muted : tier === 'pro' ? '#fff' : accent}
              />
            )}
          </Pressable>
        </>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          (expanded ? 'Thu gọn' : 'Xem quyền lợi') + ' ' + name
        }
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        style={({ pressed }) => [
          s.centerRow,
          s.toggle,
          pressed && styles.pressed,
        ]}
      >
        <Text style={s.toggleText}>
          {expanded ? 'Thu gọn' : 'Xem quyền lợi'}
        </Text>
        <View style={expanded && s.up}>
          <UiGlyph name="chevronDown" color={muted} size={16} />
        </View>
      </Pressable>
      {expanded && (
        <View style={s.benefits}>
          {features.map(feature => (
            <View key={feature} style={s.benefit}>
              <Icon name="check" size={16} color={checkColor} />
              <Text style={[s.body, s.fill]}>{feature}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

export function BusinessPanel({
  onBack,
  user,
  signal,
  onPaid,
  onExpired,
  onOpenAutoReply,
}: {
  onBack?: () => void;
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

  const { history, setHistory } = checkout.invoice;
  const litePlan = status?.plans.find(
    plan => plan.tier === 'lite' && plan.billing === billing,
  );
  const proPlan = status?.plans.find(
    plan => plan.tier === 'pro' && plan.billing === billing,
  );

  const [pendingPlan, setPendingPlan] = useState<BusinessPlan>();
  function selectPlan(plan: BusinessPlan) {
    setPendingPlan(plan);
    void checkout.select(plan.id);
  }
  const active = isActive ? activeTier : null;

  return (
    <View style={s.stack}>
      <View style={s.nav}>
        {onBack && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Quay lại Tài khoản"
            style={({ pressed }) => [
              s.centerRow,
              s.touch,
              pressed && styles.pressed,
            ]}
            onPress={onBack}
          >
            <Icon name="arrow" back color="#624f42" />
            <Text style={s.navText}>Tài khoản</Text>
          </Pressable>
        )}
        {!order && (
          <Pressable
            accessibilityRole="button"
            style={({ pressed }) => [
              s.centerRow,
              s.history,
              pressed && styles.pressed,
            ]}
            onPress={() => setHistory(true)}
          >
            <Icon name="receipt" />
            <Text style={[s.navText, s.small]}>Hóa đơn của tôi</Text>
          </Pressable>
        )}
      </View>
      {history && !order && (
        <BillingDialog title="Hóa đơn của tôi" close={() => setHistory(false)}>
          <Text style={s.body}>
            Hóa đơn GTGT mô phỏng, không có giá trị pháp lý.
          </Text>
          <InvoiceHistory {...checkout.invoice} />
        </BillingDialog>
      )}
      <View style={s.hero}>
        {order ? (
          <Text accessibilityRole="header" style={s.title}>
            Thanh toán qua VietQR
          </Text>
        ) : (
          <View
            accessible
            accessibilityRole="header"
            accessibilityLabel="Chọn gói PingPong"
            style={s.heading}
          >
            <Text style={s.title}>Chọn gói</Text>
            <View>
              <Text style={[s.title, s.highlight]}>PingPong</Text>
              <Image
                source={rays}
                style={s.rays}
                accessible={false}
                fadeDuration={0}
              />
            </View>
          </View>
        )}
        <Text style={s.subtitle}>
          {order
            ? 'Quét mã bằng ứng dụng ngân hàng để kích hoạt gói.'
            : 'So sánh các gói dành cho cá nhân, nhóm và cộng đồng.'}
        </Text>
      </View>
      {hasExpiry && status?.expiresAt && (
        <View
          style={[
            s.card,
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
              style={[s.action, s.primary]}
            >
              <Text style={s.white}>Phản hồi tự động</Text>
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
          style={s.card}
        >
          <Text style={{ color: '#9f2920' }}>{checkout.error} · Thử lại</Text>
        </Pressable>
      )}

      {!status && !checkout.error && (
        <ActivityIndicator
          color="#ae451c"
          accessibilityLabel="Đang tải gói dịch vụ"
        />
      )}
      {!order ? (
        status && (
          <>
            <View style={s.controls}>
              <View
                style={s.period}
                accessibilityRole="radiogroup"
                accessibilityLabel="Chu kỳ thanh toán"
              >
                {(['monthly', 'yearly'] as const).map(period => {
                  const selected = billing === period;
                  return (
                    <Pressable
                      key={period}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: selected }}
                      disabled={checkout.busy}
                      style={({ pressed }) => [
                        s.segment,
                        selected && s.selected,
                        pressed && styles.pressed,
                      ]}
                      onPress={() => setBilling(period)}
                    >
                      <Text style={[s.periodText, selected && s.activePeriod]}>
                        {period === 'monthly' ? 'Theo tháng' : 'Theo năm'}
                      </Text>
                      {period === 'yearly' && (
                        <Text style={s.discount}>−17%</Text>
                      )}
                    </Pressable>
                  );
                })}
              </View>
              <InvoiceOptions invoice={checkout.invoice} busy={checkout.busy} />
            </View>
            <View style={s.plans}>
              <PlanCard active={active} select={selectPlan} />
              {[litePlan, proPlan].map(
                plan =>
                  plan && (
                    <PlanCard
                      key={plan.id}
                      plan={plan}
                      active={active}
                      monthly={
                        status.plans.find(
                          p => p.tier === plan.tier && p.billing === 'monthly',
                        )?.amount
                      }
                      pending={checkout.busy ? pendingPlan : undefined}
                      select={selectPlan}
                    />
                  ),
              )}
            </View>
            <View style={s.centerRow}>
              <Icon name="qr" color={muted} size={16} />
              <Text style={s.hint}>
                Thanh toán qua VietQR · Không tự động trừ tiền
              </Text>
            </View>
          </>
        )
      ) : (
        <View style={s.card}>
          <Text style={s.planName}>
            {order.planId ? planLabel(order.planId) : 'Chuyển khoản'} ·{' '}
            {formatVnd(order.amount)}
          </Text>
          <Image
            accessibilityLabel="Mã QR thanh toán SePay"
            resizeMode="contain"
            source={{ uri: order.qrUrl }}
            style={s.qr}
          />
          <Text selectable style={s.body}>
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
            style={s.action}
          >
            <Text style={s.actionText}>Đổi sang gói khác</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  stack: { gap: 20, paddingTop: 10, paddingBottom: 28 },
  fill: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  centerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  touch: { minHeight: 44, justifyContent: 'center' },
  up: { transform: [{ rotate: '180deg' }] },
  nav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
  },
  navText: { color: '#624f42', fontSize: 14, fontWeight: '600', flexShrink: 1 },
  history: {
    marginLeft: 'auto',
    borderRadius: 13,
    borderWidth: 1,
    borderColor: border,
    backgroundColor: '#fffdf9',
    minHeight: 44,
    paddingHorizontal: 9,
  },
  small: { fontSize: 13 },
  hero: { alignItems: 'center', gap: 10 },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: 7,
    flexWrap: 'wrap',
    paddingHorizontal: 17,
  },
  title: {
    fontSize: 29,
    fontWeight: '800',
    lineHeight: 36,
    color: ink,
    letterSpacing: -1.3,
    textAlign: 'center',
  },
  highlight: { color: accent },
  rays: { position: 'absolute', top: 1, right: -18, width: 17, height: 18 },
  subtitle: {
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
    color: muted,
    maxWidth: 265,
  },
  controls: { gap: 4 },
  period: {
    flexDirection: 'row',
    padding: 4,
    gap: 2,
    borderRadius: 15,
    backgroundColor: '#ede6dd',
  },
  segment: {
    flexGrow: 1,
    flexShrink: 1,
    minHeight: 44,
    paddingHorizontal: 5,
    paddingVertical: 4,
    borderRadius: 11,
    flexDirection: 'row',
    alignItems: 'center',
    alignContent: 'center',
    justifyContent: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  selected: { backgroundColor: '#fff', boxShadow: '0 2px 5px #542f111c' },
  periodText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6e5c4f',
    flexShrink: 1,
  },
  activePeriod: { color: '#342519' },
  discount: {
    backgroundColor: '#ffead7',
    color: '#a54013',
    fontSize: 12,
    fontWeight: '700',
    borderRadius: 7,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  plans: { gap: 18 },
  plan: {
    padding: 22,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: border,
    backgroundColor: '#fffefb',
    boxShadow: '0 4px 12px #49220406',
  },
  free: { backgroundImage: 'linear-gradient(162deg, #e6f6ef, #fffefb 25%)' },
  lite: { backgroundImage: 'linear-gradient(162deg, #e8edff, #fffefb 25%)' },
  pro: {
    backgroundImage: 'linear-gradient(162deg, #ffe6c3, #fffbf5 32%)',
    backgroundColor: '#fffbf5',
    borderColor: '#ed925b',
    borderWidth: 2,
    boxShadow: '0 10px 26px #ac501210',
  },
  planTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
    marginBottom: 8,
  },
  art: { width: 55, height: 46, marginLeft: -6, marginTop: -6 },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 99,
    paddingHorizontal: 11,
    paddingVertical: 6,
    backgroundColor: '#ffe0be',
  },
  badgeText: { color: '#95370d', fontSize: 12, fontWeight: '700' },
  current: { backgroundColor: '#d7f3e8' },
  currentText: { color: '#176653' },
  planName: {
    fontSize: 20,
    fontWeight: '800',
    lineHeight: 26,
    color: ink,
    letterSpacing: -0.7,
  },
  description: { marginTop: 4, fontSize: 14, color: muted, lineHeight: 21 },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    columnGap: 6,
    flexWrap: 'wrap',
    marginTop: 14,
  },
  price: {
    fontWeight: '800',
    fontSize: 30,
    color: ink,
    lineHeight: 38,
    letterSpacing: -1.35,
  },
  caption: { fontSize: 13, lineHeight: 20, color: muted },
  subprice: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 8,
    marginTop: 4,
    marginBottom: 20,
  },
  strike: { textDecorationLine: 'line-through' },
  saving: { fontSize: 13, fontWeight: '600', lineHeight: 20, color: accent },
  action: {
    minHeight: 46,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#ba4b1e',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    paddingHorizontal: 8,
    gap: 8,
  },
  actionText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#ac4014',
    flexShrink: 1,
    textAlign: 'center',
  },
  white: { color: '#fff', fontSize: 14, fontWeight: '700' },
  primary: {
    backgroundColor: accent,
    borderColor: accent,
    boxShadow: '0 4px 10px #a943181c',
  },
  disabled: {
    backgroundColor: '#f3efe9',
    borderColor: 'transparent',
    boxShadow: [],
  },
  disabledText: { color: '#746559' },
  toggle: { minHeight: 44, marginTop: 6, marginBottom: -12, gap: 6 },
  toggleText: { fontSize: 13, fontWeight: '600', color: muted },
  benefits: { gap: 10, marginTop: 16 },
  benefit: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  body: { fontSize: 14, lineHeight: 21, color: ink },
  hint: {
    fontSize: 12,
    lineHeight: 19,
    textAlign: 'center',
    color: muted,
    flexShrink: 1,
  },
  scrim: {
    flex: 1,
    backgroundColor: '#2c221961',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialog: {
    width: '94%',
    maxWidth: 500,
    maxHeight: '90%',
    padding: 16,
    backgroundColor: '#fffdf9',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: border,
  },
  close: {
    height: 44,
    width: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  form: { gap: 16, paddingTop: 8 },
  card: {
    borderWidth: 1,
    borderColor: border,
    padding: 16,
    backgroundColor: '#fffdf9',
    borderRadius: 18,
    gap: 10,
  },
  link: { fontSize: 14, fontWeight: '600', color: accent },
  label: { fontSize: 13, fontWeight: '600', color: '#4d392b' },
  field: { gap: 6 },
  input: {
    color: ink,
    fontSize: 16,
    minHeight: 44,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#dfd2c4',
    borderRadius: 10,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
    flexWrap: 'wrap',
  },
  secondary: {
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#e5d8c9',
    paddingHorizontal: 12,
  },
  chosenKind: { backgroundColor: '#fff0e1', borderColor: '#c45a24' },
  error: { fontSize: 14, color: '#9f2920' },
  qr: { width: '100%', maxWidth: 230, aspectRatio: 1, alignSelf: 'center' },
});
