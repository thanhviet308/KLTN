import React from 'react';
import {
  Alert,
  Image,
  ScrollView,
  FlatList,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  cloudLinks,
  cloudTabs,
  cloudUsageLabel,
  type CloudTab,
  cloudName,
  cloudFileLimit,
  type CloudUsage,
} from '@chat/contracts/cloud';
import { useCloudLibrary } from '@chat/contracts/use-cloud';
import { useCloudOrganizer } from '@chat/contracts/use-cloud-organizer';
import { useCloudCheckout } from '@chat/contracts/use-cloud-checkout';
import {
  formatVnd,
  planLabel,
  formatOrderCountdown,
} from '@chat/contracts/business-rules';
import { invoiceLines } from '@chat/contracts/use-business-checkout';
import * as api from '../../api';
import { UiGlyph } from '../../components/Icons';

export function CloudAvatar({ size }: { size: number }) {
  return (
    <View
      style={[s.avatar, { width: size, height: size, borderRadius: size / 2 }]}
    >
      <Text style={s.icon}>☁</Text>
    </View>
  );
}

export function CloudMeter({ usage }: { usage?: CloudUsage }) {
  return (
    <Text>
      {cloudUsageLabel(usage)} · {cloudName(usage?.tier)}
    </Text>
  );
}

function Checkout({ onPaid }: { onPaid: () => void }) {
  const {
    status,
    plans,
    billing,
    setBilling,
    busy,
    buy,
    order,
    paid,
    remaining,
    error,
    back,
    retry,
    invoices,
  } = useCloudCheckout(api, onPaid);
  return (
    <ScrollView>
      {error ? (
        <Pressable style={s.row} onPress={retry}>
          <Text style={s.link}>{error} Thử lại</Text>
        </Pressable>
      ) : null}
      {paid ? <Text style={s.status}>Đã cập nhật gói Cloud.</Text> : null}
      {order ? (
        <View style={s.payment}>
          {remaining > 0 ? (
            <>
              <Image
                style={s.qr}
                source={{ uri: order.qrUrl }}
                resizeMode="contain"
              />
              <Text selectable style={s.title}>
                {formatVnd(order.amount)}
              </Text>
              <Text selectable style={s.label}>
                {order.bank} · {order.account}
              </Text>
              <Text selectable style={s.label}>
                Nội dung chuyển khoản {order.code}
              </Text>
              <Text style={s.meta}>
                Chờ SePay xác nhận · {formatOrderCountdown(remaining)}
              </Text>
            </>
          ) : (
            <Text>
              Mã QR hết hạn. Kiểm tra thanh toán trước khi tạo mã mới.
            </Text>
          )}
          <Pressable style={s.row} onPress={back}>
            <Text style={s.link}>Quay lại chọn gói</Text>
          </Pressable>
        </View>
      ) : status ? (
        <View>
          <Text style={s.status}>
            {cloudName(status.tier)} ·{' '}
            {status.expiresAt
              ? 'Hạn dùng ' +
                new Date(status.expiresAt).toLocaleDateString('vi-VN')
              : '500 MB miễn phí'}
          </Text>
          <View style={s.tabs}>
            {(['monthly', 'yearly'] as const).map(p => (
              <Pressable
                key={p}
                disabled={busy}
                style={[s.tab, billing === p && s.active]}
                onPress={() => setBilling(p)}
              >
                <Text style={[s.label, billing === p && s.white]}>
                  {p === 'monthly' ? 'Theo tháng' : 'Theo năm'}
                </Text>
              </Pressable>
            ))}
          </View>
          {!plans.length && (
            <Text style={s.status}>Các gói Cloud đang tạm ngừng bán.</Text>
          )}
          {plans.map(plan => (
            <View key={plan.id} style={s.row}>
              <Text style={s.title}>
                {cloudName(plan.tier)} · {plan.limitBytes / 1024 ** 3} GB
              </Text>
              <Text style={s.meta}>
                Ảnh gốc · Tệp đến {cloudFileLimit(plan.maxFileMb)} · Khôi phục
                trong {plan.trashDays} ngày · Thư mục cá nhân
              </Text>
              <Text style={s.status}>
                {formatVnd(plan.amount)} / {plan.days} ngày
              </Text>
              {status.tier === 'max' && plan.tier === 'plus' ? null : (
                <Pressable
                  accessibilityRole="button"
                  style={[s.tab, s.active]}
                  disabled={busy}
                  onPress={() => void buy(plan)}
                >
                  <Text style={[s.label, s.white]}>
                    {status.tier === plan.tier ? 'Gia hạn' : 'Nâng cấp'}
                  </Text>
                </Pressable>
              )}
            </View>
          ))}
          <Text style={s.meta}>
            Độc lập với Business. Khi hết hạn, bạn vẫn tải và xóa tệp được. Vượt
            500 MB sẽ tạm dừng tải lên.
          </Text>
          {invoices.map(row => (
            <Pressable
              key={row.number}
              style={s.row}
              onPress={() =>
                Alert.alert(
                  'Hóa đơn mô phỏng',
                  invoiceLines(row)
                    .map(pair => pair.join(' · '))
                    .join('\n'),
                )
              }
            >
              <Text style={s.link}>
                {planLabel(row.planId)} · {formatVnd(row.total)}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}

function Organizer({
  conversationId,
  paid,
  onOpen,
  onRestored,
}: {
  conversationId: string;
  paid: boolean;
  onOpen: (item: api.Message) => void;
  onRestored: () => void;
}) {
  const lib = useCloudOrganizer<api.Message>(api, conversationId, onRestored);
  const [moving, setMoving] = React.useState<string>();
  const destinations = lib.folders.filter(f => f.id !== lib.folder);
  const tabs = [
    { id: '', name: 'Tất cả' },
    { id: 'trash', name: 'Thùng rác' },
    ...lib.folders,
  ];
  return (
    <>
      <View>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          horizontal
          showsHorizontalScrollIndicator={false}
        >
          {tabs.map(f => (
            <Pressable
              key={f.id}
              disabled={lib.busy}
              style={[s.chip, lib.folder === f.id && s.active]}
              accessibilityRole="tab"
              accessibilityState={{ selected: lib.folder === f.id }}
              onPress={() => {
                setMoving(undefined);
                lib.select(f.id);
              }}
            >
              <Text style={[s.label, lib.folder === f.id && s.white]}>
                {f.name}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
      {lib.trash ? (
        <Text style={s.meta}>
          Chỉ hiển thị nội dung còn hạn khôi phục theo gói tại thời điểm xóa.
        </Text>
      ) : (
        <>
          {paid ? (
            <View style={s.inline}>
              <TextInput
                maxLength={64}
                value={lib.name}
                style={[s.search, s.fill]}
                onChangeText={lib.setName}
                placeholder="Tên thư mục mới"
                accessibilityLabel="Tên thư mục mới"
                placeholderTextColor="#765f53"
              />
              <Pressable
                style={s.action}
                disabled={lib.busy || !lib.name.trim()}
                onPress={() => void lib.create()}
              >
                <Text style={s.link}>Tạo</Text>
              </Pressable>
            </View>
          ) : (
            <Text style={s.meta}>
              Nâng cấp Cloud+ để tạo thư mục và sắp xếp nội dung.
            </Text>
          )}
          {lib.folder ? (
            <Pressable
              style={s.action}
              disabled={lib.busy}
              onPress={() =>
                Alert.alert(
                  'Xóa thư mục?',
                  'Nội dung vẫn được giữ trong Cloud.',
                  [
                    { text: 'Hủy', style: 'cancel' },
                    {
                      text: 'Xóa thư mục',
                      style: 'destructive',
                      onPress: () => void lib.remove(),
                    },
                  ],
                )
              }
            >
              <Text style={s.link}>Xóa thư mục</Text>
            </Pressable>
          ) : null}
        </>
      )}
      {lib.error ? (
        <Pressable style={s.row} onPress={lib.retry}>
          <Text style={s.link}>{lib.error} Thử tải lại</Text>
        </Pressable>
      ) : null}
      <FlatList
        data={lib.items}
        keyExtractor={item => item.id}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          !lib.busy && !lib.error ? (
            <Text style={s.status}>Chưa có nội dung.</Text>
          ) : undefined
        }
        ListFooterComponent={
          lib.busy ? (
            <Text style={s.status}>Đang tải…</Text>
          ) : lib.cursor ? (
            <Pressable style={s.action} onPress={lib.loadMore}>
              <Text style={s.link}>Tải thêm</Text>
            </Pressable>
          ) : undefined
        }
        renderItem={({ item }) => (
          <View style={s.row}>
            <View style={s.inline}>
              <Pressable
                style={s.fill}
                disabled={lib.trash || !item.content?.attachmentId}
                onPress={() => onOpen(item)}
              >
                <Text
                  style={
                    item.content?.attachmentId && !lib.trash ? s.link : s.label
                  }
                  selectable
                  numberOfLines={4}
                >
                  {item.content?.fileName ?? item.body ?? 'Vị trí'}
                </Text>
                <Text style={s.meta}>
                  {new Date(
                    item.deletedAt ?? item.createdAt,
                  ).toLocaleDateString('vi-VN')}
                </Text>
              </Pressable>
              {lib.trash ? (
                <Pressable
                  style={s.action}
                  disabled={lib.busy}
                  onPress={() => void lib.restore(item.id)}
                >
                  <Text style={s.link}>Khôi phục</Text>
                </Pressable>
              ) : lib.folder || (paid && destinations.length > 0) ? (
                <Pressable
                  style={s.action}
                  disabled={lib.busy}
                  onPress={() =>
                    setMoving(moving === item.id ? undefined : item.id)
                  }
                >
                  <Text style={s.link}>
                    {moving === item.id ? 'Hủy' : 'Chuyển…'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            {moving === item.id ? (
              <View>
                {lib.folder ? (
                  <Pressable
                    style={s.action}
                    disabled={lib.busy}
                    onPress={() => void lib.move(item.id, null)}
                  >
                    <Text style={s.link}>Bỏ khỏi thư mục</Text>
                  </Pressable>
                ) : null}
                {paid &&
                  destinations.map(f => (
                    <Pressable
                      key={f.id}
                      style={s.action}
                      disabled={lib.busy}
                      onPress={() => {
                        setMoving(undefined);
                        void lib.move(item.id, f.id);
                      }}
                    >
                      <Text style={s.link}>{f.name}</Text>
                    </Pressable>
                  ))}
              </View>
            ) : null}
          </View>
        )}
      />
    </>
  );
}

export function CloudLibrary({
  usage,
  onPaid,
  onRestored,
  conversationId,
  onClose,
  onOpen,
}: {
  conversationId: string;
  usage?: CloudUsage;
  onPaid: () => void;
  onRestored: () => void;
  onClose: () => void;
  onOpen: (item: api.Message) => void;
}) {
  const { tab, setTab, search, setSearch, items, cursor, busy, error, load } =
    useCloudLibrary<api.Message>(api, conversationId);
  const [checkout, setCheckout] = React.useState(false);
  const [manage, setManage] = React.useState(false);
  const back = () =>
    checkout ? setCheckout(false) : manage ? setManage(false) : onClose();

  return (
    <Modal animationType="slide" visible onRequestClose={back}>
      <SafeAreaView style={s.page}>
        <View style={s.header}>
          <Pressable
            style={s.back}
            accessibilityLabel="Quay lại Cloud"
            onPress={back}
          >
            <UiGlyph name="back" size={18} color="#b75020" />
          </Pressable>
          <Text style={[s.title, s.fill]}>
            {manage
              ? 'Thư mục và thùng rác'
              : checkout
                ? 'PingPong Cloud+'
                : 'PingPong Cloud'}
          </Text>
        </View>
        {checkout ? (
          <Checkout onPaid={onPaid} />
        ) : manage ? (
          <Organizer
            conversationId={conversationId}
            paid={!!usage?.trashDays}
            onOpen={onOpen}
            onRestored={onRestored}
          />
        ) : (
          <>
            <Pressable style={s.offer} onPress={() => setCheckout(true)}>
              <Text style={s.link}>
                {usage?.trashDays
                  ? 'Quản lý ' + cloudName(usage.tier)
                  : 'Xem gói và nâng cấp Cloud+'}
              </Text>
            </Pressable>
            <Pressable style={s.action} onPress={() => setManage(true)}>
              <Text style={s.link}>Thư mục và thùng rác</Text>
            </Pressable>
            <View style={s.tabs}>
              {(Object.keys(cloudTabs) as CloudTab[]).map(key => (
                <Pressable
                  accessibilityRole="tab"
                  key={key}
                  accessibilityState={{ selected: tab === key }}
                  style={[s.tab, tab === key && s.active]}
                  onPress={() => {
                    setTab(key);
                    setSearch('');
                  }}
                >
                  <Text style={[s.label, tab === key && s.white]}>
                    {cloudTabs[key]}
                  </Text>
                </Pressable>
              ))}
            </View>
            <TextInput
              value={search}
              onChangeText={setSearch}
              style={s.search}
              placeholderTextColor="#765f53"
              accessibilityLabel="Tìm trong Cloud"
              placeholder={
                tab === 'link' ? 'Tìm liên kết…' : 'Tìm theo tên tệp…'
              }
            />
            <FlatList
              data={items}
              keyExtractor={item => item.id}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) =>
                tab === 'link' ? (
                  <View>
                    {cloudLinks(item.body).map(url => (
                      <Pressable
                        key={url}
                        accessibilityRole="link"
                        style={s.row}
                        onPress={() =>
                          void Linking.openURL(url).catch(() =>
                            Alert.alert('Không thể mở liên kết'),
                          )
                        }
                      >
                        <Text style={s.link}>{url}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : (
                  <Pressable style={s.row} onPress={() => onOpen(item)}>
                    <Text numberOfLines={2} style={s.label}>
                      {item.content?.fileName ?? cloudTabs[tab]}
                    </Text>
                    <Text style={s.meta}>
                      {new Date(item.createdAt).toLocaleDateString('vi-VN')} ·{' '}
                      {Math.ceil((item.content?.size ?? 0) / 1024)} KB
                    </Text>
                  </Pressable>
                )
              }
              ListEmptyComponent={
                !busy && !error ? (
                  <Text style={s.status}>
                    {cursor
                      ? 'Chưa tìm thấy trong các mục gần đây.'
                      : 'Không có mục phù hợp.'}
                  </Text>
                ) : undefined
              }
              ListFooterComponent={
                <View>
                  {busy ? (
                    <Text style={s.status}>Đang tìm…</Text>
                  ) : error ? (
                    <Text style={s.status}>{error}</Text>
                  ) : null}
                  {!busy && (cursor || error) ? (
                    <Pressable
                      style={s.tab}
                      onPress={() => void load(cursor ?? undefined)}
                    >
                      <Text style={s.link}>
                        {error ? 'Thử lại' : 'Tải thêm'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              }
            />
          </>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const s = StyleSheet.create({
  chip: {
    borderRadius: 14,
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 15,
    backgroundColor: '#f6efe4',
    marginRight: 6,
  },
  action: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  fill: { flex: 1 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  offer: {
    backgroundColor: '#fbe7d7',
    padding: 14,
    borderRadius: 12,
    marginBottom: 12,
  },
  payment: { alignItems: 'center', gap: 12 },
  qr: { width: 240, height: 240 },
  page: { flex: 1, backgroundColor: '#fffdf9', paddingHorizontal: 16 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
  },
  back: {
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 21, fontWeight: '800', color: '#352318' },
  avatar: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f9e6d7',
  },
  icon: { fontSize: 21, color: '#a64416' },
  tabs: {
    flexDirection: 'row',
    borderRadius: 14,
    backgroundColor: '#f6efe4',
    padding: 4,
  },
  tab: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
  },
  active: { backgroundColor: '#a64416' },
  label: { fontSize: 14, fontWeight: '700', color: '#352318' },
  white: { color: '#fff' },
  search: {
    fontSize: 16,
    borderWidth: 1,
    borderColor: '#e5d8c8',
    borderRadius: 12,
    paddingHorizontal: 12,
    marginVertical: 14,
    color: '#352318',
  },
  row: { paddingVertical: 14, borderBottomWidth: 1, borderColor: '#eee4d8' },
  meta: { marginTop: 4, fontSize: 12, color: '#765f53' },
  link: { color: '#a64416', fontSize: 15, fontWeight: '600' },
  status: { textAlign: 'center', color: '#765f53', paddingVertical: 18 },
});
