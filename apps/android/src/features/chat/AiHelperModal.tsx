import React, { useContext, useEffect, useRef, useState } from 'react';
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

export type AiHelperMode = 'summary' | 'replies' | 'translate' | 'chat';

interface AiResult {
  summary: string;
  decisions: string[];
  tasks: string[];
  replies: string[];
  translation: string;
}

interface ChatTurn {
  id: string;
  role: 'user' | 'model';
  text: string;
  suggestions?: string[];
}

const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotr(x: number, n: number) {
  return (x >>> n) | (x << (32 - n));
}

function utf8Bytes(str: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < str.length; i += 1) {
    let c = str.charCodeAt(i);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        c = 0x10000 + (((c & 0x3ff) << 10) | (next & 0x3ff));
        i += 1;
        out.push(
          0xf0 | (c >> 18),
          0x80 | ((c >> 12) & 0x3f),
          0x80 | ((c >> 6) & 0x3f),
          0x80 | (c & 0x3f),
        );
      }
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return out;
}

export function sha256Hex(input: string): string {
  const bytes = utf8Bytes(input);
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  bytes.push(
    (hi >>> 24) & 0xff,
    (hi >>> 16) & 0xff,
    (hi >>> 8) & 0xff,
    hi & 0xff,
    (lo >>> 24) & 0xff,
    (lo >>> 16) & 0xff,
    (lo >>> 8) & 0xff,
    lo & 0xff,
  );

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Array<number>(64);
  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      const idx = offset + i * 4;
      w[i] =
        ((bytes[idx] << 24) |
          (bytes[idx + 1] << 16) |
          (bytes[idx + 2] << 8) |
          bytes[idx + 3]) >>>
        0;
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map(v => v.toString(16).padStart(8, '0'))
    .join('');
}

const LANGUAGES = [
  ['vi', 'Tiếng Việt'],
  ['en', 'Tiếng Anh'],
  ['ja', 'Tiếng Nhật'],
  ['ko', 'Tiếng Hàn'],
  ['zh', 'Tiếng Trung'],
] as const;

const STARTERS = [
  'Viết lời nhắn kết bạn lịch sự',
  'Soạn tin nhắn xin phép đến muộn',
  'Gợi ý lời chúc sinh nhật ngắn gọn',
];

export function selectAiSources(
  kind: 'summary' | 'replies' | 'translate',
  messages: api.Message[],
  targetMessage?: api.Message,
): { sources: api.Message[]; targetMessageId?: string } {
  const textMsgs = messages.filter(
    m => m.type === 'text' && !m.deletedAt && !!m.body?.trim(),
  );
  const validTarget =
    targetMessage &&
    targetMessage.type === 'text' &&
    !targetMessage.deletedAt &&
    !!targetMessage.body?.trim()
      ? targetMessage
      : undefined;

  if (kind === 'translate') {
    if (validTarget) {
      const latestTarget =
        textMsgs.find(
          m => m.id.toLowerCase() === validTarget.id.toLowerCase(),
        ) ?? validTarget;
      return { sources: [latestTarget] };
    }
    return { sources: textMsgs.slice(-1) };
  }

  if (kind === 'replies') {
    if (validTarget) {
      const idx = textMsgs.findIndex(
        m => m.id.toLowerCase() === validTarget.id.toLowerCase(),
      );
      const sources =
        idx >= 0
          ? textMsgs.slice(Math.max(0, idx - 24), idx + 1)
          : [validTarget];
      return {
        sources,
        targetMessageId: sources[sources.length - 1]?.id,
      };
    }
    const sources = textMsgs.slice(-25);
    return {
      sources,
      targetMessageId: sources[sources.length - 1]?.id,
    };
  }

  return { sources: textMsgs.slice(-25) };
}

const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

export function AiHelperModal({
  visible,
  initialMode,
  conversationId,
  messages,
  targetMessage,
  onClose,
  onExpired,
  onUseReply,
}: {
  visible: boolean;
  initialMode: AiHelperMode;
  conversationId: string;
  messages: api.Message[];
  targetMessage?: api.Message;
  onClose: () => void;
  onExpired?: () => void;
  onUseReply: (text: string) => void;
}) {
  const insets = useContext(SafeAreaInsetsContext) ?? ZERO_INSETS;
  const [mode, setMode] = useState<AiHelperMode>(initialMode);
  const [language, setLanguage] = useState<string>('en');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<AiResult>();
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [draft, setDraft] = useState('');
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
    };
  }, []);

  useEffect(() => {
    requestIdRef.current += 1;
    if (!visible) {
      setBusy(false);
      return;
    }
    setMode(initialMode);
    setBusy(false);
    setError('');
    setResult(undefined);
  }, [visible, initialMode, targetMessage]);

  async function runConversationAi(kind: 'summary' | 'replies' | 'translate') {
    const { sources, targetMessageId } = selectAiSources(
      kind,
      messages,
      targetMessage,
    );
    if (!sources.length) {
      setError('Chưa có tin nhắn văn bản nào để AI xử lý.');
      return;
    }
    const reqId = ++requestIdRef.current;
    setBusy(true);
    setError('');
    setResult(undefined);
    try {
      const sourceRevisions = sources.map(m =>
        sha256Hex(
          JSON.stringify([
            m.id.toLowerCase(),
            m.editedAt ?? null,
            m.body ?? '',
          ]),
        ),
      );
      const res = await api.authenticated<{ result: AiResult }>(
        `/conversations/${conversationId}/ai`,
        {
          kind,
          messageIds: sources.map(m => m.id),
          sourceRevisions,
          tone: 'friendly',
          language,
          ...(kind === 'replies' && targetMessageId ? { targetMessageId } : {}),
        },
        'POST',
        35000,
      );
      if (!mountedRef.current || requestIdRef.current !== reqId) return;
      setResult(res.result);
    } catch (e) {
      if (!mountedRef.current || requestIdRef.current !== reqId) return;
      if (e instanceof api.ApiError && e.status === 401 && onExpired) {
        onExpired();
        return;
      }
      setError(api.errorMessage(e));
    } finally {
      if (mountedRef.current && requestIdRef.current === reqId) {
        setBusy(false);
      }
    }
  }

  async function sendAiChat(promptText = draft) {
    const clean = promptText.trim();
    if (!clean || busy) return;
    const reqId = ++requestIdRef.current;
    const turnId = `${Date.now()}-${reqId}-u`;
    const nextTurns: ChatTurn[] = [
      ...turns.slice(-18),
      { id: turnId, role: 'user', text: clean },
    ];
    setTurns(nextTurns);
    setDraft('');
    setBusy(true);
    setError('');
    try {
      const res = await api.authenticated<{
        result: {
          reply: string;
          suggestions: string[];
        };
      }>(
        '/ai/chat',
        {
          messages: nextTurns.map(t => ({ role: t.role, text: t.text })),
        },
        'POST',
        35000,
      );
      if (!mountedRef.current || requestIdRef.current !== reqId) return;
      setTurns([
        ...nextTurns,
        {
          id: `${Date.now()}-${reqId}-m`,
          role: 'model',
          text: res.result.reply,
          suggestions: res.result.suggestions,
        },
      ]);
    } catch (e) {
      if (!mountedRef.current || requestIdRef.current !== reqId) return;
      setTurns(prev => prev.filter(turn => turn.id !== turnId));
      if (e instanceof api.ApiError && e.status === 401 && onExpired) {
        onExpired();
        return;
      }
      setDraft(current => (current.trim() ? current : clean));
      setError(api.errorMessage(e));
    } finally {
      if (mountedRef.current && requestIdRef.current === reqId) {
        setBusy(false);
      }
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
            aiStyles.backdrop,
            {
              paddingTop: Math.max(insets.top, 16),
              paddingBottom: Math.max(insets.bottom, 16),
            },
          ]}
          onPress={onClose}
        >
          <Pressable style={aiStyles.card} onPress={() => {}}>
            <View style={aiStyles.header}>
              <View style={{ flex: 1 }}>
                <Text style={aiStyles.title}>✦ Trợ lý AI PingPong</Text>
                <Text style={aiStyles.subtitle}>
                  Tóm tắt, dịch thuật, gợi ý trả lời &amp; soạn tin nhắn
                </Text>
              </View>
              <Pressable
                accessibilityLabel="Đóng"
                onPress={onClose}
                style={aiStyles.closeBtn}
              >
                <UiGlyph name="close" color="#5d493f" size={16} />
              </Pressable>
            </View>

            <View style={aiStyles.tabs}>
              {(
                [
                  ['summary', 'Tóm tắt'],
                  ['replies', 'Gợi ý đáp'],
                  ['translate', 'Dịch'],
                  ['chat', 'Hỏi AI'],
                ] as const
              ).map(([key, label]) => (
                <Pressable
                  key={key}
                  onPress={() => {
                    requestIdRef.current += 1;
                    setMode(key);
                    setBusy(false);
                    setError('');
                    setResult(undefined);
                  }}
                  style={[aiStyles.tab, mode === key && aiStyles.tabActive]}
                >
                  <Text
                    style={[
                      aiStyles.tabText,
                      mode === key && aiStyles.tabTextActive,
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              ))}
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={aiStyles.body}
            >
              {mode === 'chat' ? (
                <>
                  {!turns.length && (
                    <View style={{ gap: 6 }}>
                      <Text style={aiStyles.hint}>Gợi ý câu hỏi nhanh:</Text>
                      {STARTERS.map(s => (
                        <Pressable
                          key={s}
                          onPress={() => void sendAiChat(s)}
                          style={aiStyles.replyChip}
                        >
                          <Text style={aiStyles.replyChipText}>{s}</Text>
                        </Pressable>
                      ))}
                    </View>
                  )}
                  {turns.map(turn => (
                    <View
                      key={turn.id}
                      style={[
                        aiStyles.turnBubble,
                        turn.role === 'user'
                          ? aiStyles.turnUser
                          : aiStyles.turnModel,
                      ]}
                    >
                      <Text
                        style={[
                          aiStyles.turnText,
                          turn.role === 'user' && { color: '#fffdf9' },
                        ]}
                      >
                        {turn.text}
                      </Text>
                      {turn.role === 'model' && (
                        <Pressable
                          onPress={() => {
                            onUseReply(turn.text);
                            onClose();
                          }}
                          style={{ marginTop: 6 }}
                        >
                          <Text style={aiStyles.useLink}>
                            Chèn vào ô tin nhắn ↗
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  ))}
                  {busy && <ActivityIndicator color="#b75020" />}
                  <View style={aiStyles.chatInputRow}>
                    <TextInput
                      editable={!busy}
                      maxLength={2000}
                      onChangeText={setDraft}
                      placeholder="Nhập yêu cầu cho AI…"
                      placeholderTextColor="#8c7662"
                      style={[aiStyles.input, { flex: 1 }]}
                      value={draft}
                    />
                    <Pressable
                      disabled={busy || !draft.trim()}
                      onPress={() => void sendAiChat()}
                      style={[
                        aiStyles.primaryBtn,
                        (busy || !draft.trim()) && { opacity: 0.55 },
                      ]}
                    >
                      <Text style={aiStyles.primaryBtnText}>Gửi</Text>
                    </Pressable>
                  </View>
                </>
              ) : (
                <>
                  {mode === 'translate' && (
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={{ gap: 6 }}
                    >
                      {LANGUAGES.map(([code, label]) => (
                        <Pressable
                          key={code}
                          onPress={() => setLanguage(code)}
                          style={[
                            aiStyles.langChip,
                            language === code && aiStyles.tabActive,
                          ]}
                        >
                          <Text style={aiStyles.tabText}>{label}</Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  )}

                  <Pressable
                    disabled={busy}
                    onPress={() => void runConversationAi(mode)}
                    style={[aiStyles.primaryBtn, busy && { opacity: 0.6 }]}
                  >
                    <Text style={aiStyles.primaryBtnText}>
                      {busy
                        ? 'AI đang xử lý…'
                        : mode === 'summary'
                          ? 'Tóm tắt 25 tin nhắn gần nhất'
                          : mode === 'replies'
                            ? targetMessage
                              ? 'Gợi ý trả lời tin nhắn đã chọn'
                              : 'Tạo gợi ý câu trả lời'
                            : targetMessage
                              ? 'Dịch tin nhắn đã chọn'
                              : 'Dịch tin nhắn gần nhất'}
                    </Text>
                  </Pressable>

                  {!!result && (
                    <View style={aiStyles.resultBox}>
                      {mode === 'summary' && !!result.summary && (
                        <>
                          <Text style={aiStyles.resultText}>
                            {result.summary}
                          </Text>
                          {result.tasks.map((task, idx) => (
                            <Text key={idx} style={aiStyles.bulletText}>
                              • Việc cần làm: {task}
                            </Text>
                          ))}
                        </>
                      )}
                      {mode === 'translate' && !!result.translation && (
                        <Text style={aiStyles.resultText}>
                          {result.translation}
                        </Text>
                      )}
                      {mode === 'replies' &&
                        result.replies.map((rep, idx) => (
                          <Pressable
                            key={idx}
                            onPress={() => {
                              onUseReply(rep);
                              onClose();
                            }}
                            style={aiStyles.replyChip}
                          >
                            <Text style={aiStyles.replyChipText}>{rep}</Text>
                            <Text style={aiStyles.useLink}>Dùng câu này ↗</Text>
                          </Pressable>
                        ))}
                    </View>
                  )}
                </>
              )}

              {!!error && <Text style={aiStyles.errorText}>{error}</Text>}
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const aiStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(26, 18, 12, 0.45)',
    justifyContent: 'center',
    padding: 16,
  },
  card: {
    maxHeight: '86%',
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
    paddingBottom: 10,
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
  tabs: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 18,
    paddingBottom: 10,
  },
  tab: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#f5ede2',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  tabActive: {
    backgroundColor: '#fff6ec',
    borderColor: '#c55a27',
  },
  tabText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#5a4636',
  },
  tabTextActive: {
    color: '#a54216',
  },
  body: {
    paddingHorizontal: 18,
    paddingBottom: 18,
    gap: 10,
  },
  hint: {
    fontSize: 12,
    fontWeight: '600',
    color: '#776251',
  },
  langChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#f5ede2',
    borderWidth: 1,
    borderColor: '#e4d6c5',
  },
  primaryBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 11,
    backgroundColor: '#b75020',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#fffdf9',
  },
  resultBox: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#faf4ec',
    borderWidth: 1,
    borderColor: '#e8dccd',
    gap: 8,
  },
  resultText: {
    fontSize: 13.5,
    lineHeight: 20,
    color: '#2d1d11',
  },
  bulletText: {
    fontSize: 12.5,
    color: '#544031',
  },
  replyChip: {
    padding: 10,
    borderRadius: 11,
    backgroundColor: '#fffdf9',
    borderWidth: 1,
    borderColor: '#e3d4c3',
    gap: 4,
  },
  replyChipText: {
    fontSize: 13,
    color: '#2d1d11',
  },
  useLink: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#b75020',
  },
  turnBubble: {
    padding: 11,
    borderRadius: 14,
    maxWidth: '90%',
  },
  turnUser: {
    alignSelf: 'flex-end',
    backgroundColor: '#b75020',
  },
  turnModel: {
    alignSelf: 'flex-start',
    backgroundColor: '#f5ede2',
    borderWidth: 1,
    borderColor: '#e6d8c7',
  },
  turnText: {
    fontSize: 13.5,
    color: '#2d1d11',
  },
  chatInputRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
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
});
