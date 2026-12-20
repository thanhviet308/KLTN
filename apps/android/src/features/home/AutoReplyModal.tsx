import React, { useCallback, useContext, useEffect, useState } from 'react';
import {
  ActivityIndicator,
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
import * as api from '../../api';
import { UiGlyph } from '../../components/Icons';

type AutoReplyMode = 'always' | 'outside_hours';

interface AutoReplyView {
  enabled: boolean;
  mode: AutoReplyMode;
  startTime: string;
  endTime: string;
  timezoneOffset: number;
  cooldownHours: number;
  body: string;
  aiEnabled?: boolean;
  businessName?: string;
  knowledgeBase?: string;
  eligible: boolean;
}

const SAMPLE_KNOWLEDGE = `- Dịch vụ & Bảng giá: Gói Cơ bản 199.000đ, Gói Cao cấp 399.000đ.
- Địa chỉ: 120 Nguyễn Văn Cừ, Quận 5, TP.HCM.
- Giao hàng: Miễn phí nội thành đơn từ 300.000đ.`;

function parseMinutes(hhmm: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function checkOutsideNow(startTime: string, endTime: string) {
  const start = parseMinutes(startTime);
  const end = parseMinutes(endTime);
  if (start === null || end === null || start === end) return null;
  const now = new Date();
  const cur = now.getHours() * 60 + now.getMinutes();
  return start < end ? cur < start || cur >= end : cur >= end && cur < start;
}

const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

export function AutoReplyModal({
  visible,
  onClose,
  onExpired,
  onStatusChange,
}: {
  visible: boolean;
  onClose: () => void;
  onExpired?: () => void;
  onStatusChange?: (enabled: boolean) => void;
}) {
  const insets = useContext(SafeAreaInsetsContext) ?? ZERO_INSETS;
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [mode, setMode] = useState<AutoReplyMode>('outside_hours');
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('17:30');
  const [cooldownHours, setCooldownHours] = useState(6);
  const [body, setBody] = useState(
    'Xin chào! Hiện mình đang bận hoặc ngoài giờ làm việc, mình đã nhận được tin nhắn và sẽ phản hồi ngay khi quay lại nhé.',
  );
  const [aiEnabled, setAiEnabled] = useState(false);
  const [businessName, setBusinessName] = useState('');
  const [knowledgeBase, setKnowledgeBase] = useState('');
  const [testQuestion, setTestQuestion] = useState(
    'Shop ơi báo giá và chính sách giao hàng giúp mình nhé?',
  );
  const [testingAi, setTestingAi] = useState(false);
  const [preview, setPreview] = useState<{
    startTime: string;
    endTime: string;
    reply: string;
  } | null>(null);
  const previewReply =
    preview?.startTime === startTime && preview.endTime === endTime
      ? preview.reply
      : '';
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    setSavedNotice('');
    try {
      const res = await api.authenticated<{ autoReply: AutoReplyView }>(
        '/business/auto-reply',
      );
      const cfg = res.autoReply;
      setEnabled(cfg.enabled);
      setMode(cfg.mode);
      setStartTime(cfg.startTime);
      setEndTime(cfg.endTime);
      setCooldownHours(cfg.cooldownHours);
      setBody(cfg.body);
      setAiEnabled(Boolean(cfg.aiEnabled));
      setBusinessName(cfg.businessName ?? '');
      setKnowledgeBase(cfg.knowledgeBase ?? '');
      onStatusChange?.(cfg.enabled);
    } catch (e) {
      if (e instanceof api.ApiError && e.status === 401) onExpired?.();
      else setError(api.errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [onExpired, onStatusChange]);

  useEffect(() => {
    if (visible) void load();
  }, [visible, load]);

  const outsideNow = checkOutsideNow(startTime, endTime);

  async function save(nextEnabled = enabled, closeAfter = false) {
    if (saving) return;
    const previousEnabled = enabled;
    if (parseMinutes(startTime) === null || parseMinutes(endTime) === null) {
      setError('Khung giờ cần theo định dạng HH:MM (ví dụ 08:00 và 17:30).');
      return;
    }
    if (!body.trim()) {
      setError('Vui lòng nhập lời nhắn phản hồi tự động.');
      return;
    }
    if (aiEnabled && knowledgeBase.trim().length < 10) {
      setError(
        'Vui lòng nhập tri thức cửa hàng (tối thiểu 10 ký tự) khi bật Lễ tân AI.',
      );
      return;
    }
    setEnabled(nextEnabled);
    setSaving(true);
    setError('');
    setSavedNotice('');
    try {
      const tzOffset = -new Date().getTimezoneOffset();
      const res = await api.authenticated<{ autoReply: AutoReplyView }>(
        '/business/auto-reply',
        {
          enabled: nextEnabled,
          mode,
          startTime: startTime.trim(),
          endTime: endTime.trim(),
          timezoneOffset: tzOffset,
          cooldownHours,
          body: body.trim(),
          aiEnabled,
          businessName: businessName.trim(),
          knowledgeBase: knowledgeBase.trim(),
        },
        'PUT',
      );
      setEnabled(res.autoReply.enabled);
      setMode(res.autoReply.mode);
      setStartTime(res.autoReply.startTime);
      setEndTime(res.autoReply.endTime);
      setCooldownHours(res.autoReply.cooldownHours);
      setBody(res.autoReply.body);
      setAiEnabled(Boolean(res.autoReply.aiEnabled));
      setBusinessName(res.autoReply.businessName ?? '');
      setKnowledgeBase(res.autoReply.knowledgeBase ?? '');
      onStatusChange?.(res.autoReply.enabled);
      if (closeAfter) {
        onClose();
        return;
      }
      setSavedNotice(
        res.autoReply.enabled
          ? res.autoReply.aiEnabled
            ? 'Đã bật Lễ tân AI theo lịch đã chọn.'
            : 'Đã bật phản hồi tự động.'
          : 'Đã lưu (trạng thái đang tắt).',
      );
    } catch (e) {
      setEnabled(previousEnabled);
      if (e instanceof api.ApiError && e.status === 401) onExpired?.();
      else setError(api.errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  async function runPreview() {
    if (!testQuestion.trim() || testingAi) return;
    if (knowledgeBase.trim().length < 10) {
      setError('Hãy nhập kiến thức cửa hàng trước khi hỏi thử Lễ tân AI.');
      return;
    }
    setTestingAi(true);
    setError('');
    try {
      const res = await api.authenticated<{ reply: string }>(
        '/business/auto-reply/preview',
        {
          question: testQuestion.trim(),
          businessName: businessName.trim(),
          knowledgeBase: knowledgeBase.trim(),
          body: body.trim(),
          startTime: startTime.trim(),
          endTime: endTime.trim(),
          timezoneOffset: -new Date().getTimezoneOffset(),
          mode,
        },
      );
      setPreview({ startTime, endTime, reply: res.reply });
    } catch (e) {
      if (e instanceof api.ApiError && e.status === 401) onExpired?.();
      else setError(api.errorMessage(e));
    } finally {
      setTestingAi(false);
    }
  }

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
            modalStyles.backdrop,
            {
              paddingTop: Math.max(insets.top, 16),
              paddingBottom: Math.max(insets.bottom, 16),
            },
          ]}
          onPress={onClose}
        >
          <Pressable style={modalStyles.card} onPress={() => {}}>
            <View style={modalStyles.header}>
              <View style={{ flex: 1 }}>
                <Text style={modalStyles.title}>
                  Phản hồi tự động &amp; Lễ tân AI
                </Text>
                <Text style={modalStyles.subtitle}>
                  Tự động tư vấn tin nhắn riêng (1-1) theo lịch &amp; tri thức
                  cửa hàng
                </Text>
              </View>
              <Pressable
                accessibilityLabel="Đóng"
                onPress={onClose}
                style={modalStyles.closeBtn}
              >
                <UiGlyph name="close" color="#5d493f" size={16} />
              </Pressable>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={modalStyles.body}
            >
              <View style={modalStyles.statusRow}>
                <View style={{ flex: 1 }}>
                  <Text style={modalStyles.statusTitle}>
                    Trạng thái kích hoạt
                  </Text>
                  <Text style={modalStyles.statusSub}>
                    Không áp dụng cho nhóm chat
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="switch"
                  accessibilityState={{ checked: enabled }}
                  disabled={loading || saving}
                  onPress={() => {
                    void save(!enabled);
                  }}
                  style={[
                    modalStyles.switchPill,
                    enabled && modalStyles.switchOn,
                  ]}
                >
                  <Text
                    style={[
                      modalStyles.switchText,
                      enabled && modalStyles.switchTextOn,
                    ]}
                  >
                    {enabled ? '● Đang bật' : '○ Đang tắt'}
                  </Text>
                </Pressable>
              </View>

              {loading ? (
                <ActivityIndicator
                  color="#b75020"
                  style={{ marginVertical: 14 }}
                />
              ) : (
                <>
                  <Text style={modalStyles.label}>Phương thức phản hồi</Text>
                  <View style={modalStyles.row}>
                    <Pressable
                      onPress={() => setAiEnabled(true)}
                      style={[
                        modalStyles.modeChip,
                        aiEnabled && modalStyles.modeChipActive,
                      ]}
                    >
                      <Text style={modalStyles.modeTitle}>✨ Lễ tân AI</Text>
                      <Text style={modalStyles.modeSub}>
                        Tự trả lời theo bảng giá &amp; dịch vụ
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setAiEnabled(false)}
                      style={[
                        modalStyles.modeChip,
                        !aiEnabled && modalStyles.modeChipActive,
                      ]}
                    >
                      <Text style={modalStyles.modeTitle}>
                        Tin nhắn cố định
                      </Text>
                      <Text style={modalStyles.modeSub}>
                        Gửi 1 câu báo bận mặc định
                      </Text>
                    </Pressable>
                  </View>

                  <Text style={modalStyles.label}>Khi nào tự phản hồi?</Text>
                  <View style={modalStyles.row}>
                    <Pressable
                      onPress={() => setMode('outside_hours')}
                      style={[
                        modalStyles.modeChip,
                        mode === 'outside_hours' && modalStyles.modeChipActive,
                      ]}
                    >
                      <Text style={modalStyles.modeTitle}>
                        Ngoài giờ làm việc
                      </Text>
                      <Text style={modalStyles.modeSub}>
                        Tự bật ngoài khung giờ đặt
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setMode('always')}
                      style={[
                        modalStyles.modeChip,
                        mode === 'always' && modalStyles.modeChipActive,
                      ]}
                    >
                      <Text style={modalStyles.modeTitle}>Cả ngày (24/7)</Text>
                      <Text style={modalStyles.modeSub}>
                        Phản hồi ngay mọi lúc
                      </Text>
                    </Pressable>
                  </View>

                  {(mode === 'outside_hours' || aiEnabled) && (
                    <View style={modalStyles.hoursBox}>
                      <View style={modalStyles.row}>
                        <View style={{ flex: 1 }}>
                          <Text style={modalStyles.smallLabel}>
                            Giờ mở cửa (HH:MM)
                          </Text>
                          <TextInput
                            editable={!saving}
                            maxLength={5}
                            onChangeText={setStartTime}
                            placeholder="08:00"
                            placeholderTextColor="#8c7662"
                            style={modalStyles.input}
                            value={startTime}
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={modalStyles.smallLabel}>
                            Giờ đóng cửa (HH:MM)
                          </Text>
                          <TextInput
                            editable={!saving}
                            maxLength={5}
                            onChangeText={setEndTime}
                            placeholder="17:30"
                            placeholderTextColor="#8c7662"
                            style={modalStyles.input}
                            value={endTime}
                          />
                        </View>
                      </View>
                      {outsideNow !== null && (
                        <Text style={modalStyles.hoursStatus}>
                          <Text style={{ fontWeight: '700', color: '#2d1d11' }}>
                            {outsideNow
                              ? 'Ngoài giờ làm việc'
                              : 'Trong giờ làm việc'}
                          </Text>
                          {!enabled && '. Phản hồi tự động đang tắt.'}
                          {enabled &&
                            mode === 'outside_hours' &&
                            !outsideNow &&
                            '. Tạm dừng phản hồi tự động.'}
                          {enabled &&
                            mode === 'always' &&
                            '. Lễ tân AI vẫn trả lời cả ngày.'}
                        </Text>
                      )}
                    </View>
                  )}

                  {aiEnabled ? (
                    <View style={modalStyles.hoursBox}>
                      <Text style={modalStyles.smallLabel}>
                        Tên cửa hàng / Thương hiệu ({businessName.length}/120)
                      </Text>
                      <TextInput
                        editable={!saving}
                        maxLength={120}
                        onChangeText={setBusinessName}
                        placeholder="Ví dụ: Tiệm Cà Phê Mộc, Studio Bình Minh…"
                        placeholderTextColor="#8c7662"
                        style={modalStyles.input}
                        value={businessName}
                      />

                      <View
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          marginTop: 4,
                        }}
                      >
                        <Text style={modalStyles.smallLabel}>
                          Kiến thức cửa hàng ({knowledgeBase.length}/3000)
                        </Text>
                        <Pressable
                          onPress={() => {
                            if (!businessName.trim()) {
                              setBusinessName('PingPong Studio');
                            }
                            setKnowledgeBase(SAMPLE_KNOWLEDGE);
                            setError('');
                          }}
                          style={{
                            paddingHorizontal: 9,
                            paddingVertical: 3,
                            borderRadius: 999,
                            backgroundColor: '#fff5e8',
                            borderWidth: 1,
                            borderColor: '#dfc5aa',
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 11,
                              fontWeight: '700',
                              color: '#9c4118',
                            }}
                          >
                            Điền mẫu gợi ý
                          </Text>
                        </Pressable>
                      </View>
                      <TextInput
                        editable={!saving}
                        maxLength={3000}
                        multiline
                        onChangeText={setKnowledgeBase}
                        placeholder="Nhập dịch vụ, bảng giá, địa chỉ, chính sách giao hàng…"
                        placeholderTextColor="#8c7662"
                        style={[modalStyles.input, { minHeight: 96 }]}
                        textAlignVertical="top"
                        value={knowledgeBase}
                      />

                      <Text style={[modalStyles.smallLabel, { marginTop: 4 }]}>
                        Lễ tân AI lấy giờ mở cửa từ lịch bạn đặt phía trên.
                      </Text>
                      <Text style={[modalStyles.smallLabel, { marginTop: 4 }]}>
                        Hỏi thử Lễ tân AI
                      </Text>
                      <View style={modalStyles.row}>
                        <TextInput
                          editable={!testingAi}
                          maxLength={300}
                          onChangeText={setTestQuestion}
                          placeholder="Nhập câu hỏi đóng vai khách…"
                          placeholderTextColor="#8c7662"
                          style={[modalStyles.input, { flex: 1 }]}
                          value={testQuestion}
                        />
                        <Pressable
                          disabled={testingAi || !testQuestion.trim()}
                          onPress={() => void runPreview()}
                          style={[
                            modalStyles.primaryBtn,
                            { paddingHorizontal: 13, minHeight: 40 },
                            (testingAi || !testQuestion.trim()) && {
                              opacity: 0.55,
                            },
                          ]}
                        >
                          <Text style={modalStyles.primaryBtnText}>
                            {testingAi ? '…' : 'Hỏi thử'}
                          </Text>
                        </Pressable>
                      </View>
                      {!!previewReply && (
                        <View
                          style={{
                            marginTop: 4,
                            padding: 10,
                            borderRadius: 11,
                            backgroundColor: '#f5ebe0',
                            borderWidth: 1,
                            borderColor: '#e4d3c0',
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 11,
                              fontWeight: '700',
                              color: '#a44116',
                              marginBottom: 3,
                            }}
                          >
                            ✨ Phản hồi mẫu từ Lễ tân AI
                          </Text>
                          <Text style={{ fontSize: 12.5, color: '#2d1d11' }}>
                            {previewReply}
                          </Text>
                        </View>
                      )}
                    </View>
                  ) : (
                    <>
                      <Text style={modalStyles.label}>
                        Giãn cách chống lặp mỗi người nhắn
                      </Text>
                      <View style={modalStyles.row}>
                        {([1, 6, 12, 24] as const).map(hrs => (
                          <Pressable
                            key={hrs}
                            onPress={() => setCooldownHours(hrs)}
                            style={[
                              modalStyles.cooldownChip,
                              cooldownHours === hrs &&
                                modalStyles.modeChipActive,
                            ]}
                          >
                            <Text style={modalStyles.cooldownText}>
                              {hrs} giờ
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    </>
                  )}

                  <Text style={modalStyles.label}>
                    {aiEnabled
                      ? `Lời chào / Phản hồi dự phòng (${body.length}/500)`
                      : `Lời nhắn tự động (${body.length}/500)`}
                  </Text>
                  <TextInput
                    editable={!saving}
                    maxLength={500}
                    multiline
                    onChangeText={setBody}
                    placeholder="Nhập lời nhắn phản hồi tự động…"
                    placeholderTextColor="#8c7662"
                    style={[modalStyles.input, { minHeight: 80 }]}
                    textAlignVertical="top"
                    value={body}
                  />

                  {!!error && (
                    <Text style={modalStyles.errorText}>{error}</Text>
                  )}
                  {!!savedNotice && (
                    <Text style={modalStyles.okText}>✓ {savedNotice}</Text>
                  )}
                </>
              )}
            </ScrollView>

            <View style={modalStyles.footer}>
              <Pressable onPress={onClose} style={modalStyles.secondaryBtn}>
                <Text style={modalStyles.secondaryBtnText}>Đóng</Text>
              </Pressable>
              <Pressable
                disabled={loading || saving || !body.trim()}
                onPress={() => void save(enabled, true)}
                style={[
                  modalStyles.primaryBtn,
                  (loading || saving || !body.trim()) && { opacity: 0.55 },
                ]}
              >
                <Text style={modalStyles.primaryBtnText}>
                  {saving ? 'Đang lưu…' : 'Lưu cài đặt'}
                </Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const modalStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(26, 18, 12, 0.45)',
    justifyContent: 'center',
    padding: 16,
  },
  card: {
    maxHeight: '88%',
    backgroundColor: '#fffdf9',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#dfd1c0',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: '#2d1d11',
  },
  subtitle: {
    fontSize: 12.5,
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
    paddingBottom: 12,
    gap: 10,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#faf4ec',
    borderWidth: 1,
    borderColor: '#ebe0d2',
  },
  statusTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#2d1d11',
  },
  statusSub: {
    fontSize: 11.5,
    color: '#786453',
  },
  switchPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#d9cab9',
    backgroundColor: '#f2e9de',
  },
  switchOn: {
    backgroundColor: '#e6f5ec',
    borderColor: '#9dd4b3',
  },
  switchText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#5e4b3c',
  },
  switchTextOn: {
    color: '#165b36',
  },
  label: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#564233',
    marginTop: 4,
  },
  smallLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#6d5847',
    marginBottom: 4,
  },
  row: {
    flexDirection: 'row',
    gap: 8,
  },
  modeChip: {
    flex: 1,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e3d5c5',
    backgroundColor: '#faf5ee',
  },
  modeChipActive: {
    backgroundColor: '#fff6ec',
    borderColor: '#c55a27',
  },
  modeTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#2d1d11',
  },
  modeSub: {
    fontSize: 11,
    color: '#7c6857',
    marginTop: 2,
  },
  hoursBox: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#faf5ed',
    borderWidth: 1,
    borderColor: '#ebe1d4',
    gap: 8,
  },
  hoursStatus: {
    fontSize: 12,
    color: '#6d5847',
  },
  cooldownChip: {
    flex: 1,
    paddingVertical: 9,
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e3d5c5',
    backgroundColor: '#faf5ee',
  },
  cooldownText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#3e2c1e',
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
    fontSize: 12.5,
    fontWeight: '600',
    color: '#a6281f',
  },
  okText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#165b36',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderTopWidth: 1,
    borderTopColor: '#efe6da',
  },
  secondaryBtn: {
    paddingHorizontal: 15,
    paddingVertical: 9,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#dfd1c0',
    backgroundColor: '#fffdf9',
  },
  secondaryBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#544031',
  },
  primaryBtn: {
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 11,
    backgroundColor: '#b75020',
  },
  primaryBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#fffdf9',
  },
});
