import React, { useState } from 'react';
import {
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

export interface ReportTarget {
  targetType: 'user' | 'message' | 'call' | 'attachment';
  targetId: string;
  label: string;
}

const CATEGORIES = [
  'Spam hoặc quảng cáo',
  'Quấy rối hoặc xúc phạm',
  'Lừa đảo hoặc giả mạo',
  'Nội dung phản cảm',
  'Khác',
] as const;

export function ReportModal({
  target,
  onClose,
}: {
  target?: ReportTarget;
  onClose: () => void;
}) {
  const [category, setCategory] = useState('');
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  function resetAndClose() {
    setCategory('');
    setDetail('');
    setError('');
    setSuccess('');
    onClose();
  }

  async function submit() {
    if (!target || busy) return;
    const reason = [category, detail.trim()].filter(Boolean).join(': ');
    if (!category || (category === 'Khác' && detail.trim().length < 3)) {
      setError('Chọn lý do; nếu chọn Khác, hãy mô tả ít nhất 3 ký tự.');
      return;
    }
    if (reason.length > 2000) {
      setError('Nội dung báo cáo tối đa 2.000 ký tự.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api.authenticated<{ duplicate: boolean }>(
        '/reports',
        { targetType: target.targetType, targetId: target.targetId, reason },
      );
      setSuccess(
        result.duplicate
          ? 'Bạn đã báo cáo nội dung này. Quản trị viên đang xem xét.'
          : 'Đã gửi báo cáo đến quản trị viên. Cảm ơn bạn đã phản ánh.',
      );
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      animationType="fade"
      transparent
      visible={!!target}
      onRequestClose={resetAndClose}
    >
      <Pressable style={repStyles.backdrop} onPress={resetAndClose}>
        <Pressable style={repStyles.card} onPress={() => {}}>
          <View style={repStyles.header}>
            <View style={{ flex: 1 }}>
              <Text style={repStyles.title}>Báo cáo vi phạm</Text>
              {!!target && (
                <Text numberOfLines={1} style={repStyles.subtitle}>
                  Đối tượng: {target.label}
                </Text>
              )}
            </View>
            <Pressable
              accessibilityLabel="Đóng"
              onPress={resetAndClose}
              style={repStyles.closeBtn}
            >
              <UiGlyph name="close" color="#5d493f" size={16} />
            </Pressable>
          </View>

          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={repStyles.body}
          >
            {success ? (
              <Text style={repStyles.okText}>✓ {success}</Text>
            ) : (
              <>
                <Text style={repStyles.label}>Chọn lý do báo cáo</Text>
                {CATEGORIES.map(cat => (
                  <Pressable
                    key={cat}
                    onPress={() => {
                      setCategory(cat);
                      setError('');
                    }}
                    style={[
                      repStyles.choice,
                      category === cat && repStyles.choiceActive,
                    ]}
                  >
                    <Text style={repStyles.choiceText}>{cat}</Text>
                    {category === cat && (
                      <Text style={{ color: '#b75020', fontWeight: '800' }}>
                        ✓
                      </Text>
                    )}
                  </Pressable>
                ))}

                <Text style={repStyles.label}>Mô tả thêm (không bắt buộc)</Text>
                <TextInput
                  editable={!busy}
                  maxLength={1800}
                  multiline
                  onChangeText={setDetail}
                  placeholder="Cung cấp thêm ngữ cảnh cho quản trị viên…"
                  placeholderTextColor="#8c7662"
                  style={repStyles.input}
                  textAlignVertical="top"
                  value={detail}
                />

                {!!error && <Text style={repStyles.errorText}>{error}</Text>}
              </>
            )}
          </ScrollView>

          <View style={repStyles.footer}>
            <Pressable onPress={resetAndClose} style={repStyles.secondaryBtn}>
              <Text style={repStyles.secondaryBtnText}>Đóng</Text>
            </Pressable>
            {!success && (
              <Pressable
                disabled={busy}
                onPress={() => void submit()}
                style={[repStyles.primaryBtn, busy && { opacity: 0.55 }]}
              >
                <Text style={repStyles.primaryBtnText}>
                  {busy ? 'Đang gửi…' : 'Gửi báo cáo'}
                </Text>
              </Pressable>
            )}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const repStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(26, 18, 12, 0.45)',
    justifyContent: 'center',
    padding: 16,
  },
  card: {
    maxHeight: '85%',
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
    gap: 10,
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
    paddingBottom: 12,
    gap: 8,
  },
  label: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#564233',
    marginTop: 4,
  },
  choice: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#e4d6c5',
    backgroundColor: '#faf5ee',
  },
  choiceActive: {
    borderColor: '#c55a27',
    backgroundColor: '#fff6ec',
  },
  choiceText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#2d1d11',
  },
  input: {
    minHeight: 74,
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
    fontSize: 13.5,
    fontWeight: '600',
    color: '#165b36',
    paddingVertical: 10,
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
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 11,
    backgroundColor: '#a13d34',
  },
  primaryBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#fffdf9',
  },
});
