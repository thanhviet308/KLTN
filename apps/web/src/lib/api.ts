import type { SharedUserProfile } from '@chat/contracts/business-rules';
import { BACKEND_ORIGIN } from './config';
import { clearHistoryCache } from './chat-history-cache';

function sanitizeUploadFileName(
  originalName: string | null | undefined,
  fallback = 'file',
): string {
  let cleaned = '';
  for (const ch of originalName ?? '') {
    const code = ch.charCodeAt(0);
    cleaned +=
      code <= 0x1f || code === 0x7f || ch === '/' || ch === '\\' ? '_' : ch;
  }
  cleaned = cleaned.trim();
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

function normalizeUploadMimeType(rawMime?: string | null): string {
  const base = (rawMime ?? '').trim().toLowerCase().split(';')[0]?.trim() ?? '';
  if (
    base.length >= 1 &&
    base.length <= 127 &&
    base.indexOf('/') > 0 &&
    base.indexOf('/') < base.length - 1
  ) {
    return base;
  }
  return 'application/octet-stream';
}

// Local development uses Vite's proxy so HttpOnly session cookies stay same-site.
export const API_ORIGIN = import.meta.env.DEV ? '' : BACKEND_ORIGIN;

export interface PingPongDesktopBridge {
  isDesktop?: boolean;
  platform?: string;
  version?: string;
  setUnreadCount?: (count: number) => void;
  notifyMessage?: (user: string, id: string, title: string) => void;
  onNotificationClick?: (
    handler: (user: string, id: string) => void,
  ) => () => void;
  endIncomingCall?: () => void;
  revealForIncomingCall?: (call: {
    id: string;
    title: string;
    avatar?: string | null;
    video: boolean;
    expiresAt: number;
  }) => void;
  onIncomingAction?: (
    handler: (id: string, action: 'accept' | 'reject') => void,
  ) => () => void;
  clearNotifications?: () => void;
  openExternal?: (url: string) => Promise<void>;
}

export const DESKTOP_DOWNLOAD_URL =
  (
    import.meta as { env?: Record<string, string | undefined> }
  ).env?.VITE_DESKTOP_DOWNLOAD_URL?.trim() ||
  'https://github.com/thanhviet308/KLTN/releases/download/desktop-latest/PingPong-Setup.exe';

export function getDesktopBridge(): PingPongDesktopBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  const bridge = (window as { pingpongDesktop?: PingPongDesktopBridge })
    .pingpongDesktop;
  return bridge?.isDesktop ? bridge : undefined;
}

export function isDesktopApp(): boolean {
  if (getDesktopBridge()) return true;
  return (
    typeof navigator !== 'undefined' &&
    /PingPongDesktop\//i.test(navigator.userAgent)
  );
}

export type User = SharedUserProfile;

interface Session {
  accessToken: string;
  expiresIn: number;
  user: User;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

let token: string | undefined;
let expiresAt = 0;
let pendingRefresh: Promise<Session> | undefined;
let sessionGeneration = 0;
let sessionUserId: string | undefined;
let initialConversationsPromise: Promise<unknown> | undefined;

const SESSION_HINT_KEY = 'pingpong:has-session';

function setSessionHint(active: boolean) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (active) window.localStorage.setItem(SESSION_HINT_KEY, '1');
    else window.localStorage.removeItem(SESSION_HINT_KEY);
  } catch {
    /* Ignore storage access restrictions. */
  }
}

export function hasSessionHint(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      window.localStorage?.getItem(SESSION_HINT_KEY) === '1'
    );
  } catch {
    return false;
  }
}
let blockedUntil = 0;
let nextBackgroundAt = 0;
let scheduledPriority = 0;
let requestTimer: ReturnType<typeof setTimeout> | undefined;
const requestQueue: {
  priority: number;
  run: () => void;
}[] = [];

// Foreground requests and media/history loads start immediately unless paused
// by a server/proxy 429; background receipts/reactions are paced at 250ms and
// yield to foreground work.
function drainRequests() {
  if (!requestQueue.length) return;
  const priority = Math.min(...requestQueue.map((item) => item.priority));
  const now = Date.now();
  if (requestTimer) {
    if (priority < 2 && scheduledPriority >= 2 && now >= blockedUntil) {
      clearTimeout(requestTimer);
      requestTimer = undefined;
    } else {
      return;
    }
  }
  const delay = Math.max(
    0,
    blockedUntil - now,
    priority >= 2 ? nextBackgroundAt - now : 0,
  );
  scheduledPriority = priority;
  requestTimer = setTimeout(() => {
    requestTimer = undefined;
    if (!requestQueue.length) return;
    const nextPriority = Math.min(...requestQueue.map((item) => item.priority));
    const current = Date.now();
    const wait = Math.max(
      blockedUntil - current,
      nextPriority >= 2 ? nextBackgroundAt - current : 0,
    );
    if (wait > 0) {
      drainRequests();
      return;
    }
    const index = requestQueue.findIndex(
      (item) => item.priority === nextPriority,
    );
    const [item] = requestQueue.splice(index, 1);
    nextBackgroundAt = current + 250;
    item.run();
    drainRequests();
  }, delay);
}
function scheduledRequest(path: string, run: () => Promise<Response>) {
  const generation = sessionGeneration;
  return new Promise<Response>((resolve, reject) => {
    requestQueue.push({
      priority: /\/(?:reactions|receipts|read|delivered)(?:\?|$)/.test(path)
        ? 2
        : /\/messages\?|\/file$/.test(path)
          ? 1
          : 0,
      run: () => {
        if (generation !== sessionGeneration) {
          reject(new ApiError(0, 'SESSION_CHANGED'));
          return;
        }
        run().then((response) => {
          if (response.status === 429) {
            const seconds = Number(response.headers.get('Retry-After'));
            const retryAt = Date.parse(
              response.headers.get('Retry-After') ?? '',
            );
            const delay =
              Number.isFinite(seconds) && seconds > 0
                ? seconds * 1000
                : Number.isFinite(retryAt)
                  ? retryAt - Date.now()
                  : 5000;
            blockedUntil = Math.max(
              blockedUntil,
              Date.now() + Math.max(1000, delay),
            );
            if (requestTimer) clearTimeout(requestTimer);
            requestTimer = undefined;
            drainRequests();
          }
          resolve(response);
        }, reject);
      },
    });
    drainRequests();
  });
}

const fileCache = new Map<string, Blob>();
const fileUrlCache = new Map<string, string>();
const pendingFiles = new Map<string, Promise<Blob>>();
const missingFileUntil = new Map<string, number>();
let fileCacheBytes = 0;
const FILE_CACHE_LIMIT = 50 * 1024 * 1024;

function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: unknown }).name;
  return name === 'TimeoutError' || name === 'AbortError';
}

function isUnreadableFileError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  return (error as { name?: unknown }).name === 'NotReadableError';
}

async function request<T>(
  path: string,
  body?: unknown,
  bearer?: string,
  method?: string,
  timeoutMs = 15000,
): Promise<T> {
  const effectiveMethod = method ?? (body === undefined ? 'GET' : 'POST');
  const canRetryTransient = effectiveMethod === 'GET';
  // Safari blocks cross-site refresh cookies. Vercel forwards these requests
  // under the web origin, preserving the backend's HttpOnly cookie path.
  const sameOriginAuth =
    path.startsWith('/auth/') &&
    typeof navigator !== 'undefined' &&
    (/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (/Macintosh/.test(navigator.userAgent) &&
        (navigator.maxTouchPoints > 1 ||
          navigator.vendor === 'Apple Computer, Inc.'))) &&
    !isDesktopApp();
  const send = () =>
    scheduledRequest(path, () =>
      fetch(`${sameOriginAuth ? '' : API_ORIGIN}/api/v1${path}`, {
        method: effectiveMethod,
        credentials: 'include',
        headers: {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          'X-Auth-Client': 'web',
          ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      }),
    );
  let response: Response;
  let transientRetryUsed = false;
  try {
    response = await send();
  } catch (error) {
    if (error instanceof ApiError && error.code === 'SESSION_CHANGED')
      throw error;
    if (isTimeoutError(error)) throw new ApiError(408, 'REQUEST_TIMEOUT');
    if (
      !canRetryTransient ||
      (typeof navigator !== 'undefined' && navigator.onLine === false)
    ) {
      throw new ApiError(0, 'NETWORK_ERROR');
    }
    // Idle keep-alive sockets, waking background tabs, or brief upstream reloads
    // can fail a single GET; retry once before surfacing a network outage.
    await new Promise((resolve) => setTimeout(resolve, 250));
    transientRetryUsed = true;
    try {
      response = await send();
    } catch (retryError) {
      if (
        retryError instanceof ApiError &&
        retryError.code === 'SESSION_CHANGED'
      )
        throw retryError;
      if (isTimeoutError(retryError))
        throw new ApiError(408, 'REQUEST_TIMEOUT');
      throw new ApiError(0, 'NETWORK_ERROR');
    }
  }
  if (
    canRetryTransient &&
    !transientRetryUsed &&
    [502, 503, 504].includes(response.status)
  ) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    try {
      response = await send();
    } catch (retryError) {
      if (
        retryError instanceof ApiError &&
        retryError.code === 'SESSION_CHANGED'
      )
        throw retryError;
      if (isTimeoutError(retryError))
        throw new ApiError(408, 'REQUEST_TIMEOUT');
      throw new ApiError(0, 'NETWORK_ERROR');
    }
  }
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new ApiError(
      response.status,
      error.code ?? (response.status === 429 ? 'RATE_LIMITED' : 'UNKNOWN'),
    );
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

function remember(session: Session) {
  if (sessionUserId && sessionUserId !== session.user.id) clearSession();
  sessionUserId = session.user.id;
  token = session.accessToken;
  expiresAt = Date.now() + session.expiresIn * 1000;
  setSessionHint(true);
  return session;
}

export function prefetchInitialConversations() {
  if (!initialConversationsPromise) {
    const started = authenticated('/conversations?limit=20');
    initialConversationsPromise = started;
    void started.catch(() => {
      if (initialConversationsPromise === started) {
        initialConversationsPromise = undefined;
      }
    });
  }
}

export function consumeInitialConversations<T>(): Promise<T> | undefined {
  const pending = initialConversationsPromise as Promise<T> | undefined;
  initialConversationsPromise = undefined;
  return pending;
}

export function refresh() {
  if (!pendingRefresh) {
    // HttpOnly cookies are shared by tabs. Serialize rotations until Set-Cookie
    // has been applied, so another tab never submits the consumed refresh token.
    const rotate = () => request<Session>('/auth/refresh', {});
    const coordinatedRotation = async () => {
      return typeof navigator !== 'undefined' && navigator.locks
        ? await navigator.locks.request('pingpong-session-refresh', rotate)
        : await rotate();
    };
    pendingRefresh = coordinatedRotation()
      .then(remember)
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 401) clearSession();
        throw error;
      })
      .finally(() => {
        pendingRefresh = undefined;
      });
  }
  return pendingRefresh;
}

export async function me(): Promise<User> {
  return (await authenticated<{ user: User }>('/users/me')).user;
}
export async function accessToken() {
  if (!token || Date.now() >= expiresAt - 30000) await refresh();
  return token!;
}

export async function authenticated<T>(
  path: string,
  body?: unknown,
  method?: string,
  timeoutMs = 15000,
): Promise<T> {
  if (!token || Date.now() >= expiresAt - 30000) await refresh();
  const attemptedToken = token;
  try {
    return await request<T>(path, body, attemptedToken, method, timeoutMs);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    // A parallel request may already have renewed the token while this one
    // was in flight. Retry with that token instead of rotating again.
    if (token === attemptedToken) await refresh();
    return request<T>(path, body, token, method, timeoutMs);
  }
}

async function binaryRequest(path: string, file?: Blob): Promise<Response> {
  const attempt = (bearer: string) =>
    scheduledRequest(path, () =>
      fetch(`${API_ORIGIN}/api/v1${path}`, {
        method: file ? 'POST' : 'GET',
        credentials: 'include',
        headers: {
          Authorization: `Bearer ${bearer}`,
          'X-Auth-Client': 'web',
          ...(file ? { 'Content-Type': 'application/octet-stream' } : {}),
        },
        body: file,
        signal: AbortSignal.timeout(
          file && file.size > 50 * 1048576 ? 1800000 : file ? 120_000 : 600_000,
        ),
      }),
    );
  try {
    let currentToken = await accessToken();
    let response: Response;
    let transientRetryUsed = false;
    try {
      response = await attempt(currentToken);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'SESSION_CHANGED') {
        throw error;
      }
      if (isTimeoutError(error)) {
        throw new ApiError(408, file ? 'UPLOAD_TIMEOUT' : 'REQUEST_TIMEOUT');
      }
      if (isUnreadableFileError(error)) {
        throw new ApiError(0, 'FILE_UNREADABLE');
      }
      // Uploads are idempotent by clientMessageId. A local development proxy
      // can briefly retain a stale upstream socket after a reload/restart.
      await new Promise((resolve) => setTimeout(resolve, 400));
      transientRetryUsed = true;
      currentToken = await accessToken();
      response = await attempt(currentToken);
    }
    if (response.status === 401) {
      if (token === currentToken) await refresh();
      currentToken = await accessToken();
      response = await attempt(currentToken);
    }
    if (file && response.status === 503) {
      // Retry UPLOAD_BUSY / transient upstream 503 with progressive backoff
      // so concurrent uploads can finish rather than failing immediately.
      for (const delayMs of [1200, 2500]) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        currentToken = await accessToken();
        response = await attempt(currentToken);
        if (response.status !== 503) break;
      }
    } else if (response.status >= 500 && !transientRetryUsed) {
      // Retry one transient server/proxy failure automatically. The upload URL
      // retains the same clientMessageId, preventing a duplicate message when
      // the first request reached the API but its response was interrupted.
      await new Promise((resolve) => setTimeout(resolve, 500));
      currentToken = await accessToken();
      response = await attempt(currentToken);
    }
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new ApiError(
        response.status,
        error.code ?? (response.status === 429 ? 'RATE_LIMITED' : 'UNKNOWN'),
      );
    }
    return response;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (isTimeoutError(error)) {
      throw new ApiError(408, file ? 'UPLOAD_TIMEOUT' : 'REQUEST_TIMEOUT');
    }
    if (isUnreadableFileError(error)) {
      throw new ApiError(0, 'FILE_UNREADABLE');
    }
    throw new ApiError(0, 'NETWORK_ERROR');
  }
}

export async function uploadChatFile<T>(
  conversationId: string,
  clientMessageId: string,
  file: File,
  type: 'image' | 'file' | 'voice',
  durationSeconds?: number,
) {
  const fallbackName =
    type === 'image' ? 'image' : type === 'voice' ? 'voice' : 'file';
  const query = new URLSearchParams({
    clientMessageId,
    fileName: sanitizeUploadFileName(file.name, fallbackName),
    type,
    mimeType: normalizeUploadMimeType(file.type),
  });
  if (
    type === 'voice' &&
    typeof durationSeconds === 'number' &&
    Number.isInteger(durationSeconds) &&
    durationSeconds >= 0
  ) {
    query.set('durationSeconds', String(durationSeconds));
  }
  return (
    await binaryRequest(
      `/conversations/${conversationId}/messages/upload?${query}`,
      file,
    )
  ).json() as Promise<T>;
}

export function currentUserId() {
  return sessionUserId;
}

function revokeCachedUrl(key: string) {
  const url = fileUrlCache.get(key);
  if (url) {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function')
      URL.revokeObjectURL(url);
    fileUrlCache.delete(key);
  }
}

function objectUrlForFile(key: string, blob: Blob) {
  let url = fileUrlCache.get(key);
  if (
    !url &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    url = URL.createObjectURL(blob);
    if (fileCache.has(key)) fileUrlCache.set(key, url);
  }
  return url ?? '';
}

export function peekChatFileUrl(conversationId: string, messageId: string) {
  const key = `${conversationId}:${messageId}`;
  const cached = fileCache.get(key);
  if (!cached) return '';
  fileCache.delete(key);
  fileCache.set(key, cached);
  return objectUrlForFile(key, cached);
}

export async function chatFileUrl(
  conversationId: string,
  messageId: string,
  automatic = false,
) {
  const key = `${conversationId}:${messageId}`;
  if (automatic && (missingFileUntil.get(key) ?? 0) > Date.now())
    throw new ApiError(404, 'ATTACHMENT_NOT_FOUND');
  const blob = await chatFile(conversationId, messageId);
  if (fileCache.has(key))
    return { url: objectUrlForFile(key, blob), ephemeral: false };
  return { url: URL.createObjectURL(blob), ephemeral: true };
}

export async function chatFile(conversationId: string, messageId: string) {
  const key = `${conversationId}:${messageId}`;
  const cached = fileCache.get(key);
  if (cached) {
    fileCache.delete(key);
    fileCache.set(key, cached);
    return cached;
  }
  const pending = pendingFiles.get(key);
  if (pending) return pending;
  const generation = sessionGeneration;
  const request = binaryRequest(
    `/conversations/${conversationId}/messages/${messageId}/file`,
  )
    .then((response) => response.blob())
    .then((blob) => {
      if (generation !== sessionGeneration)
        throw new ApiError(0, 'SESSION_CHANGED');
      if (blob.size <= FILE_CACHE_LIMIT) {
        while (
          fileCacheBytes + blob.size > FILE_CACHE_LIMIT &&
          fileCache.size
        ) {
          const oldest = fileCache.keys().next().value!;
          fileCacheBytes -= fileCache.get(oldest)!.size;
          fileCache.delete(oldest);
          revokeCachedUrl(oldest);
        }
        revokeCachedUrl(key);
        fileCache.set(key, blob);
        fileCacheBytes += blob.size;
      }
      return blob;
    })
    .then(
      (blob) => {
        missingFileUntil.delete(key);
        return blob;
      },
      (error: unknown) => {
        if (
          generation === sessionGeneration &&
          error instanceof ApiError &&
          error.code === 'ATTACHMENT_NOT_FOUND'
        ) {
          const now = Date.now();
          for (const [id, until] of missingFileUntil)
            if (until <= now) missingFileUntil.delete(id);
          missingFileUntil.set(key, now + 60_000);
        }
        throw error;
      },
    )
    .finally(() => {
      if (pendingFiles.get(key) === request) pendingFiles.delete(key);
    });
  pendingFiles.set(key, request);
  return request;
}

export async function reportImage(
  reportId: string,
  options?: { source?: 'evidence' },
) {
  const qs = options?.source ? `?source=${options.source}` : '';
  return (await binaryRequest(`/admin/reports/${reportId}/image${qs}`)).blob();
}

export async function uploadReportEvidence(reportId: string, file: File) {
  const query = new URLSearchParams({
    fileName: sanitizeUploadFileName(file.name, 'evidence.webp'),
  });
  return (
    await binaryRequest(`/reports/${reportId}/evidence?${query}`, file)
  ).json() as Promise<{ attached: boolean }>;
}

export const register = (body: {
  email: string;
  password: string;
  displayName: string;
  confirmPassword: string;
  verificationToken: string;
}) => request('/auth/register', body);
export const requestRegistrationCode = (email: string) =>
  request<{
    challengeId: string;
    expiresAt: string;
    resendAfterSeconds: number;
  }>('/auth/register/request-code', { email });
export const verifyRegistrationCode = (challengeId: string, code: string) =>
  request<{ verificationToken: string; expiresAt: string }>(
    '/auth/register/verify-code',
    { challengeId, code },
  );

export const requestPasswordReset = (email: string) =>
  request<{
    challengeId: string;
    expiresAt: string;
    resendAfterSeconds: number;
  }>('/auth/password-reset/request-code', { email });

export const resetPassword = (input: {
  challengeId: string;
  code: string;
  newPassword: string;
  confirmPassword: string;
}) => request<void>('/auth/password-reset/confirm', input);
export function detectBrowserDeviceName(
  ua = typeof navigator !== 'undefined' ? navigator.userAgent : '',
): string {
  if (!ua) return 'Trình duyệt web';
  const os = /iPad/i.test(ua)
    ? 'iPadOS'
    : /iPhone|iPod/i.test(ua)
      ? 'iPhone (iOS)'
      : /Android/i.test(ua)
        ? 'Android'
        : /Windows/i.test(ua)
          ? 'Windows'
          : /Macintosh|Mac OS X/i.test(ua)
            ? 'macOS'
            : /Linux/i.test(ua)
              ? 'Linux'
              : 'Máy tính';
  if (/PingPongDesktop\//i.test(ua)) {
    return `PingPong Desktop · ${os}`;
  }
  const browser = /Zalo/i.test(ua)
    ? 'Zalo'
    : /FBAN|FBIOS|Messenger/i.test(ua)
      ? 'Messenger'
      : /coc_coc_browser/i.test(ua)
        ? 'Cốc Cốc'
        : /EdgA?\/|EdgiOS\//i.test(ua)
          ? 'Edge'
          : /OPR\/|OPiOS\//i.test(ua)
            ? 'Opera'
            : /Firefox\/|FxiOS\//i.test(ua)
              ? 'Firefox'
              : /CriOS\/|Chrome\//i.test(ua)
                ? 'Chrome'
                : /Safari\//i.test(ua)
                  ? 'Safari'
                  : 'Trình duyệt';
  return `${browser} · ${os}`;
}

export const login = async (email: string, password: string) =>
  remember(
    await request<Session>('/auth/login', {
      email,
      password,
      deviceName: detectBrowserDeviceName(),
    }),
  );
export async function logout() {
  try {
    await request('/auth/logout', {});
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
  }
  clearSession();
}
const sessionClearListeners = new Set<() => void>();
export function onSessionClear(listener: () => void) {
  sessionClearListeners.add(listener);
  return () => {
    sessionClearListeners.delete(listener);
  };
}

export function clearSession() {
  sessionGeneration++;
  sessionUserId = undefined;
  initialConversationsPromise = undefined;
  setSessionHint(false);
  getDesktopBridge()?.setUnreadCount?.(0);
  getDesktopBridge()?.clearNotifications?.();
  blockedUntil = 0;
  nextBackgroundAt = 0;
  for (const key of fileUrlCache.keys()) revokeCachedUrl(key);
  fileCache.clear();
  pendingFiles.clear();
  missingFileUntil.clear();
  fileCacheBytes = 0;
  clearHistoryCache();
  sessionClearListeners.forEach((listener) => listener());
  token = undefined;
  expiresAt = 0;
}

export function errorMessage(error: unknown) {
  if (error instanceof ApiError) {
    const messages: Record<string, string> = {
      FILE_TOO_LARGE: 'Tệp vượt quá dung lượng cho phép.',
      CLOUD_PLAN_CHANGED:
        'Gói vừa thay đổi hoặc đã tạm ngừng bán. Hãy tải lại bảng giá.',
      CLOUD_ADMIN_CHANGED:
        'Dữ liệu vừa thay đổi. Hãy đóng cửa sổ và làm mới trước khi tiếp tục.',
      CLOUD_PLAN_LIMITS:
        'Dung lượng, giới hạn tệp và thời hạn khôi phục của Max phải bằng hoặc cao hơn Cloud+.',
      EMPTY_FILE: 'Không thể gửi tệp rỗng.',
      INVALID_CONTENT_TYPE: 'Định dạng tải lên không hợp lệ. Vui lòng thử lại.',
      INVALID_IMAGE:
        'Ảnh không hợp lệ hoặc định dạng chưa được hỗ trợ. Hãy thử ảnh PNG, JPEG hoặc WebP.',
      INVALID_AUDIO: 'Bản ghi âm không hợp lệ hoặc định dạng chưa được hỗ trợ.',
      INVALID_LOCATION: 'Vị trí chưa hợp lệ. Hãy lấy lại vị trí và gửi lại.',
      UPLOAD_BUSY: 'Máy chủ đang xử lý tệp khác. Hãy thử gửi lại sau vài giây.',
      UPLOAD_TIMEOUT: 'Tải tệp quá lâu. Kiểm tra kết nối và gửi lại.',
      REQUEST_TIMEOUT: 'Yêu cầu xử lý quá lâu. Vui lòng thử lại.',
      FILE_UNREADABLE:
        'Không thể đọc tệp từ thiết bị (tệp có thể đang bị mở bởi ứng dụng khác hoặc đã di chuyển). Hãy đóng ứng dụng đang dùng tệp và thử lại.',
      CLOUD_QUOTA_EXCEEDED:
        'Cloud đã đầy. Hãy xóa bớt tệp hoặc nâng cấp dung lượng.',
      STORAGE_QUOTA_EXCEEDED: 'Tài khoản đã đạt giới hạn lưu trữ tệp 512 MB.',
      ATTACHMENT_NOT_FOUND:
        'Tệp không còn khả dụng hoặc bạn không có quyền tải.',
      AVATAR_INVALID:
        'Ảnh đại diện không hợp lệ. Vui lòng chọn ảnh tĩnh PNG, JPEG hoặc WebP (tối đa 15 MB).',
      INVALID_CREDENTIALS: 'Email hoặc mật khẩu không đúng.',
      CURRENT_PASSWORD_INVALID: 'Mật khẩu hiện tại chưa đúng.',
      EMAIL_ALREADY_REGISTERED:
        'Email này đã có tài khoản. Hãy đăng nhập hoặc dùng Quên mật khẩu.',
      EMAIL_ALREADY_EXISTS:
        'Email này đã được sử dụng. Hãy đăng nhập hoặc dùng email khác.',
      AI_NOT_CONFIGURED: 'Trợ lý AI hiện chưa sẵn sàng. Vui lòng thử lại sau.',
      AI_SOURCE_UNAVAILABLE:
        'Một số tin đã bị thu hồi hoặc không còn quyền truy cập. Hãy chọn lại nội dung.',
      AI_SOURCE_CHANGED:
        'Tin nguồn đã thay đổi. Hãy kiểm tra và tạo lại kết quả.',
      AI_INPUT_INVALID: 'Hãy chọn lại tin nhắn và các tùy chọn AI.',
      AI_INPUT_EMPTY: 'Chưa có nội dung văn bản để xử lý.',
      AI_INPUT_TOO_LARGE: 'Nội dung quá dài. Hãy chọn ít tin nhắn hơn.',
      AI_BUSY: 'AI đang xử lý yêu cầu khác. Vui lòng thử lại sau.',
      AI_QUOTA_EXCEEDED:
        'Bạn đã dùng hết hạn mức AI trong giờ này. Vui lòng thử lại sau.',
      AI_PROVIDER_LIMIT:
        'Dịch vụ AI đang đạt giới hạn sử dụng. Vui lòng thử lại sau.',
      AI_UNAVAILABLE: 'Chưa thể kết nối dịch vụ AI. Vui lòng thử lại sau.',
      AI_TIMEOUT: 'AI xử lý quá lâu. Hãy thử lại với ít tin nhắn hơn.',
      AI_INVALID_OUTPUT: 'AI trả kết quả chưa hợp lệ. Vui lòng thử lại.',
      AI_INCOMPLETE:
        'AI chưa hoàn tất kết quả. Hãy chọn ít nội dung hơn và thử lại.',
      AI_REFUSED:
        'AI không thể xử lý nội dung này. Hãy thử chọn nội dung khác.',
      PASSWORD_UNCHANGED: 'Mật khẩu mới cần khác mật khẩu hiện tại.',
      PASSWORD_STATE_CONFLICT: 'Tài khoản vừa thay đổi. Vui lòng thử lại.',
      MESSAGE_SEND_FORBIDDEN:
        'Bạn không còn quyền gửi tin nhắn trong cuộc trò chuyện này.',
      MESSAGE_IDEMPOTENCY_CONFLICT:
        'Nội dung gửi lại không khớp với tin nhắn ban đầu.',
      MESSAGE_NOT_FOUND:
        'Tin nhắn không còn tồn tại hoặc bạn không có quyền xem.',
      MESSAGE_SEQUENCE_EXHAUSTED:
        'Cuộc trò chuyện đã đạt giới hạn lưu tin nhắn.',
      FRIENDSHIP_REQUIRED:
        'Bạn cần kết bạn với người này trước khi tạo hội thoại hoặc mời vào nhóm.',
      MESSAGING_PERMISSION_REQUIRED:
        'Hai người cần kết bạn hoặc chấp nhận tin nhắn chờ trước khi trò chuyện.',
      SELF_MESSAGE_REQUEST: 'Bạn không thể gửi tin nhắn chờ cho chính mình.',
      MESSAGE_REQUEST_PENDING: 'Bạn đã gửi một tin nhắn chờ cho người này.',
      MESSAGE_REQUEST_RECEIVED:
        'Người này đã gửi tin nhắn chờ cho bạn. Hãy mở mục Tin nhắn chờ để phản hồi.',
      MESSAGE_REQUEST_ACCEPTED: 'Hai người đã có thể nhắn tin với nhau.',
      MESSAGE_REQUEST_NOT_FOUND: 'Tin nhắn chờ không còn tồn tại.',
      MESSAGE_REQUEST_STATE_CONFLICT: 'Tin nhắn chờ đã được xử lý.',
      MESSAGE_REQUEST_FORBIDDEN: 'Bạn không có quyền xử lý tin nhắn chờ này.',
      CONVERSATION_NOT_FOUND:
        'Hội thoại không còn tồn tại hoặc bạn không còn quyền truy cập.',
      CONVERSATION_FORBIDDEN:
        'Quyền của bạn trong nhóm đã thay đổi. Hãy tải lại hội thoại.',
      DIRECT_CONVERSATION_IMMUTABLE:
        'Không thể thay đổi thành viên hoặc tên của trò chuyện riêng.',
      CUSTOMIZATION_UNAVAILABLE:
        'Máy chủ chưa hỗ trợ tùy chỉnh đoạn chat. Cần cập nhật backend để đổi nền hoặc biệt danh. Cuộc trò chuyện của bạn vẫn được giữ nguyên.',
      CONVERSATION_INPUT_INVALID:
        'Thông tin hội thoại chưa hợp lệ. Kiểm tra tên nhóm và thành viên.',
      IDEMPOTENCY_CONFLICT:
        'Yêu cầu tạo nhóm đã thay đổi. Hãy kiểm tra thông tin và tạo lại.',
      GROUP_INVITE_INVALID: 'Liên kết đã bị hủy hoặc nhóm không còn tồn tại.',
      PAYMENT_UNAVAILABLE:
        'Thanh toán SePay chưa được cấu hình. Vui lòng quay lại sau.',
      GROUP_MEMBER_LIMIT: 'Nhóm đã đạt giới hạn thành viên.',
      BUSINESS_REQUIRED: 'Tính năng này yêu cầu gói PingPong Business còn hạn.',
      BUSINESS_PRO_REQUIRED:
        'Tính năng này yêu cầu gói PingPong Business Pro còn hạn.',
      COMMUNITY_QUOTA:
        'Bạn đã đạt giới hạn cộng đồng của gói hiện tại. Nâng cấp Business Pro để sở hữu đến 5 cộng đồng.',
      GROUP_TOO_SMALL: 'Nhóm cần đủ 100 thành viên để nâng cấp.',
      OWNER_TRANSFER_REQUIRED: 'Hãy chuyển quyền chủ nhóm trước khi rời nhóm.',
      CALL_ALREADY_OPEN:
        'Hội thoại đang có một cuộc gọi khác. Hãy tiếp tục hoặc kết thúc cuộc gọi đó.',
      CALL_NOT_FOUND: 'Cuộc gọi không còn tồn tại hoặc đã kết thúc.',
      CALL_NOT_ACCEPTED:
        'Hãy nhấn Trả lời hoặc Tham gia lại để kết nối vào cuộc gọi.',
      CALL_STATE_CONFLICT:
        'Trạng thái cuộc gọi vừa thay đổi. Vui lòng thử lại.',
      CALL_NO_RECIPIENTS:
        'Cuộc gọi cần ít nhất một thành viên đang hoạt động khác.',
      GAME_DIRECT_ONLY:
        'Trò chơi hiện chỉ hỗ trợ trong cuộc trò chuyện riêng giữa hai người.',
      GAME_ALREADY_OPEN: 'Cuộc trò chuyện đang có một ván đấu chưa kết thúc.',
      GAME_NOT_FOUND: 'Ván đấu không còn tồn tại hoặc bạn không có quyền xem.',
      GAME_FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
      GAME_STATE_CONFLICT: 'Trạng thái ván đấu vừa thay đổi. Hãy thử lại.',
      GAME_NOT_YOUR_TURN: 'Chưa đến lượt của bạn.',
      GAME_CELL_OCCUPIED: 'Ô này đã có quân. Hãy chọn ô khác.',
      GAME_COLUMN_FULL: 'Cột này đã đầy. Hãy chọn cột khác.',
      GAME_CELL_INVALID: 'Vị trí vừa chọn không hợp lệ.',
      SELF_CONVERSATION: 'Bạn không thể tạo trò chuyện riêng với chính mình.',
      ALREADY_FRIENDS: 'Hai bạn đã là bạn bè.',
      INCOMING_REQUEST_EXISTS:
        'Người này đã gửi lời mời cho bạn. Hãy mở mục Lời mời để phản hồi.',
      USER_UNAVAILABLE: 'Người dùng này hiện không khả dụng.',
      FRIEND_REQUEST_NOT_FOUND:
        'Lời mời không còn tồn tại. Hãy tải lại danh sách.',
      FRIEND_REQUEST_STATE_CONFLICT:
        'Lời mời đã được xử lý. Hãy tải lại danh sách.',
      FRIENDSHIP_STATE_CONFLICT:
        'Quan hệ bạn bè đã thay đổi. Hãy tải lại danh sách.',
      FRIEND_REQUEST_FORBIDDEN:
        'Bạn không thể thực hiện thao tác này với lời mời.',
      ADMIN_REQUIRED: 'Bạn cần quyền quản trị viên để thực hiện thao tác này.',
      CANNOT_BLOCK_SELF:
        'Bạn không thể tự khóa hoặc xóa tài khoản quản trị đang đăng nhập.',
      CANNOT_CHANGE_SELF_ROLE:
        'Bạn không thể tự gỡ quyền quản trị viên của chính mình.',
      ADMIN_ACCOUNT_PROTECTED:
        'Tài khoản quản trị viên được bảo vệ. Hãy gỡ quyền Admin trước khi khóa hoặc xóa.',
      USER_NOT_FOUND: 'Không tìm thấy tài khoản người dùng.',
      USER_BUSY: 'Người nhận đang trong một cuộc gọi khác.',
      HIGHER_TIER_ACTIVE:
        'Gói cao hơn vẫn còn hạn. Bạn có thể gia hạn gói hiện tại hoặc chờ hết hạn.',
      PIN_LIMIT: 'Cuộc trò chuyện đã đạt giới hạn 50 tin nhắn được ghim.',
      POLL_CLOSED: 'Bình chọn này đã đóng.',
      POLL_IDEMPOTENCY_CONFLICT:
        'Yêu cầu tạo bình chọn đã thay đổi. Vui lòng thử lại.',
      MESSAGE_DELETED: 'Tin nhắn này đã bị thu hồi.',
      MESSAGE_EDIT_UNSUPPORTED: 'Không thể chỉnh sửa loại tin nhắn này.',
      FORWARD_SOURCE_CHANGED:
        'Tin nhắn gốc vừa thay đổi. Hãy thử chuyển tiếp lại.',
      CONVERSATION_UNAVAILABLE: 'Cuộc trò chuyện này hiện không khả dụng.',
      INVALID_CONTENT_TARGET: 'Loại nội dung cần xóa không hợp lệ.',
      INVALID_CURSOR: 'Phân trang không hợp lệ. Hãy tải lại danh sách.',
    };
    if (messages[error.code]) return messages[error.code];
    if (error.code === 'AUTH_BUSY')
      return 'Máy chủ đang bận xử lý đăng nhập. Vui lòng thử lại sau vài giây.';
  }
  if (!(error instanceof ApiError)) return 'Có lỗi xảy ra. Vui lòng thử lại.';
  if (error.code === 'MAIL_NOT_CONFIGURED')
    return 'Chức năng gửi email chưa được cấu hình. Vui lòng thử lại sau.';
  if (error.code === 'MAIL_DELIVERY_FAILED')
    return 'Chưa gửi được email. Vui lòng chờ một phút rồi thử lại.';
  if (error.code === 'INVALID_VERIFICATION_CODE')
    return 'Mã không đúng, đã hết hạn hoặc đã dùng. Kiểm tra lại hoặc yêu cầu mã mới.';
  if (error.code === 'INVALID_PASSWORD_RESET_CODE')
    return 'Mã đặt lại mật khẩu không đúng, đã hết hạn hoặc đã dùng. Kiểm tra lại hoặc gửi mã mới.';
  if (error.code === 'EMAIL_VERIFICATION_REQUIRED')
    return 'Xác minh email đã hết hạn. Vui lòng bắt đầu lại.';
  if (error.code === 'PASSWORD_CONFIRMATION_MISMATCH')
    return 'Hai mật khẩu chưa khớp nhau.';
  if (error.status === 0)
    return 'Không thể kết nối máy chủ. Kiểm tra kết nối và thử lại.';
  if (error.status === 429)
    return 'Bạn đã thử quá nhiều lần. Vui lòng chờ một lát rồi thử lại.';
  if (error.status >= 500)
    return 'Máy chủ đang gặp sự cố. Vui lòng thử lại sau.';
  if (error.status === 409)
    return 'Thao tác bị xung đột trạng thái. Vui lòng tải lại và thử lại.';
  if (error.status === 401)
    return 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.';
  if (error.status === 403)
    return 'Không thể truy cập tài khoản. Vui lòng liên hệ người quản trị.';
  return 'Thông tin chưa hợp lệ. Vui lòng kiểm tra và thử lại.';
}
