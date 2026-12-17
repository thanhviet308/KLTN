import React, { useContext, useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import * as Keychain from 'react-native-keychain';
import { UiGlyph } from '../../components/Icons';

export interface QuickReplyTemplate {
  id: string;
  shortcut: string;
  body: string;
}

const DEFAULT_TEMPLATES: QuickReplyTemplate[] = [
  {
    id: 'seed-hello',
    shortcut: 'chao',
    body: 'Xin chào! Mình có thể hỗ trợ gì cho bạn hôm nay?',
  },
  {
    id: 'seed-busy',
    shortcut: 'hen',
    body: 'Mình đã nhận được tin nhắn, lát nữa xong việc mình phản hồi ngay nhé!',
  },
];

const memoryCache = new Map<string, QuickReplyTemplate[]>();

function keychainService(userId: string) {
  return `com.pingpong.android.quick-replies.${userId}`;
}

export function useQuickReplies(userId: string, limit: number) {
  const [templates, setTemplates] = useState<QuickReplyTemplate[]>(
    () => memoryCache.get(userId) ?? DEFAULT_TEMPLATES,
  );

  useEffect(() => {
    let alive = true;
    const cached = memoryCache.get(userId);
    if (cached) setTemplates(cached);
    void Keychain.getGenericPassword({ service: keychainService(userId) })
      .then(creds => {
        if (!alive || !creds) return;
        const parsed: unknown = JSON.parse(creds.password);
        if (!Array.isArray(parsed)) return;
        const valid = parsed
          .filter((item): item is QuickReplyTemplate =>
            Boolean(
              item &&
              typeof item === 'object' &&
              typeof (item as QuickReplyTemplate).id === 'string' &&
              typeof (item as QuickReplyTemplate).shortcut === 'string' &&
              typeof (item as QuickReplyTemplate).body === 'string',
            ),
          )
          .slice(0, 50);
        memoryCache.set(userId, valid);
        setTemplates(valid);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId]);

  function persist(next: QuickReplyTemplate[]) {
    memoryCache.set(userId, next);
    setTemplates(next);
    void Keychain.setGenericPassword('quick-replies', JSON.stringify(next), {
      service: keychainService(userId),
      accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }).catch(() => {});
  }

  const activeTemplates = templates.slice(0, limit);

  function addTemplate(rawShortcut: string, rawBody: string): string | null {
    if (activeTemplates.length >= limit) {
      return `Gói hiện tại lưu tối đa ${limit} mẫu. Nâng cấp PingPong Business để mở tới 50 mẫu tin nhắn nhanh.`;
    }
    const shortcut = rawShortcut
      .trim()
      .replace(/^\/+/, '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    const body = rawBody.trim();
    if (!shortcut || shortcut.length > 24) {
      return 'Phím tắt gồm 1–24 ký tự chữ không dấu hoặc số (ví dụ: stk, diachi).';
    }
    if (!body || body.length > 1000) {
      return 'Nội dung tin nhắn nhanh cần từ 1 đến 1.000 ký tự.';
    }
    if (activeTemplates.some(item => item.shortcut === shortcut)) {
      return `Phím tắt /${shortcut} đã tồn tại.`;
    }
    persist([
      ...activeTemplates,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        shortcut,
        body,
      },
      ...templates.slice(limit),
    ]);
    return null;
  }

  function removeTemplate(id: string) {
    persist(templates.filter(item => item.id !== id));
  }

  return { templates: activeTemplates, limit, addTemplate, removeTemplate };
}

const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

export function QuickRepliesModal({
  visible,
  templates,
  limit,
  onClose,
  onPick,
  onAdd,
  onRemove,
}: {
  visible: boolean;
  templates: QuickReplyTemplate[];
  limit: number;
  onClose: () => void;
  onPick: (body: string) => void;
  onAdd: (shortcut: string, body: string) => string | null;
  onRemove: (id: string) => void;
}) {
  const insets = useContext(SafeAreaInsetsContext) ?? ZERO_INSETS;
  const [adding, setAdding] = useState(false);
  const [shortcut, setShortcut] = useState('');
  const [content, setContent] = useState('');
  const [formError, setFormError] = useState('');

  return (
    <Modal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Pressable
          style={[
            qrStyles.backdrop,
            {
              paddingTop: Math.max(insets.top, 16),
              paddingBottom: Math.max(insets.bottom, 16),
            },
          ]}
          onPress={onClose}
        >
          <Pressable style={qrStyles.card} onPress={() => {}}>
            <View style={qrStyles.header}>
              <View>
                <Text style={qrStyles.title}>Tin nhắn nhanh</Text>
                <Text style={qrStyles.subtitle}>
                  Đã lưu {templates.length}/{limit} mẫu câu trả lời
                </Text>
              </View>
              <Pressable
                accessibilityLabel="Đóng"
                onPress={onClose}
                style={qrStyles.closeBtn}
              >
                <UiGlyph name="close" color="#5d493f" size={16} />
              </Pressable>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={qrStyles.body}
            >
              {templates.map(tpl => (
                <View key={tpl.id} style={qrStyles.row}>
                  <Pressable
                    onPress={() => {
                      onPick(tpl.body);
                      onClose();
                    }}
                    style={{ flex: 1, gap: 2 }}
                  >
                    <Text style={qrStyles.shortcut}>/{tpl.shortcut}</Text>
                    <Text numberOfLines={2} style={qrStyles.preview}>
                      {tpl.body}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`Xóa mẫu /${tpl.shortcut}`}
                    onPress={() => onRemove(tpl.id)}
                    style={qrStyles.deleteBtn}
                  >
                    <UiGlyph name="trash" color="#a13d34" size={15} />
                  </Pressable>
                </View>
              ))}

              {adding ? (
                <View style={qrStyles.addBox}>
                  <TextInput
                    autoCapitalize="none"
                    maxLength={24}
                    onChangeText={v => {
                      setShortcut(v);
                      setFormError('');
                    }}
                    placeholder="Từ khóa gợi nhớ (vd: stk, diachi)"
                    placeholderTextColor="#8c7662"
                    style={qrStyles.input}
                    value={shortcut}
                  />
                  <TextInput
                    maxLength={1000}
                    multiline
                    onChangeText={v => {
                      setContent(v);
                      setFormError('');
                    }}
                    placeholder="Nội dung tin nhắn nhanh…"
                    placeholderTextColor="#8c7662"
                    style={[qrStyles.input, { minHeight: 68 }]}
                    textAlignVertical="top"
                    value={content}
                  />
                  {!!formError && (
                    <Text style={qrStyles.errorText}>{formError}</Text>
                  )}
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Pressable
                      onPress={() => {
                        setAdding(false);
                        setFormError('');
                      }}
                      style={qrStyles.secondaryBtn}
                    >
                      <Text style={qrStyles.secondaryBtnText}>Hủy</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        const err = onAdd(shortcut, content);
                        if (err) {
                          setFormError(err);
                          return;
                        }
                        setShortcut('');
                        setContent('');
                        setAdding(false);
                      }}
                      style={qrStyles.primaryBtn}
                    >
                      <Text style={qrStyles.primaryBtnText}>Lưu mẫu</Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <Pressable
                  onPress={() => setAdding(true)}
                  style={qrStyles.addTrigger}
                >
                  <Text style={qrStyles.addTriggerText}>
                    + Thêm mẫu tin nhắn nhanh
                  </Text>
                </Pressable>
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const qrStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(26, 18, 12, 0.45)',
    justifyContent: 'center',
    padding: 16,
  },
  card: {
    maxHeight: '84%',
    backgroundColor: '#fffdf9',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#dfd1c0',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 12,
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    color: '#2d1d11',
  },
  subtitle: {
    fontSize: 12,
    color: '#776251',
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f4ebe0',
  },
  body: {
    paddingHorizontal: 18,
    paddingBottom: 18,
    gap: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 11,
    borderRadius: 12,
    backgroundColor: '#faf4ec',
    borderWidth: 1,
    borderColor: '#e8dccd',
  },
  shortcut: {
    fontSize: 13,
    fontWeight: '800',
    color: '#b75020',
  },
  preview: {
    fontSize: 13,
    color: '#3e2c1e',
  },
  deleteBtn: {
    padding: 6,
  },
  addBox: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#faf5ed',
    borderWidth: 1,
    borderColor: '#e6d8c7',
    gap: 8,
  },
  input: {
    borderWidth: 1,
    borderColor: '#dccbb8',
    borderRadius: 10,
    backgroundColor: '#fffdf9',
    paddingHorizontal: 11,
    paddingVertical: 8,
    fontSize: 13.5,
    color: '#2d1d11',
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#a6281f',
  },
  addTrigger: {
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#cfbda9',
    alignItems: 'center',
  },
  addTriggerText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#a54216',
  },
  secondaryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#dfd1c0',
    backgroundColor: '#fffdf9',
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#544031',
  },
  primaryBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#b75020',
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#fffdf9',
  },
});
