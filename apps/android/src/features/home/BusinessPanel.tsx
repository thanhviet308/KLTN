import React, { useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import * as api from '../../api';
import { styles } from '../../styles';
import {
  formatOrderCountdown,
  formatVnd,
  planLabel,
  tierLabel,
  useBusinessCheckout,
  type BusinessBilling,
} from '../../../../../packages/contracts/src/use-business-checkout';

export function BusinessPanel() {
  const checkout = useBusinessCheckout(api.authenticated, api.errorMessage);
  const { status, order } = checkout;
  const [billing, setBilling] = useState<BusinessBilling>('yearly');

  const visiblePlans = status
    ? (['lite', 'pro'] as const)
        .map(tier =>
          status.plans.find(
            plan => plan.tier === tier && plan.billing === billing,
          ),
        )
        .filter((plan): plan is NonNullable<typeof plan> => Boolean(plan))
    : [];

  return (
    <View style={styles.accountOptionsStack}>
      <Text style={styles.formTitle}>PingPong Business</Text>
      <Text>
        Lite: 1 cộng đồng 1.000 người, tệp 25 MB &amp; 15 mẫu nhanh. Pro: 5 cộng
        đồng, phản hồi tự động, tệp 50 MB, 50 mẫu nhanh, huy hiệu &amp; 3 nền
        độc quyền.
      </Text>
      {status?.expiresAt && (
        <Text>
          {status.tier && Date.parse(status.expiresAt) > Date.now()
            ? `Đang dùng ${tierLabel(status.tier)} (${status.communitiesUsed}/${status.communityLimit} cộng đồng) · Còn hạn đến: `
            : 'Đã hết hạn vào: '}
          {new Date(status.expiresAt).toLocaleString('vi-VN')}
        </Text>
      )}
      {checkout.paid && (
        <Text accessibilityLiveRegion="polite">
          Đã nhận thanh toán và cập nhật gói Business.
        </Text>
      )}
      {!!checkout.error && (
        <Pressable accessibilityRole="button" onPress={checkout.retry}>
          <Text>{checkout.error} · Tải lại</Text>
        </Pressable>
      )}
      {!status && !checkout.error && <Text>Đang tải gói…</Text>}
      {!order ? (
        status && (
          <>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setBilling('yearly')}
                style={[
                  styles.accountOptionCard,
                  {
                    flex: 1,
                    opacity: billing === 'yearly' ? 1 : 0.65,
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
                    opacity: billing === 'monthly' ? 1 : 0.65,
                  },
                ]}
              >
                <Text style={styles.settingTitle}>Gói tháng</Text>
              </Pressable>
            </View>
            {visiblePlans.map(plan => {
              const isPro = plan.tier === 'pro';
              return (
                <Pressable
                  accessibilityRole="button"
                  key={plan.id}
                  style={styles.accountOptionCard}
                  disabled={checkout.busy}
                  onPress={() => void checkout.select(plan.id)}
                >
                  <View>
                    <Text style={styles.settingTitle}>
                      {isPro ? 'Pro' : 'Lite'} · {formatVnd(plan.amount)} /{' '}
                      {plan.days} ngày
                    </Text>
                    <Text>
                      {isPro
                        ? '5 cộng đồng · Tự động trả lời · Tệp 50 MB · 50 mẫu nhanh · Huy hiệu & 3 nền Pro'
                        : '1 cộng đồng · Tệp 25 MB · 15 mẫu nhanh'}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </>
        )
      ) : (
        <View style={styles.settingsCard}>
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
          <Text selectable>
            {order.bank} · {order.account}
          </Text>
          <Text selectable>Nội dung chuyển khoản: {order.code}</Text>
          <Text>
            {checkout.remainingSeconds !== null
              ? `Đang chờ xác nhận · Hết hạn sau ${formatOrderCountdown(checkout.remainingSeconds)}`
              : 'Đang chờ xác nhận từ ngân hàng…'}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={checkout.back}
            style={styles.accountOptionCard}
          >
            <Text>Quay lại chọn gói</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
