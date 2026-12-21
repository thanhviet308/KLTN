import { NativeModules } from 'react-native';
import * as Keychain from 'react-native-keychain';
import ReactNativeBlobUtil from 'react-native-blob-util';

export const API_ORIGIN = 'https://pingpongapi.id.vn';

const API = `${API_ORIGIN}/api/v1`;
const KEYCHAIN_SERVICE = 'com.pingpong.android.refresh-token';

export interface User {
  id: string;
  email: string;
  displayName: string;
  avatarUrl?: string | null;
  role?: string;
  status?: string;
  createdAt?: string;
  isBusiness?: boolean;
  businessTier?: 'lite' | 'pro';
}

export interface Session {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: User;
}

export interface ScamRiskInfo {
  suspicious: boolean;
  score: number;
  model?: string;
  severity?: 'low' | 'medium' | 'high';
  category?: string;
  categoryLabel?: string;
  reasons?: string[];
  safetyTip?: string;
}

export interface Conversation {
  memberLimit?: number;
  id: string;
  type: 'direct' | 'group' | 'self';
  title: string | null;
  background?: string;
  nicknames?: Record<string, string>;
  unreadCount: number;
  lastMessageSequence: string;
  membership: {
    role: 'owner' | 'admin' | 'member';
    lastReadSequence: string | null;
    clearedAfterSequence?: string | null;
  };
  peer: {
    id: string;
    displayName: string;
    avatarUrl?: string | null;
    isBusiness?: boolean;
    businessTier?: 'lite' | 'pro';
  } | null;
  participants?: {
    id: string;
    displayName?: string;
    user?: {
      id: string;
      displayName: string;
      avatarUrl?: string | null;
    };
  }[];
  messageRequest?: {
    id: string | null;
    direction: 'incoming' | 'outgoing';
    status: 'pending';
    risk?: ScamRiskInfo | null;
  } | null;
  lastMessage: {
    id: string;
    senderId: string;
    senderName?: string;
    sequence: string;
    type?: Message['type'];
    body: string | null;
    content?: Message['content'];
    createdAt: string;
    deletedAt: string | null;
  } | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  senderName?: string;
  clientMessageId: string;
  sequence: string;
  type: 'text' | 'image' | 'file' | 'voice' | 'location' | 'call';
  body: string | null;
  content?: {
    mentions?: string[];
    forwarded?: boolean;
    autoReply?: boolean;
    aiGenerated?: boolean;
    scamShield?: {
      severity: 'low' | 'medium' | 'high';
      category: string;
      categoryLabel: string;
      reasons: string[];
      safetyTip: string;
    };
    attachmentId?: string;
    fileName?: string;
    mimeType?: string;
    size?: number;
    latitude?: number;
    longitude?: number;
    callId?: string;
    callType?: 'audio' | 'video';
    callStatus?: 'ended' | 'rejected' | 'missed' | 'cancelled';
    durationSeconds?: number;
    replyTo?: {
      messageId: string;
      senderId: string;
      type:
        'text' | 'image' | 'file' | 'voice' | 'location' | 'call' | 'deleted';
      excerpt: string;
    };
  } | null;
  spam?: ScamRiskInfo | null;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super(code);
  }
}

let access: string | undefined;
let expiresAt = 0;
let currentUser: User | undefined;
let pendingRefresh: Promise<Session> | undefined;

async function storedRefreshToken() {
  const credentials = await Keychain.getGenericPassword({
    service: KEYCHAIN_SERVICE,
  });
  return credentials ? credentials.password : undefined;
}

async function storeRefreshToken(refreshToken: string) {
  await Keychain.setGenericPassword('refresh', refreshToken, {
    service: KEYCHAIN_SERVICE,
    accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

async function clearLocalSession() {
  void NativeModules.PingPongPush?.bind('').catch(() => {});
  access = undefined;
  expiresAt = 0;
  currentUser = undefined;
  await Keychain.resetGenericPassword({ service: KEYCHAIN_SERVICE });
}

function remember(session: Session) {
  access = session.accessToken;
  expiresAt = Date.now() + session.expiresIn * 1000;
  currentUser = session.user;
  return session;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  bearer?: string,
  timeoutMs = 15000,
): Promise<T> {
  let timedOut = false;
  const abort = new AbortController();
  const timer = setTimeout(() => {
    timedOut = true;
    abort.abort();
  }, timeoutMs);
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      ...options,
      signal: abort.signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Auth-Client': 'android',
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        ...options.headers,
      },
    });
  } catch (error) {
    const errorName =
      error && typeof error === 'object' && 'name' in error
        ? String((error as { name?: unknown }).name)
        : '';
    if (
      timedOut ||
      abort.signal.aborted ||
      errorName === 'AbortError' ||
      errorName === 'TimeoutError'
    ) {
      throw new ApiError(408, 'REQUEST_TIMEOUT');
    }
    throw new ApiError(0, 'NETWORK_ERROR');
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { code?: string };
    throw new ApiError(response.status, body.code ?? 'UNKNOWN');
  }
  return response.status === 204
    ? (undefined as T)
    : ((await response.json()) as T);
}

export function requestRegistrationCode(email: string) {
  return request<{ challengeId: string; resendAfterSeconds: number }>(
    '/auth/register/request-code',
    {
      method: 'POST',
      body: JSON.stringify({ email }),
    },
  );
}

export function verifyRegistrationCode(challengeId: string, code: string) {
  return request<{ verificationToken: string }>('/auth/register/verify-code', {
    method: 'POST',
    body: JSON.stringify({ challengeId, code }),
  });
}

export function register(input: {
  email: string;
  password: string;
  confirmPassword: string;
  displayName: string;
  verificationToken: string;
}) {
  return request<{ user: User }>('/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function requestPasswordReset(email: string) {
  return request<{
    challengeId: string;
    expiresAt: string;
    resendAfterSeconds: number;
  }>('/auth/password-reset/request-code', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export function resetPassword(input: {
  challengeId: string;
  code: string;
  newPassword: string;
  confirmPassword: string;
}) {
  return request<void>('/auth/password-reset/confirm', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

async function acceptSession(session: Session) {
  try {
    await storeRefreshToken(session.refreshToken);
  } catch {
    await request('/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: session.refreshToken }),
    }).catch(() => undefined);
    throw new ApiError(0, 'SECURE_STORAGE_FAILED');
  }
  return remember(session);
}

export async function login(email: string, password: string) {
  const session = await request<Session>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password, deviceName: 'PingPong Android' }),
  });
  return acceptSession(session);
}

export function refresh() {
  if (!pendingRefresh) {
    pendingRefresh = (async () => {
      const refreshToken = await storedRefreshToken();
      if (!refreshToken) throw new ApiError(401, 'SESSION_REQUIRED');
      try {
        const session = await request<Session>('/auth/refresh', {
          method: 'POST',
          body: JSON.stringify({ refreshToken }),
        });
        return await acceptSession(session);
      } catch (error) {
        if (
          error instanceof ApiError &&
          (error.status === 401 || error.code === 'SESSION_EXPIRED')
        )
          await clearLocalSession();
        throw error;
      }
    })().finally(() => {
      pendingRefresh = undefined;
    });
  }
  return pendingRefresh;
}

export async function restore() {
  try {
    return await refresh();
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.status === 401 || error.code === 'SESSION_EXPIRED')
    )
      return undefined;
    throw error;
  }
}

export async function accessToken() {
  if (!access || Date.now() >= expiresAt - 30000) await refresh();
  return access!;
}

export async function authenticated<T>(
  path: string,
  body?: unknown,
  method?: string,
  timeoutMs = 15000,
) {
  const attempted = await accessToken();
  try {
    return await request<T>(
      path,
      {
        method: method ?? (body === undefined ? 'GET' : 'POST'),
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      attempted,
      timeoutMs,
    );
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    if (access === attempted) await refresh();
    return request<T>(
      path,
      {
        method: method ?? (body === undefined ? 'GET' : 'POST'),
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      access,
      timeoutMs,
    );
  }
}

export async function me() {
  const result = await authenticated<{ user: User }>('/users/me');
  currentUser = result.user;
  return result.user;
}

export function rememberUser(user: User) {
  currentUser = user;
}

export function avatarUrl(path?: string | null) {
  return path ? `${API_ORIGIN}/api/v1${path}` : undefined;
}

export interface LocalUpload {
  uri: string;
  name: string;
  mimeType: string;
}

function stripUnsafeNameChars(value: string): string {
  let out = '';
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code <= 0x1f || code === 0x7f || ch === '/' || ch === '\\') {
      out += '_';
    } else {
      out += ch;
    }
  }
  return out;
}

export function sanitizeUploadFileName(
  originalName: string | null | undefined,
  fallback = 'file',
): string {
  const cleaned = stripUnsafeNameChars(originalName ?? '').trim();
  if (!cleaned) return fallback;
  if (cleaned.length <= 255) return cleaned;
  const extMatch = /(\.[a-z0-9]{1,16})$/i.exec(cleaned);
  const ext = extMatch?.[1] ?? '';
  const baseLimit = Math.max(1, 255 - ext.length);
  const base = cleaned
    .slice(0, ext ? cleaned.length - ext.length : cleaned.length)
    .slice(0, baseLimit)
    .trim();
  return `${base || fallback}${ext}`.slice(0, 255);
}

export function normalizeUploadMimeType(rawMime?: string | null): string {
  const base = (rawMime ?? '').trim().toLowerCase().split(';')[0]?.trim() ?? '';
  if (
    base.length >= 1 &&
    base.length <= 127 &&
    base.indexOf('/') > 0 &&
    base.indexOf('/') < base.length - 1
  ) {
    return base === 'image/jpg' ? 'image/jpeg' : base;
  }
  return 'application/octet-stream';
}

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64PrefixBytes(base64: string, maxBytes = 12): number[] {
  const clean = base64.replace(/\s+/g, '');
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length && bytes.length < maxBytes; i++) {
    const ch = clean[i]!;
    if (ch === '=') break;
    const val = BASE64_ALPHABET.indexOf(ch);
    if (val < 0) continue;
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >>> bits) & 0xff);
    }
  }
  return bytes;
}

export function detectImageMimeFromBase64(
  base64: string | null | undefined,
): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (!base64) return null;
  const b = decodeBase64PrefixBytes(base64, 12);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    b.length >= 8 &&
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47 &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    b.length >= 12 &&
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export async function safeParseBlobJson<T = Record<string, unknown>>(response: {
  json: () => unknown;
}): Promise<
  { ok: true; data: T } | { ok: false; data: Record<string, unknown> }
> {
  try {
    const parsed = await response.json();
    if (parsed !== null && typeof parsed === 'object') {
      return { ok: true, data: parsed as T };
    }
    return { ok: false, data: {} };
  } catch {
    return { ok: false, data: {} };
  }
}

function normalizeBlobFetchError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  const errorName =
    error && typeof error === 'object' && 'name' in error
      ? String((error as { name?: unknown }).name)
      : '';
  const errorMessageText =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  if (
    errorName === 'AbortError' ||
    errorName === 'TimeoutError' ||
    /timed?\s*out|timeout/i.test(errorMessageText)
  ) {
    return new ApiError(408, 'REQUEST_TIMEOUT');
  }
  return new ApiError(0, 'NETWORK_ERROR');
}

function prepareUploadUri(rawUri: string): string {
  if (!rawUri.startsWith('file://')) return rawUri;
  try {
    return decodeURIComponent(rawUri);
  } catch {
    return rawUri;
  }
}

function queryString(values: Record<string, string>) {
  return Object.entries(values)
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(value)}`,
    )
    .join('&');
}

async function uploadAttempt<T>(
  path: string,
  bearer: string,
  file: LocalUpload,
) {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${bearer}`,
    // Backend requires raw binary body with application/octet-stream;
    // the file's actual MIME type is sent in the query string.
    'Content-Type': 'application/octet-stream',
    'X-Auth-Client': 'android',
  };
  if (file.uri.startsWith('content://')) {
    // Avoid ReactNativeBlobUtilBody using InputStream.available() as Content-Length
    // for SAF content:// URIs, which can return 0 or truncated lengths on cloud providers.
    headers['Transfer-Encoding'] = 'chunked';
  }
  let response: Awaited<
    ReturnType<ReturnType<typeof ReactNativeBlobUtil.config>['fetch']>
  >;
  try {
    response = await ReactNativeBlobUtil.config({ timeout: 1800000 }).fetch(
      'POST',
      `${API}${path}`,
      headers,
      ReactNativeBlobUtil.wrap(prepareUploadUri(file.uri)),
    );
  } catch (error) {
    throw normalizeBlobFetchError(error);
  }
  const status = response.info().status;
  if (status < 200 || status >= 300) {
    const problem = await safeParseBlobJson<{ code?: string }>(response);
    throw new ApiError(
      status,
      typeof problem.data.code === 'string' ? problem.data.code : 'UNKNOWN',
    );
  }
  const parsed = await safeParseBlobJson<T>(response);
  if (!parsed.ok) {
    throw new ApiError(status, 'INVALID_RESPONSE');
  }
  return parsed.data;
}

export async function uploadChatFile(
  conversationId: string,
  id: string,
  file: LocalUpload,
  type: 'image' | 'file' | 'voice',
  durationSeconds?: number,
) {
  const fallbackName =
    type === 'image' ? 'image.jpg' : type === 'voice' ? 'voice.m4a' : 'file';
  const query = queryString({
    clientMessageId: id,
    fileName: sanitizeUploadFileName(file.name, fallbackName),
    type,
    mimeType: normalizeUploadMimeType(file.mimeType),
    ...(type === 'voice' &&
    typeof durationSeconds === 'number' &&
    Number.isInteger(durationSeconds) &&
    durationSeconds >= 0
      ? { durationSeconds: String(durationSeconds) }
      : {}),
  });
  const path = `/conversations/${conversationId}/messages/upload?${query}`;
  const runWithAuth = async () => {
    const attempted = await accessToken();
    try {
      return await uploadAttempt<{ message: Message }>(path, attempted, file);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      if (access === attempted) await refresh();
      return uploadAttempt<{ message: Message }>(path, access!, file);
    }
  };
  try {
    return await runWithAuth();
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 503) throw error;
    for (const delayMs of [1200, 2500]) {
      await new Promise<void>(resolve => setTimeout(resolve, delayMs));
      try {
        return await runWithAuth();
      } catch (retryError) {
        if (!(retryError instanceof ApiError) || retryError.status !== 503)
          throw retryError;
        if (delayMs === 2500) throw retryError;
      }
    }
    throw error;
  }
}

export async function uploadReportEvidence(
  reportId: string,
  file: { uri: string; name: string },
) {
  const safeName = sanitizeUploadFileName(file.name, 'evidence.jpg');
  const query = queryString({ fileName: safeName });
  const path = `/reports/${reportId}/evidence?${query}`;
  const payload: LocalUpload = {
    uri: file.uri,
    name: safeName,
    mimeType: 'application/octet-stream',
  };
  const attempted = await accessToken();
  try {
    return await uploadAttempt<{ attached: boolean }>(path, attempted, payload);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    if (access === attempted) await refresh();
    return uploadAttempt<{ attached: boolean }>(path, access!, payload);
  }
}

async function downloadAttempt(
  path: string,
  bearer: string,
  extension?: string,
) {
  let response: Awaited<
    ReturnType<ReturnType<typeof ReactNativeBlobUtil.config>['fetch']>
  >;
  try {
    response = await ReactNativeBlobUtil.config({
      fileCache: true,
      ...(extension ? { appendExt: extension.replace(/^\./, '') } : {}),
      timeout: 600000,
    }).fetch('GET', `${API}${path}`, {
      Authorization: `Bearer ${bearer}`,
      'X-Auth-Client': 'android',
    });
  } catch (error) {
    throw normalizeBlobFetchError(error);
  }
  const status = response.info().status;
  if (status < 200 || status >= 300) {
    const problem = await safeParseBlobJson<{ code?: string }>(response);
    try {
      await response.flush?.();
    } catch {
      /* Ignore cache cleanup error for failed downloads. */
    }
    throw new ApiError(
      status,
      typeof problem.data.code === 'string' ? problem.data.code : 'UNKNOWN',
    );
  }
  return response.path();
}

export async function downloadChatFile(
  conversationId: string,
  messageId: string,
  fileName?: string,
) {
  const path = `/conversations/${conversationId}/messages/${messageId}/file`;
  const extension = fileName?.match(/\.([a-z0-9]{1,10})$/i)?.[1];
  const attempted = await accessToken();
  try {
    return await downloadAttempt(path, attempted, extension);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    if (access === attempted) await refresh();
    return downloadAttempt(path, access!, extension);
  }
}

export async function logout() {
  const refreshToken = await storedRefreshToken();
  try {
    if (refreshToken)
      await request('/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
      });
  } finally {
    await clearLocalSession();
  }
}

export interface AiTranscriptResult {
  transcript: string;
  language: string;
  translation: string;
  replies: string[];
}

export interface AiTranscribeOptions {
  translateTo?: 'vi' | 'en' | 'ja' | 'ko' | 'zh' | 'fr';
  includeReplies?: boolean;
  tone?: 'concise' | 'friendly' | 'formal';
}

export async function transcribeVoiceMessage(
  conversationId: string,
  messageId: string,
  options?: AiTranscribeOptions,
) {
  const payload: AiTranscribeOptions = {};
  if (options?.translateTo) payload.translateTo = options.translateTo;
  if (options?.includeReplies) payload.includeReplies = true;
  if (options?.tone) payload.tone = options.tone;
  return authenticated<{ messageId: string; result: AiTranscriptResult }>(
    `/conversations/${conversationId}/messages/${messageId}/transcribe`,
    payload,
    'POST',
    45000,
  );
}

export function user() {
  return currentUser;
}

export function errorMessage(error: unknown) {
  if (!(error instanceof ApiError)) {
    const errorName =
      error && typeof error === 'object' && 'name' in error
        ? String((error as { name?: unknown }).name)
        : '';
    if (errorName === 'AbortError' || errorName === 'TimeoutError') {
      return 'Yêu cầu xử lý quá lâu. Vui lòng thử lại sau.';
    }
    return 'Có lỗi xảy ra. Vui lòng thử lại.';
  }
  if (error.code === 'REQUEST_TIMEOUT')
    return 'Yêu cầu xử lý quá lâu. Vui lòng thử lại sau.';
  if (error.code === 'NETWORK_ERROR')
    return 'Không thể kết nối máy chủ. Kiểm tra mạng và thử lại.';
  if (error.code === 'SECURE_STORAGE_FAILED')
    return 'Không thể lưu phiên an toàn trên thiết bị.';
  const messages: Record<string, string> = {
    REQUEST_TIMEOUT: 'Yêu cầu xử lý quá lâu. Vui lòng thử lại sau.',
    USER_BUSY: 'Người nhận hoặc bạn hiện đang bận trong một cuộc gọi khác.',
    HIGHER_TIER_ACTIVE:
      'Gói cao hơn vẫn còn hạn. Bạn có thể gia hạn gói hiện tại hoặc chờ hết hạn.',
    PIN_LIMIT: 'Cuộc trò chuyện đã đạt giới hạn tối đa 50 tin nhắn được ghim.',
    POLL_CLOSED: 'Cuộc bình chọn đã đóng.',
    MESSAGE_DELETED:
      'Tin nhắn đã bị thu hồi nên không thể thực hiện thao tác này.',
    MESSAGE_EDIT_UNSUPPORTED: 'Tin nhắn này không hỗ trợ chỉnh sửa.',
    FORWARD_SOURCE_CHANGED:
      'Tin nhắn nguồn đã thay đổi. Hãy tải lại và chuyển tiếp lại.',
    FILE_TOO_LARGE: 'Tệp vượt quá dung lượng cho phép.',
    CLOUD_PLAN_CHANGED:
      'Gói vừa thay đổi hoặc đã tạm ngừng bán. Hãy tải lại bảng giá.',
    EMPTY_FILE: 'Không thể gửi tệp rỗng.',
    INVALID_IMAGE:
      'Ảnh không hợp lệ hoặc định dạng chưa được hỗ trợ. Hãy thử ảnh PNG, JPEG hoặc WebP.',
    INVALID_AUDIO: 'Bản ghi âm không hợp lệ hoặc định dạng chưa được hỗ trợ.',
    INVALID_CONTENT_TYPE: 'Định dạng tải lên không hợp lệ. Vui lòng thử lại.',
    UPLOAD_BUSY: 'Máy chủ đang xử lý tệp khác. Hãy thử gửi lại sau vài giây.',
    UPLOAD_TIMEOUT: 'Tải tệp quá lâu. Kiểm tra kết nối và gửi lại.',
    CLOUD_QUOTA_EXCEEDED:
      'Cloud đã đầy. Hãy xóa bớt tệp hoặc nâng cấp dung lượng.',
    STORAGE_QUOTA_EXCEEDED: 'Tài khoản đã đạt giới hạn lưu trữ tệp 512 MB.',
    MESSAGE_IDEMPOTENCY_CONFLICT:
      'Nội dung gửi lại không khớp với tin nhắn ban đầu.',
    ATTACHMENT_NOT_FOUND: 'Tệp không còn khả dụng hoặc bạn không có quyền tải.',
    ORDER_RATE_LIMITED:
      'Bạn thao tác đổi mã thanh toán quá nhanh. Vui lòng đợi 1 phút rồi thử lại.',
    REPORT_TARGET_UNAVAILABLE:
      'Nội dung không còn khả dụng hoặc bạn không có quyền xem.',
    REPORT_SELF: 'Bạn không thể báo cáo chính mình.',
    REPORT_RATE_LIMIT:
      'Bạn đã gửi nhiều báo cáo. Vui lòng thử lại sau một giờ.',
    CURRENT_PASSWORD_INVALID: 'Mật khẩu hiện tại chưa đúng.',
    PASSWORD_UNCHANGED: 'Mật khẩu mới cần khác mật khẩu hiện tại.',
    EMAIL_ALREADY_EXISTS: 'Email này đã được sử dụng.',
    EMAIL_VERIFICATION_REQUIRED: 'Email cần được xác minh trước khi đăng ký.',
    INVALID_VERIFICATION_CODE: 'Mã xác minh chưa đúng hoặc đã hết hạn.',
    FRIEND_REQUEST_ALREADY_EXISTS: 'Lời mời kết bạn đã tồn tại.',
    FRIENDSHIP_ALREADY_EXISTS: 'Hai bạn đã là bạn bè.',
    FRIENDSHIP_REQUIRED: 'Bạn cần kết bạn trước khi nhắn tin.',
    MESSAGE_EDIT_CONFLICT: 'Tin nhắn đã thay đổi. Hãy tải lại và thử lại.',
    MESSAGE_SEND_FORBIDDEN: 'Hiện không thể gửi tin nhắn vào cuộc trò chuyện.',
    AI_NOT_CONFIGURED: 'Trợ lý AI hiện chưa sẵn sàng. Vui lòng thử lại sau.',
    AI_SOURCE_UNAVAILABLE:
      'Một số tin đã bị thu hồi hoặc không còn quyền truy cập. Hãy chọn lại nội dung.',
    AI_SOURCE_CHANGED:
      'Tin nguồn đã thay đổi. Hãy kiểm tra và tạo lại kết quả.',
    AI_INPUT_INVALID: 'Hãy chọn lại tin nhắn và các tùy chọn AI.',
    AI_INPUT_EMPTY: 'Chưa có nội dung văn bản để xử lý.',
    AI_INPUT_TOO_LARGE: 'Nội dung quá dài. Hãy chọn ít tin nhắn hơn.',
    AI_BUSY: 'AI đang xử lý yêu cầu khác. Vui lòng thử lại sau.',
    PAYMENT_UNAVAILABLE:
      'Thanh toán SePay chưa được cấu hình. Vui lòng quay lại sau.',
    GROUP_MEMBER_LIMIT: 'Nhóm đã đạt giới hạn thành viên.',
    BUSINESS_REQUIRED: 'Tính năng này yêu cầu gói PingPong Business còn hạn.',
    BUSINESS_PRO_REQUIRED:
      'Tính năng này yêu cầu gói PingPong Business Pro còn hạn.',
    COMMUNITY_QUOTA:
      'Bạn đã đạt giới hạn cộng đồng của gói hiện tại. Nâng cấp Business Pro để sở hữu đến 5 cộng đồng.',
    GROUP_TOO_SMALL: 'Nhóm cần đủ 100 thành viên để nâng cấp.',
    AI_QUOTA_EXCEEDED:
      'Bạn đã dùng hết hạn mức AI trong giờ này. Vui lòng thử lại sau.',
    AI_PROVIDER_LIMIT:
      'Dịch vụ AI đang đạt giới hạn sử dụng. Vui lòng thử lại sau.',
    AI_UNAVAILABLE: 'Chưa thể kết nối dịch vụ AI. Vui lòng thử lại sau.',
    AI_TIMEOUT: 'AI xử lý quá lâu. Hãy thử lại với ít tin nhắn hơn.',
    AI_INVALID_OUTPUT: 'AI trả kết quả chưa hợp lệ. Vui lòng thử lại.',
    AI_INCOMPLETE:
      'AI chưa hoàn tất kết quả. Hãy chọn ít nội dung hơn và thử lại.',
    AI_REFUSED: 'AI không thể xử lý nội dung này. Hãy thử chọn nội dung khác.',
    GAME_FORBIDDEN:
      'Chỉ chủ phòng hoặc quản trị viên nhóm mới có thể thực hiện thao tác này.',
    INVALID_RESPONSE: 'Phản hồi từ máy chủ không hợp lệ. Vui lòng thử lại.',
  };
  if (messages[error.code]) return messages[error.code];
  if (error.status === 401)
    return 'Phiên hoặc thông tin đăng nhập không hợp lệ.';
  if (error.status === 429)
    return 'Bạn thao tác quá nhanh. Vui lòng chờ một lát.';
  if (error.status >= 500) return 'Máy chủ đang gặp sự cố. Vui lòng thử lại.';
  return 'Yêu cầu chưa hợp lệ. Vui lòng kiểm tra lại.';
}
