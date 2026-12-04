import React from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import * as api from '../../api';
import { styles } from '../../styles';
import {
  formatVnd,
  planLabel,
  useBusinessCheckout,
} from '../../../../../packages/contracts/src/use-business-checkout';
export function BusinessPanel() {
  const checkout = useBusinessCheckout(api.authenticated, api.errorMessage);
  const { status, order } = checkout;
  return (
    <View style={styles.accountOptionsStack}>
      <Text style={styles.formTitle}>PingPong Business</Text>
      <Text>
        Nâng một nhóm đủ 100 thành viên thành cộng đồng tối đa 1.000 người. Gia
        hạn thủ công.
      </Text>
      {status?.expiresAt && (
        <Text>
          {Date.parse(status.expiresAt) > Date.now()
            ? 'Còn hạn đến: '
            : 'Đã hết hạn vào: '}
          {new Date(status.expiresAt).toLocaleString('vi-VN')}
        </Text>
      )}
      {checkout.paid && (
        <Text accessibilityLiveRegion="polite">
          Đã nhận thanh toán và cập nhật thời hạn Business.
        </Text>
      )}
      {!!checkout.error && (
        <Pressable accessibilityRole="button" onPress={checkout.retry}>
          <Text>{checkout.error} · Tải lại</Text>
        </Pressable>
      )}
      {!status && !checkout.error && <Text>Đang tải gói…</Text>}
      {!order ? (
        status?.plans.map(plan => (
          <Pressable
            accessibilityRole="button"
            key={plan.id}
            style={styles.accountOptionCard}
            disabled={checkout.busy}
            onPress={() => void checkout.select(plan.id)}
          >
            <View>
              <Text style={styles.settingTitle}>
                {planLabel(plan.id)} · {formatVnd(plan.amount)}
              </Text>
              <Text>{plan.days} ngày</Text>
            </View>
          </Pressable>
        ))
      ) : (
        <View style={styles.settingsCard}>
          <Text style={styles.settingTitle}>
            Chuyển khoản {formatVnd(order.amount)}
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
          <Text>Đang chờ xác nhận từ ngân hàng…</Text>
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
