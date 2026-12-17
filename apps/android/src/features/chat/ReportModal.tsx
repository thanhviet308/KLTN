import React, { useContext, useState } from 'react';
import {
  Image,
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
import { launchImageLibrary } from 'react-native-image-picker';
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
  'Nội dung không phù hợp',
  'Đe dọa hoặc bạo lực',
  'Khác',
] as const;

const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

export function ReportModal({
  target,
  onClose,
  onExpired,
}: {
  target?: ReportTarget;
  onClose: () => void;
  onExpired?: () => void;
}) {
  const insets = useContext(SafeAreaInsetsContext) ?? ZERO_INSETS;
  const [category, setCategory] = useState('');
  const [detail, setDetail] = useState('');
  const [evidence, setEvidence] = useState<{
    uri: string;
    name: string;
    size?: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  function resetAndClose() {
    setCategory('');
    setDetail('');
    setEvidence(null);
    setError('');
    setSuccess('');
    onClose();
  }

  async function pickScreenshot() {
    if (busy) return;
    try {
      const res = await launchImageLibrary({
        mediaType: 'photo',
        selectionLimit: 1,
        maxWidth: 1800,
        maxHeight: 1800,
        quality: 0.8,
        assetRepresentationMode: 'compatible',
      });
      if (res.didCancel) return;
      if (res.errorCode) {
        setError(res.errorMessage ?? 'Không thể chọn ảnh bằng chứng.');
        return;
      }
      const asset = res.assets?.[0];
      if (!asset?.uri) {
        setError('Không thể đọc ảnh đã chọn.');
        return;
      }
      if (asset.fileSize && asset.fileSize > 10 * 1024 * 1024) {
        setError('Ảnh bằng chứng vượt quá dung lượng tối đa 10 MB.');
        return;
      }
      setError('');
      setEvidence({
        uri: asset.uri,
        name: asset.fileName || 'evidence.jpg',
        size: asset.fileSize,
      });
    } catch (e) {
      setError(api.errorMessage(e));
    }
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
      const result = await api.authenticated<{
        report: { id: string; status: string };
        duplicate: boolean;
      }>('/reports', {
        targetType: target.targetType,
        targetId: target.targetId,
        reason,
      });
      if (evidence && result.report?.id) {
        await api.uploadReportEvidence(result.report.id, {
          uri: evidence.uri,
          name: evidence.name,
        });
      }
      setSuccess(
        result.duplicate
          ? evidence
            ? 'Đã bổ sung ảnh bằng chứng vào báo cáo đang chờ quản trị viên xử lý.'
            : 'Bạn đã báo cáo nội dung này. Quản trị viên đang xem xét.'
          : 'Đã gửi báo cáo đến quản trị viên. Cảm ơn bạn đã phản ánh.',
      );
    } catch (e) {
      if (e instanceof api.ApiError && e.status === 401 && onExpired) {
        onExpired();
        return;
      }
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
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Pressable
          style={[
            repStyles.backdrop,
            {
              paddingTop: Math.max(insets.top, 16),
              paddingBottom: Math.max(insets.bottom, 16),
            },
          ]}
          onPress={resetAndClose}
        >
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
                  <Text style={repStyles.privacyHint}>
                    {target?.targetType === 'user'
                      ? 'Để bảo vệ quyền riêng tư, hệ thống không tự ý đọc lịch sử tin nhắn cá nhân. Hãy đính kèm ảnh chụp bằng chứng (nếu có) để Quản trị viên xác minh.'
                      : 'Quản trị viên sẽ chỉ xem đúng nội dung bạn báo cáo để xác minh.'}
                  </Text>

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

                  <Text style={repStyles.label}>
                    Mô tả sự việc{' '}
                    {category === 'Khác' ? '(bắt buộc)' : '(khuyên dùng)'}
                  </Text>
                  <TextInput
                    editable={!busy}
                    maxLength={1800}
                    multiline
                    onChangeText={setDetail}
                    placeholder="Mô tả cụ thể hành vi vi phạm…"
                    placeholderTextColor="#8c7662"
                    style={repStyles.input}
                    textAlignVertical="top"
                    value={detail}
                  />

                  <Text style={repStyles.label}>
                    Ảnh chụp màn hình bằng chứng (tùy chọn)
                  </Text>
                  {!evidence ? (
                    <Pressable
                      disabled={busy}
                      onPress={() => void pickScreenshot()}
                      style={repStyles.uploadBox}
                    >
                      <UiGlyph name="plus" color="#8c4e26" size={16} />
                      <Text style={repStyles.uploadBoxText}>
                        Chọn ảnh chụp bằng chứng từ thư viện
                      </Text>
                    </Pressable>
                  ) : (
                    <View style={repStyles.uploadPreview}>
                      <Image
                        source={{ uri: evidence.uri }}
                        style={repStyles.uploadThumb}
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={repStyles.uploadName}>
                          {evidence.name}
                        </Text>
                        {!!evidence.size && (
                          <Text style={repStyles.uploadSize}>
                            {Math.max(1, Math.round(evidence.size / 1024))} KB
                          </Text>
                        )}
                      </View>
                      <Pressable
                        disabled={busy}
                        onPress={() => setEvidence(null)}
                        style={repStyles.uploadRemoveBtn}
                      >
                        <UiGlyph name="trash" color="#a12d2d" size={14} />
                      </Pressable>
                    </View>
                  )}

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
      </KeyboardAvoidingView>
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
    maxHeight: '88%',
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
  privacyHint: {
    fontSize: 12,
    lineHeight: 17,
    color: '#6e5b4b',
    backgroundColor: '#faf4eb',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#ebe0d1',
  },
  label: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#4e3928',
    marginTop: 6,
  },
  choice: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e5d8c8',
    backgroundColor: '#faf7f1',
  },
  choiceActive: {
    borderColor: '#b75020',
    backgroundColor: '#fbe9da',
  },
  choiceText: {
    fontSize: 13.5,
    color: '#2f2015',
    fontWeight: '600',
  },
  input: {
    minHeight: 74,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#dfd1c0',
    backgroundColor: '#faf7f1',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    color: '#2d1d11',
  },
  uploadBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#d6bfa7',
    backgroundColor: '#fbf6ef',
  },
  uploadBoxText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#6b4e38',
  },
  uploadPreview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#ddcfc0',
    backgroundColor: '#ffffff',
  },
  uploadThumb: {
    width: 48,
    height: 48,
    borderRadius: 8,
    backgroundColor: '#efe5d8',
  },
  uploadName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#2c2018',
  },
  uploadSize: {
    fontSize: 11.5,
    color: '#7a6656',
    marginTop: 1,
  },
  uploadRemoveBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#fdebe8',
    borderWidth: 1,
    borderColor: '#e8bfb6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorText: {
    color: '#a3362a',
    fontSize: 12.5,
    marginTop: 4,
  },
  okText: {
    color: '#1b6b3a',
    fontSize: 14,
    fontWeight: '600',
    paddingVertical: 18,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#eee4d7',
  },
  secondaryBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: '#efe5d8',
  },
  secondaryBtnText: {
    color: '#4e3928',
    fontWeight: '700',
    fontSize: 13,
  },
  primaryBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: '#b75020',
  },
  primaryBtnText: {
    color: '#ffffff',
    fontWeight: '700',
    fontSize: 13,
  },
});
