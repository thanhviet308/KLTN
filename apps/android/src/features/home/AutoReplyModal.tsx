import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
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
  eligible: boolean;
}

function parseMinutes(hhmm: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function checkOutsideNow(startTime: string, endTime: string): boolean {
  const start = parseMinutes(startTime);
  const end = parseMinutes(endTime);
  if (start === null || end === null || start === end) return false;
  const now = new Date();
  const cur = now.getHours() * 60 + now.getMinutes();
  return start < end ? cur < start || cur >= end : cur >= end && cur < start;
}

export function AutoReplyModal({
  visible,
  onClose,
  onStatusChange,
}: {
  visible: boolean;
  onClose: () => void;
  onStatusChange?: (enabled: boolean) => void;
}) {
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
      onStatusChange?.(cfg.enabled);
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    if (visible) void load();
  }, [visible, load]);

  const outsideNow = checkOutsideNow(startTime, endTime);

  async function save(nextEnabled = enabled, closeAfter = false) {
    if (parseMinutes(startTime) === null || parseMinutes(endTime) === null) {
      setError('Khung giờ cần theo định dạng HH:MM (ví dụ 08:00 và 17:30).');
      return;
    }
    if (!body.trim()) {
      setError('Vui lòng nhập lời nhắn phản hồi tự động.');
      return;
    }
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
        },
        'PUT',
      );
      setEnabled(res.autoReply.enabled);
      setMode(res.autoReply.mode);
      setStartTime(res.autoReply.startTime);
      setEndTime(res.autoReply.endTime);
      setCooldownHours(res.autoReply.cooldownHours);
      setBody(res.autoReply.body);
      onStatusChange?.(res.autoReply.enabled);
      if (closeAfter) {
        onClose();
        return;
      }
      setSavedNotice(
        res.autoReply.enabled
          ? 'Đã bật phản hồi tự động.'
          : 'Đã lưu (trạng thái đang tắt).',
      );
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={onClose}
    >
      <Pressable style={modalStyles.backdrop} onPress={onClose}>
        <Pressable style={modalStyles.card} onPress={() => {}}>
          <View style={modalStyles.header}>
            <View style={{ flex: 1 }}>
              <Text style={modalStyles.title}>Phản hồi tự động</Text>
              <Text style={modalStyles.subtitle}>
                Tự động trả lời tin nhắn riêng (1-1) khi vắng mặt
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
                  const next = !enabled;
                  setEnabled(next);
                  void save(next);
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
                    <Text style={modalStyles.modeTitle}>
                      Luôn bật (Đang bận)
                    </Text>
                    <Text style={modalStyles.modeSub}>
                      Phản hồi ngay mọi lúc
                    </Text>
                  </Pressable>
                </View>

                {mode === 'outside_hours' && (
                  <View style={modalStyles.hoursBox}>
                    <View style={modalStyles.row}>
                      <View style={{ flex: 1 }}>
                        <Text style={modalStyles.smallLabel}>
                          Bắt đầu (HH:MM)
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
                          Kết thúc (HH:MM)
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
                    <Text style={modalStyles.hoursStatus}>
                      Hiện tại:{' '}
                      <Text style={{ fontWeight: '700', color: '#2d1d11' }}>
                        {outsideNow
                          ? 'Ngoài giờ làm việc (sẽ tự phản hồi)'
                          : 'Trong giờ làm việc (tạm nghỉ tự động)'}
                      </Text>
                    </Text>
                  </View>
                )}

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
                        cooldownHours === hrs && modalStyles.modeChipActive,
                      ]}
                    >
                      <Text style={modalStyles.cooldownText}>{hrs} giờ</Text>
                    </Pressable>
                  ))}
                </View>

                <Text style={modalStyles.label}>
                  Lời nhắn tự động ({body.length}/500)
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

                {!!error && <Text style={modalStyles.errorText}>{error}</Text>}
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
