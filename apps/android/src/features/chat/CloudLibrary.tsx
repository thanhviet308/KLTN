import React from 'react';
import {
  Alert,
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
} from '@chat/contracts/cloud';
import { useCloudLibrary, useCloudUsage } from '@chat/contracts/use-cloud';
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

export function CloudMeter({ messages }: { messages: api.Message[] }) {
  const usage = useCloudUsage(api.authenticated, messages);
  return <Text>{cloudUsageLabel(usage)} · Kho riêng</Text>;
}

export function CloudLibrary({
  conversationId,
  onClose,
  onOpen,
}: {
  conversationId: string;
  onClose: () => void;
  onOpen: (item: api.Message) => void;
}) {
  const { tab, setTab, search, setSearch, items, cursor, busy, error, load } =
    useCloudLibrary<api.Message>(api, conversationId);

  return (
    <Modal animationType="slide" visible onRequestClose={onClose}>
      <SafeAreaView style={s.page}>
        <View style={s.header}>
          <Pressable
            style={s.back}
            accessibilityLabel="Quay lại Cloud"
            onPress={onClose}
          >
            <UiGlyph name="back" size={18} color="#b75020" />
          </Pressable>
          <Text style={s.title}>PingPong Cloud</Text>
        </View>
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
          placeholder={tab === 'link' ? 'Tìm liên kết…' : 'Tìm theo tên tệp…'}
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
                  <Text style={s.link}>{error ? 'Thử lại' : 'Tải thêm'}</Text>
                </Pressable>
              ) : null}
            </View>
          }
        />
      </SafeAreaView>
    </Modal>
  );
}

const s = StyleSheet.create({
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
