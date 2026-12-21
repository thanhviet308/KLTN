import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Plus, Share2, Sparkles, X } from 'lucide-react';
import { UiIcon } from '../../components/UiIcon';
import { isCoarseTouchDevice } from './touch-message-gestures';

const LocationMap = lazy(() =>
  import('./LocationMap').then((m) => ({ default: m.LocationMap })),
);
import {
  decodeVoiceDuration,
  measureVoiceDurationSeconds,
  resolveVoiceDuration,
  validVoiceDuration,
  voiceTimeline,
} from './voice-timeline';
import * as api from '../../lib/api';
import type { Message } from '../../lib/chat-model';
import {
  classifyChatUpload,
  MAX_CHAT_FILE_BYTES,
  prepareChatUploadFile,
} from './image-upload';
import {
  DEFAULT_MAP_LOCATION,
  formatGeolocationError,
  getGeolocationAttemptOptions,
  isEmbeddedInAppBrowser,
} from './location-helper';

export interface MediaDraft {
  type: 'image' | 'file' | 'voice' | 'location';
  file?: File;
  durationSeconds?: number;
  location?: { latitude: number; longitude: number };
}

/**
 * Triggers a browser download via a DOM-attached anchor because detached
 * anchor.click() is ignored in several iOS Safari and mobile WebView builds.
 */
export function triggerAnchorDownload(url: string, fileName: string) {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  window.setTimeout(() => {
    anchor.remove();
  }, 150);
}

function canNativeShareFile(file: File): boolean {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function'
  ) {
    return false;
  }
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/**
 * Saves or shares a downloaded chat attachment. On touch browsers that support
 * Web Share with files (iOS Safari, Android Chrome), opens the native share/save
 * sheet and falls back cleanly to an attached <a download> click.
 */
export async function saveChatAttachment({
  blob,
  url,
  fileName,
  preferShare = false,
}: {
  blob?: Blob;
  url: string;
  fileName: string;
  preferShare?: boolean;
}): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const shouldTryShare = preferShare || isCoarseTouchDevice();
  if (shouldTryShare && blob && typeof File !== 'undefined') {
    const shareFile = new File([blob], fileName, {
      type: blob.type || 'application/octet-stream',
    });
    if (canNativeShareFile(shareFile)) {
      try {
        await navigator.share({
          files: [shareFile],
          title: fileName,
        });
        return 'shared';
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === 'AbortError') {
          return 'cancelled';
        }
        /* Fall back to DOM-attached anchor download below. */
      }
    }
  }
  triggerAnchorDownload(url, fileName);
  return 'downloaded';
}

const VOICE_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/aac',
  'audio/ogg;codecs=opus',
] as const;

function selectVoiceRecorderMimeType(): string | undefined {
  if (
    typeof MediaRecorder === 'undefined' ||
    typeof MediaRecorder.isTypeSupported !== 'function'
  ) {
    return undefined;
  }
  return VOICE_MIME_CANDIDATES.find((candidate) => {
    try {
      return MediaRecorder.isTypeSupported(candidate);
    } catch {
      return false;
    }
  });
}

function voiceFileExtension(mime: string): string {
  const normalized = mime.toLowerCase();
  if (normalized.startsWith('audio/mp4')) return 'm4a';
  if (normalized.startsWith('audio/aac')) return 'aac';
  if (normalized.startsWith('audio/ogg')) return 'ogg';
  return 'webm';
}

function stopMediaRecorder(target: MediaRecorder | undefined) {
  if (!target) return;
  if (target.state === 'recording' || target.state === 'paused') {
    try {
      target.stop();
    } catch {
      /* Recorder may have already transitioned to inactive. */
    }
  }
}

function stopMediaStream(target: MediaStream | undefined) {
  if (!target) return;
  target.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      /* Ignore tracks that are already stopped. */
    }
  });
}

export function MediaTools({
  isCloud,
  disabled,
  maxFileMb = 10,
  hasOpenGame,
  onOpenGame,
  onSend,
  onError,
}: {
  disabled: boolean;
  maxFileMb?: number;
  isCloud?: boolean;
  hasOpenGame?: boolean;
  onOpenGame?: () => void;
  onSend: (draft: MediaDraft) => Promise<void>;
  onError: (error: string) => void;
}) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [starting, setStarting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const attachWrap = useRef<HTMLDivElement>(null);
  const menuOpen = attachOpen && !disabled && !busy && !recording;
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!attachWrap.current?.contains(event.target as Node)) {
        setAttachOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAttachOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);
  const [location, setLocation] = useState<MediaDraft['location']>();
  const [locationOpen, setLocationOpen] = useState(false);
  const [locationError, setLocationError] = useState('');
  const [locationDenied, setLocationDenied] = useState(false);
  const [manualLocation, setManualLocation] = useState(false);
  const locationDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = locationDialog.current;
    if (!dialog) return;
    if (locationOpen && !disabled) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [locationOpen, disabled]);
  const input = useRef<HTMLInputElement>(null);
  const recorder = useRef<MediaRecorder | undefined>(undefined);
  const stream = useRef<MediaStream | undefined>(undefined);
  const alive = useRef(true);
  const generation = useRef(0);
  const recordingTokenRef = useRef(0);
  const recordingCancelledRef = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const locationWatchdog = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  function stopRecording() {
    if (recorder.current) {
      stopMediaRecorder(recorder.current);
      return;
    }
    if (starting) cancelRecording();
  }
  function cancelRecording() {
    recordingCancelledRef.current = true;
    recordingTokenRef.current++;
    clearTimeout(timer.current);
    const activeRecorder = recorder.current;
    recorder.current = undefined;
    stopMediaRecorder(activeRecorder);
    stopMediaStream(stream.current);
    stream.current = undefined;
    setRecording(false);
    setStarting(false);
    setBusy(false);
  }
  useEffect(() => {
    if (!recording) return;
    const startedAt = Date.now();
    const tick = setInterval(
      () => setSeconds(Math.floor((Date.now() - startedAt) / 1000)),
      250,
    );
    return () => clearInterval(tick);
  }, [recording]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      generation.current++;
      recordingCancelledRef.current = true;
      recordingTokenRef.current++;
      clearTimeout(timer.current);
      clearTimeout(locationWatchdog.current);
      const activeRecorder = recorder.current;
      recorder.current = undefined;
      stopMediaRecorder(activeRecorder);
      stopMediaStream(stream.current);
      stream.current = undefined;
    };
  }, []);
  useEffect(() => {
    if (!disabled) return;
    generation.current++;
    recordingCancelledRef.current = true;
    recordingTokenRef.current++;
    clearTimeout(timer.current);
    clearTimeout(locationWatchdog.current);
    const activeRecorder = recorder.current;
    recorder.current = undefined;
    stopMediaRecorder(activeRecorder);
    stopMediaStream(stream.current);
    stream.current = undefined;
    setRecording(false);
    setStarting(false);
    setBusy(false);
    setLocation(undefined);
    setManualLocation(false);
    setLocationOpen(false);
  }, [disabled]);
  const maxBytes = Math.max(MAX_CHAT_FILE_BYTES, maxFileMb * 1024 * 1024);
  const sizeHint = `Chọn tệp có dung lượng từ 1 byte đến ${maxFileMb} MB${!isCloud && maxFileMb < 50 ? ' (nâng cấp Business để gửi tới 50 MB)' : ''}.`;
  const send = async (draft: MediaDraft) => {
    if (draft.file && draft.file.size === 0) {
      onError(sizeHint);
      return;
    }
    if (draft.file && draft.type !== 'image' && draft.file.size > maxBytes) {
      onError(sizeHint);
      return;
    }
    setBusy(true);
    try {
      let nextDraft = draft;
      if (draft.file && draft.type === 'image') {
        const prepared =
          isCloud && maxFileMb > 20
            ? { file: draft.file, type: draft.type }
            : await prepareChatUploadFile(draft.file);
        if (prepared.file.size === 0 || prepared.file.size > maxBytes) {
          if (alive.current) {
            onError(sizeHint);
          }
          return;
        }
        nextDraft = { ...draft, file: prepared.file, type: prepared.type };
      } else if (draft.file && draft.type === 'voice') {
        const durationSeconds = await measureVoiceDurationSeconds(
          draft.file,
          draft.durationSeconds,
        );
        if (!alive.current) return;
        nextDraft = { ...draft, durationSeconds };
      }
      await onSend(nextDraft);
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  async function record() {
    if (disabled || starting || recording) return;
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      onError(
        'Trình duyệt này chưa hỗ trợ ghi âm. Hãy dùng HTTPS hoặc localhost.',
      );
      return;
    }
    const token = ++recordingTokenRef.current;
    recordingCancelledRef.current = false;
    setBusy(true);
    setStarting(true);
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (
        !alive.current ||
        recordingCancelledRef.current ||
        token !== recordingTokenRef.current
      ) {
        stopMediaStream(media);
        return;
      }
      stream.current = media;
      const mime = selectVoiceRecorderMimeType();
      const next = mime
        ? new MediaRecorder(media, { mimeType: mime })
        : new MediaRecorder(media);
      const chunks: Blob[] = [];
      let size = 0;
      let startedAt = 0;
      next.onstart = () => {
        startedAt = Date.now();
      };
      next.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
          size += event.data.size;
        }
        if (size > 10 * 1024 * 1024) stopMediaRecorder(next);
      };
      next.onerror = () => {
        recordingCancelledRef.current = true;
        recordingTokenRef.current++;
        stopMediaStream(media);
        if (stream.current === media) stream.current = undefined;
        if (recorder.current === next) recorder.current = undefined;
        clearTimeout(timer.current);
        if (alive.current) {
          setRecording(false);
          onError('Không thể ghi âm.');
        }
      };
      next.onstop = () => {
        clearTimeout(timer.current);
        stopMediaStream(media);
        if (stream.current === media) stream.current = undefined;
        if (recorder.current === next) recorder.current = undefined;
        if (
          !alive.current ||
          recordingCancelledRef.current ||
          token !== recordingTokenRef.current
        ) {
          return;
        }
        setRecording(false);
        if (chunks.length === 0 || size === 0) {
          onError('Bản ghi âm quá ngắn. Hãy thử lại.');
          return;
        }
        const durationSeconds = startedAt
          ? Math.min(
              60,
              Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
            )
          : undefined;
        const resolvedMime =
          next.mimeType || mime || chunks[0]?.type || 'audio/webm';
        const extension = voiceFileExtension(resolvedMime);
        void send({
          type: 'voice',
          durationSeconds,
          file: new File(chunks, `voice-${Date.now()}.${extension}`, {
            type: resolvedMime,
          }),
        });
      };
      if (
        !alive.current ||
        recordingCancelledRef.current ||
        token !== recordingTokenRef.current
      ) {
        stopMediaStream(media);
        if (stream.current === media) stream.current = undefined;
        return;
      }
      recorder.current = next;
      startedAt = Date.now();
      next.start(1000);
      setSeconds(0);
      setRecording(true);
      timer.current = setTimeout(() => {
        stopMediaRecorder(next);
      }, 60000);
    } catch {
      stopMediaStream(stream.current);
      stream.current = undefined;
      recorder.current = undefined;
      if (
        alive.current &&
        !recordingCancelledRef.current &&
        token === recordingTokenRef.current
      ) {
        onError('Không thể ghi âm. Kiểm tra quyền truy cập micro.');
      }
    } finally {
      if (alive.current && token === recordingTokenRef.current) {
        setBusy(false);
        setStarting(false);
      }
    }
  }
  function locate() {
    const version = ++generation.current;
    clearTimeout(locationWatchdog.current);
    setLocationDenied(false);
    if (!navigator.geolocation) {
      setLocation(undefined);
      setManualLocation(false);
      setLocationError(
        'Trình duyệt không hỗ trợ lấy vị trí tự động. Bạn vẫn có thể chọn vị trí trực tiếp trên bản đồ.',
      );
      setLocationOpen(true);
      void import('leaflet').catch(() => {});
      return;
    }
    const embedded = isEmbeddedInAppBrowser(navigator.userAgent);
    const userAgent = navigator.userAgent;
    clearTimeout(locationWatchdog.current);
    setManualLocation(false);
    setLocation(undefined);
    setLocationError('');
    setLocationOpen(true);

    if (window.isSecureContext === false) {
      setBusy(false);
      setLocationError(
        formatGeolocationError({ embedded, secureContext: false }),
      );
      void import('leaflet').catch(() => {});
      return;
    }

    setBusy(true);
    // Fetch the code in parallel with geolocation, without requesting map tiles.
    void import('leaflet').catch(() => {});
    const policyDocument = document as Document & {
      permissionsPolicy?: { allowsFeature: (feature: string) => boolean };
      featurePolicy?: { allowsFeature: (feature: string) => boolean };
    };
    const policy =
      policyDocument.permissionsPolicy ?? policyDocument.featurePolicy;
    const policyAllowed = policy?.allowsFeature('geolocation');
    if (policyAllowed === false) {
      setBusy(false);
      setLocationError(formatGeolocationError({ embedded, policyAllowed }));
      return;
    }
    let permissionState: PermissionState | undefined;
    let lastFailure: { code?: number; browserMessage?: string } | undefined;
    // Query alongside the request: do not await and lose the button's user gesture.
    try {
      void navigator.permissions
        ?.query({ name: 'geolocation' })
        .then((status) => {
          if (!alive.current || version !== generation.current) return;
          permissionState = status.state;
          if (lastFailure)
            setLocationError(
              formatGeolocationError({
                ...lastFailure,
                userAgent,
                embedded,
                permissionState,
                policyAllowed,
              }),
            );
        })
        .catch(() => {});
    } catch {
      /* Older browsers may not support querying this permission. */
    }
    const requestPosition = (highAccuracy: boolean) => {
      let settled = false;
      const attempt = getGeolocationAttemptOptions(embedded, highAccuracy);
      const failAttempt = (code?: number, browserMessage?: string) => {
        if (settled || !alive.current || version !== generation.current) return;
        settled = true;
        clearTimeout(locationWatchdog.current);
        // If coarse/network location fails or stalls, try high-accuracy once before giving up.
        if (code !== 1 && !highAccuracy) {
          locationWatchdog.current = setTimeout(() => {
            if (alive.current && version === generation.current)
              requestPosition(true);
          }, 300);
          return;
        }
        setBusy(false);
        setLocationDenied(code === 1);
        lastFailure = { code, browserMessage };
        setLocationError(
          formatGeolocationError({
            code,
            embedded,
            secureContext: window.isSecureContext,
            permissionState,
            policyAllowed,
            browserMessage,
            userAgent,
          }),
        );
      };

      // Guard against WebViews that silently ignore getCurrentPosition without calling error().
      locationWatchdog.current = setTimeout(() => {
        failAttempt(3);
      }, attempt.watchdogMs);

      try {
        navigator.geolocation.getCurrentPosition(
          (position) => {
            if (settled || !alive.current || version !== generation.current)
              return;
            settled = true;
            clearTimeout(locationWatchdog.current);
            setBusy(false);
            setManualLocation(false);
            setLocation({
              latitude: position.coords.latitude,
              longitude: position.coords.longitude,
            });
          },
          (error) => failAttempt(error.code, error.message),
          {
            timeout: attempt.timeoutMs,
            maximumAge: attempt.maximumAgeMs,
            enableHighAccuracy: attempt.enableHighAccuracy,
          },
        );
      } catch {
        failAttempt(2);
      }
    };
    requestPosition(false);
  }
  function pickLocationManually() {
    generation.current++;
    clearTimeout(locationWatchdog.current);
    setBusy(false);
    setLocationError('');
    setManualLocation(true);
    setLocation(DEFAULT_MAP_LOCATION);
  }
  function closeLocation() {
    generation.current++;
    clearTimeout(locationWatchdog.current);
    setLocationOpen(false);
    setLocation(undefined);
    setManualLocation(false);
    setBusy(false);
  }
  return (
    <div className={`media-tools${recording ? ' is-recording' : ''}`}>
      <input
        ref={input}
        type="file"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file)
            void send({
              file,
              type: classifyChatUpload(file),
            });
        }}
      />
      {!recording && (
        <div ref={attachWrap} className="composer-more-wrap">
          <button
            className={`composer-more-button${menuOpen ? ' is-open' : ''}${hasOpenGame ? ' has-open-game' : ''}`}
            type="button"
            disabled={disabled || busy}
            onClick={() => setAttachOpen((open) => !open)}
            aria-label="Mở menu đính kèm"
            title="Thêm vào tin nhắn"
            aria-expanded={menuOpen}
            aria-haspopup="menu"
          >
            <Plus size={20} aria-hidden="true" />
            {hasOpenGame && (
              <span className="composer-game-badge" aria-hidden="true" />
            )}
          </button>
          {menuOpen && (
            <div
              className="composer-attach-menu"
              role="menu"
              aria-label="Thêm vào tin nhắn"
            >
              <button
                type="button"
                role="menuitem"
                className="composer-attach-item"
                onClick={() => {
                  setAttachOpen(false);
                  input.current?.click();
                }}
              >
                <span className="composer-attach-icon" aria-hidden="true">
                  <UiIcon name="image" size={18} />
                </span>
                <span>Ảnh hoặc tệp</span>
              </button>
              {onOpenGame && (
                <button
                  type="button"
                  role="menuitem"
                  className={`composer-attach-item${hasOpenGame ? ' is-highlighted' : ''}`}
                  onClick={() => {
                    setAttachOpen(false);
                    onOpenGame();
                  }}
                >
                  <span className="composer-attach-icon" aria-hidden="true">
                    <UiIcon name="game" size={18} />
                  </span>
                  <span>Trò chơi trong chat</span>
                  {hasOpenGame && (
                    <span className="composer-attach-pill">Đang chơi</span>
                  )}
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                className="composer-attach-item"
                onClick={() => {
                  setAttachOpen(false);
                  locate();
                }}
              >
                <span className="composer-attach-icon" aria-hidden="true">
                  <UiIcon name="location" size={18} />
                </span>
                <span>Chia sẻ vị trí</span>
              </button>
            </div>
          )}
        </div>
      )}
      {recording ? (
        <>
          <button
            className="record-stop"
            type="button"
            aria-label="Dừng và gửi bản ghi âm"
            title="Dừng và gửi bản ghi âm"
            onClick={stopRecording}
          >
            <UiIcon name="stop" />
            <span>Dừng và gửi</span>
          </button>
          <button
            className="record-cancel"
            type="button"
            aria-label="Hủy ghi âm"
            title="Hủy ghi âm"
            onClick={cancelRecording}
          >
            <UiIcon name="close" />
            <span>Hủy</span>
          </button>
          <div
            className="recording-info"
            role="status"
            aria-label="Đang ghi âm"
          >
            <span className="recording-dot" aria-hidden="true" />
            <span>
              Đang ghi âm{' '}
              <strong>
                {Math.floor(seconds / 60)}:
                {String(seconds % 60).padStart(2, '0')}
              </strong>
              <small> / 1:00</small>
            </span>
          </div>
        </>
      ) : (
        <button
          type="button"
          disabled={disabled || (busy && !starting)}
          onClick={() => {
            if (starting) cancelRecording();
            else void record();
          }}
          className="record-button"
          aria-label={starting ? 'Hủy yêu cầu truy cập micro' : 'Ghi âm'}
          title={starting ? 'Hủy yêu cầu truy cập micro' : 'Ghi âm'}
        >
          <UiIcon name="microphone" />
        </button>
      )}
      {busy && !locationOpen && (
        <span className="media-status" role="status">
          {starting ? 'Đang chờ quyền truy cập micro…' : 'Đang xử lý…'}
        </span>
      )}
      <dialog
        ref={locationDialog}
        className="location-preview"
        aria-labelledby="location-preview-title"
        onCancel={closeLocation}
      >
        {locationOpen && (
          <>
            <header>
              <h2 id="location-preview-title">Chia sẻ vị trí hiện tại</h2>
              <button
                type="button"
                aria-label="Đóng bản đồ"
                disabled={busy && !!location}
                onClick={closeLocation}
              >
                <UiIcon name="close" />
              </button>
            </header>
            {location ? (
              <>
                <Suspense
                  fallback={
                    <p className="location-map-status" role="status">
                      Đang tải bản đồ…
                    </p>
                  }
                >
                  <LocationMap
                    latitude={location.latitude}
                    longitude={location.longitude}
                    zoom={manualLocation ? 12 : 16}
                    onSelect={setLocation}
                  />
                </Suspense>
                <p>
                  {manualLocation
                    ? 'Nhấp hoặc chạm vào bản đồ để đặt ghim vị trí muốn chia sẻ.'
                    : 'Kiểm tra hoặc chạm vào bản đồ để điều chỉnh vị trí trước khi chia sẻ.'}
                </p>
                <small>
                  {location.latitude.toFixed(5)},{' '}
                  {location.longitude.toFixed(5)}
                  {' · '}
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${location.latitude},${location.longitude}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Mở bản đồ
                  </a>
                </small>
              </>
            ) : (
              <div className="location-pending" role="status">
                <span>
                  {locationError ||
                    'Đang lấy vị trí… Hãy cho phép truy cập khi trình duyệt hỏi. Nếu không thấy hộp thoại, kiểm tra biểu tượng vị trí ở bên phải thanh địa chỉ.'}
                </span>
                {locationError && (
                  <div className="location-pending-actions">
                    <button type="button" onClick={locate}>
                      {locationDenied
                        ? 'Đã bật quyền, kiểm tra lại'
                        : 'Thử lại'}
                    </button>
                    <button
                      type="button"
                      className="location-share"
                      onClick={pickLocationManually}
                    >
                      Chọn trên bản đồ
                    </button>
                  </div>
                )}
              </div>
            )}
            <footer>
              <button
                type="button"
                disabled={busy && !!location}
                onClick={closeLocation}
              >
                Hủy
              </button>
              <button
                type="button"
                className="location-share"
                disabled={disabled || busy || !location}
                onClick={async () => {
                  try {
                    if (!location) return;
                    await send({ type: 'location', location });
                    if (alive.current) closeLocation();
                  } catch (error) {
                    if (alive.current) onError(api.errorMessage(error));
                  }
                }}
              >
                {busy && location ? 'Đang gửi…' : 'Chia sẻ'}
              </button>
            </footer>
          </>
        )}
      </dialog>
    </div>
  );
}

function VoicePlayer({
  url,
  initialDuration,
  onLoad,
}: {
  url: string;
  initialDuration?: number;
  onLoad: () => Promise<string | undefined>;
}) {
  const storedDuration = validVoiceDuration(initialDuration)
    ? initialDuration
    : 0;
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(storedDuration);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const durationRequest = useRef<AbortController | null>(null);
  const decodedSrc = useRef('');
  const decodedDuration = useRef(0);
  const decodeFinished = useRef(false);
  const pendingSeek = useRef<number | null>(null);
  const storedDurationRef = useRef(storedDuration);
  storedDurationRef.current = storedDuration;
  useEffect(() => () => durationRequest.current?.abort(), []);
  useEffect(() => {
    setDuration(
      resolveVoiceDuration({
        decodedDuration: decodedDuration.current,
        storedDuration,
        elementDuration: audio.current?.duration,
        decodeFinished: decodeFinished.current,
      }),
    );
  }, [storedDuration]);

  function refreshDuration(element: HTMLAudioElement) {
    setDuration(
      resolveVoiceDuration({
        decodedDuration: decodedDuration.current,
        storedDuration: storedDurationRef.current,
        elementDuration: element.duration,
        decodeFinished: decodeFinished.current,
      }),
    );
  }

  function ensureDecoded(element: HTMLAudioElement, source: string) {
    if (!source || decodedSrc.current === source) return;
    durationRequest.current?.abort();
    const controller = new AbortController();
    durationRequest.current = controller;
    decodedSrc.current = source;
    decodedDuration.current = 0;
    decodeFinished.current = false;
    void decodeVoiceDuration(source, controller.signal)
      .then((value) => {
        if (controller.signal.aborted || audio.current !== element) return;
        decodedDuration.current = value;
        decodeFinished.current = true;
        refreshDuration(element);
      })
      .catch(() => {
        // Playback still works when decoding is unsupported. Fall back to any
        // stored duration or media element metadata once decoding settles.
        if (controller.signal.aborted || audio.current !== element) return;
        decodeFinished.current = true;
        refreshDuration(element);
      });
  }

  function syncDuration() {
    const element = audio.current;
    if (!element) return;
    const source = element.getAttribute('src') || element.src;
    if (source && decodedSrc.current !== source) {
      ensureDecoded(element, source);
    }
    refreshDuration(element);
  }

  function assignVoiceSource(element: HTMLAudioElement, source: string) {
    if (element.getAttribute('src') !== source) {
      durationRequest.current?.abort();
      durationRequest.current = null;
      decodedSrc.current = '';
      decodedDuration.current = 0;
      decodeFinished.current = false;
      setDuration(storedDurationRef.current);
      element.src = source;
      if (pendingSeek.current !== null) {
        element.currentTime = pendingSeek.current;
        setCurrent(pendingSeek.current);
        pendingSeek.current = null;
      } else {
        setCurrent(0);
      }
    } else if (pendingSeek.current !== null) {
      element.currentTime = pendingSeek.current;
      pendingSeek.current = null;
    }
    ensureDecoded(element, source);
    if (element.ended) element.currentTime = 0;
  }

  useEffect(() => {
    const element = audio.current;
    if (!url || !element) return;
    if (!element.getAttribute('src')) {
      element.src = url;
      ensureDecoded(element, url);
    }
  }, [url]);

  async function toggle() {
    const element = audio.current;
    if (!element || loading) return;
    if (playing) {
      element.pause();
      return;
    }
    setError('');
    // Fast path: voice blob URL is already preloaded, so invoke play()
    // synchronously inside the tap gesture without an intervening await.
    if (url) {
      assignVoiceSource(element, url);
      setLoading(true);
      try {
        await element.play();
      } catch (cause) {
        if (audio.current)
          setError(
            cause instanceof DOMException && cause.name === 'NotAllowedError'
              ? 'Trình duyệt chưa cho phát âm thanh. Bấm phát lại.'
              : 'Không phát được bản ghi âm. Hãy thử lại.',
          );
      } finally {
        if (audio.current) setLoading(false);
      }
      return;
    }
    setLoading(true);
    // Prime the media element synchronously within the user gesture before
    // fetching the audio blob so iOS Safari unlocks playback on this tap.
    try {
      element.load();
    } catch {
      /* Ignore browsers that reject load() before src is assigned. */
    }
    try {
      const source = await onLoad();
      if (!source || !audio.current) return;
      // Keep source assignment imperative: a React src update after loading
      // would restart the element and interrupt the pending play() promise.
      assignVoiceSource(audio.current, source);
      await audio.current.play();
    } catch (cause) {
      if (audio.current)
        setError(
          cause instanceof DOMException && cause.name === 'NotAllowedError'
            ? 'Trình duyệt chưa cho phát âm thanh. Bấm phát lại.'
            : 'Không phát được bản ghi âm. Hãy thử lại.',
        );
    } finally {
      if (audio.current) setLoading(false);
    }
  }
  const time = (value: number) =>
    `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, '0')}`;
  const timeline = voiceTimeline(current, duration);
  return (
    <div className="voice-player">
      <audio
        ref={audio}
        preload="metadata"
        onLoadedMetadata={syncDuration}
        onDurationChange={syncDuration}
        onTimeUpdate={() => setCurrent(audio.current?.currentTime ?? 0)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          const element = audio.current;
          if (element) {
            setCurrent(element.currentTime);
            if (
              decodeFinished.current &&
              !validVoiceDuration(decodedDuration.current) &&
              !validVoiceDuration(storedDurationRef.current) &&
              !validVoiceDuration(duration) &&
              element.currentTime > 0
            )
              setDuration(element.currentTime);
          }
        }}
        onError={() => setError('Không phát được bản ghi âm.')}
      />
      <button
        type="button"
        className="voice-play"
        disabled={loading}
        aria-busy={loading}
        aria-label={
          loading
            ? 'Đang tải bản ghi âm'
            : playing
              ? 'Tạm dừng bản ghi âm'
              : 'Phát bản ghi âm'
        }
        onClick={() => void toggle()}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
        >
          {loading ? (
            <circle
              className="voice-loading"
              cx="12"
              cy="12"
              r="8"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeDasharray="35 15"
            />
          ) : playing ? (
            <path d="M6 4h4v16H6zM14 4h4v16h-4z" />
          ) : (
            <path d="m7 4 14 8-14 8z" />
          )}
        </svg>
      </button>
      <input
        type="range"
        aria-label="Vị trí phát bản ghi âm"
        min={0}
        max={timeline.max}
        step={0.1}
        value={timeline.value}
        disabled={!timeline.known}
        aria-valuetext={`${time(timeline.elapsed)} / ${timeline.known ? time(duration) : 'Đang xác định thời lượng'}`}
        onChange={(event) => {
          const nextTime = Number(event.target.value);
          if (audio.current && audio.current.getAttribute('src')) {
            pendingSeek.current = null;
            audio.current.currentTime = nextTime;
            setCurrent(audio.current.currentTime);
          } else {
            pendingSeek.current = nextTime;
            setCurrent(nextTime);
          }
        }}
      />
      <span className="voice-time">
        {time(timeline.elapsed)} / {timeline.known ? time(duration) : '--:--'}
      </span>
      {error && (
        <small className="voice-error" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}

function ImageLightbox({
  url,
  fileName,
  conversationId,
  messageId,
  portalTarget,
  onClose,
}: {
  url: string;
  fileName: string;
  conversationId: string;
  messageId: string;
  portalTarget: Element;
  onClose: () => void;
}) {
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const preferShare =
    isCoarseTouchDevice() &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function';

  useEffect(() => {
    closeBtnRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    const onDialogCancel = (event: Event) => {
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    if (
      typeof HTMLDialogElement !== 'undefined' &&
      portalTarget instanceof HTMLDialogElement
    ) {
      portalTarget.addEventListener('cancel', onDialogCancel);
    }
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (
        typeof HTMLDialogElement !== 'undefined' &&
        portalTarget instanceof HTMLDialogElement
      ) {
        portalTarget.removeEventListener('cancel', onDialogCancel);
      }
    };
  }, [onClose, portalTarget]);

  async function handleSave() {
    if (saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const blob = await api
        .chatFile(conversationId, messageId)
        .catch(() => undefined);
      await saveChatAttachment({
        blob,
        url,
        fileName,
        preferShare,
      });
    } catch (cause) {
      setSaveError(api.errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div
      className="chat-image-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={`Xem ảnh ${fileName}`}
      onClick={onClose}
    >
      <div
        className="chat-image-lightbox-bar"
        onClick={(event) => event.stopPropagation()}
      >
        <span className="chat-image-lightbox-caption" title={fileName}>
          {fileName}
        </span>
        <div className="chat-image-lightbox-actions">
          <button
            type="button"
            className="chat-image-lightbox-action"
            disabled={saving}
            onClick={() => void handleSave()}
          >
            {preferShare ? (
              <Share2 size={16} aria-hidden="true" />
            ) : (
              <Download size={16} aria-hidden="true" />
            )}
            <span>
              {saving
                ? 'Đang xử lý…'
                : preferShare
                  ? 'Chia sẻ / Lưu'
                  : 'Tải xuống'}
            </span>
          </button>
          <button
            ref={closeBtnRef}
            type="button"
            className="chat-image-lightbox-close"
            aria-label="Đóng xem ảnh"
            title="Đóng (Esc)"
            onClick={onClose}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="chat-image-lightbox-stage">
        <img
          src={url}
          alt={fileName}
          onClick={(event) => event.stopPropagation()}
        />
      </div>
      {saveError && (
        <p
          className="chat-image-lightbox-error"
          role="alert"
          onClick={(event) => event.stopPropagation()}
        >
          {saveError}
        </p>
      )}
    </div>,
    portalTarget,
  );
}

export function MessageMedia({
  message,
  transcribing = false,
  transcribed = false,
  onTranscribe,
}: {
  message: Message;
  transcribing?: boolean;
  transcribed?: boolean;
  onTranscribe?: () => void;
}) {
  if (message.type === 'call') {
    const seconds = Math.max(0, message.content?.durationSeconds ?? 0);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remainingSeconds = seconds % 60;
    const duration = [
      hours ? `${hours} giờ` : '',
      minutes ? `${minutes} phút` : '',
      remainingSeconds || (!hours && !minutes)
        ? `${remainingSeconds} giây`
        : '',
    ]
      .filter(Boolean)
      .join(' ');
    const type = message.content?.callType === 'video' ? 'video' : 'thoại';
    const status = message.content?.callStatus;
    const occurredAt = new Intl.DateTimeFormat('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(message.createdAt));
    const label =
      status === 'missed'
        ? `Cuộc gọi ${type} bị nhỡ`
        : status === 'rejected'
          ? `Cuộc gọi ${type} bị từ chối`
          : status === 'cancelled'
            ? `Cuộc gọi ${type} đã hủy`
            : `Cuộc gọi ${type}`;
    return (
      <div className="call-message-wrap">
        <span className={`call-message${status === 'missed' ? ' missed' : ''}`}>
          <UiIcon
            name={message.content?.callType === 'video' ? 'video' : 'phone'}
          />
          <span>
            <strong>{label}</strong>
            {status === 'ended' && <small>{duration}</small>}
            {status === 'missed' && (
              <time className="call-message-time" dateTime={message.createdAt}>
                {occurredAt}
              </time>
            )}
          </span>
        </span>
      </div>
    );
  }
  const [url, setUrl] = useState(() =>
    message.type === 'image' || message.type === 'voice'
      ? api.peekChatFileUrl(message.conversationId, message.id)
      : '',
  );
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const holder = useRef<HTMLDivElement>(null);
  const ephemeralUrl = useRef('');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (ephemeralUrl.current) URL.revokeObjectURL(ephemeralUrl.current);
    };
  }, []);
  async function load(download = false, automatic = false) {
    setLoading(true);
    setError('');
    try {
      let resolvedUrl: string;
      let isEphemeral = false;
      let downloadedBlob: Blob | undefined;
      if (download) {
        downloadedBlob = await api.chatFile(message.conversationId, message.id);
        const cachedUrl = api.peekChatFileUrl(
          message.conversationId,
          message.id,
        );
        if (cachedUrl) {
          resolvedUrl = cachedUrl;
        } else {
          resolvedUrl = URL.createObjectURL(downloadedBlob);
          isEphemeral = true;
        }
      } else {
        const result = await api.chatFileUrl(
          message.conversationId,
          message.id,
          automatic,
        );
        resolvedUrl = result.url;
        isEphemeral = result.ephemeral;
      }
      if (!alive.current) {
        if (isEphemeral) URL.revokeObjectURL(resolvedUrl);
        return;
      }
      if (ephemeralUrl.current && ephemeralUrl.current !== resolvedUrl) {
        URL.revokeObjectURL(ephemeralUrl.current);
        ephemeralUrl.current = '';
      }
      if (isEphemeral) ephemeralUrl.current = resolvedUrl;
      setUrl(resolvedUrl);
      if (download) {
        await saveChatAttachment({
          blob: downloadedBlob,
          url: resolvedUrl,
          fileName: message.content?.fileName ?? 'file',
        });
      }
      return resolvedUrl;
    } catch (error) {
      if (alive.current && !(automatic && message.type === 'voice')) {
        setError(api.errorMessage(error));
      }
    } finally {
      if (alive.current) setLoading(false);
    }
  }
  useEffect(() => {
    if (
      (message.type !== 'image' && message.type !== 'voice') ||
      !holder.current
    ) {
      return;
    }
    const cached = api.peekChatFileUrl(message.conversationId, message.id);
    if (cached) {
      setUrl(cached);
      return;
    }
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        void load(false, true);
      }
    });
    observer.observe(holder.current);
    return () => observer.disconnect();
    // A message's file is immutable; preload images and voice notes when visible.
  }, [message.id]);
  if (message.type === 'location') {
    const lat = message.content?.latitude;
    const lon = message.content?.longitude;
    if (lat === undefined || lon === undefined)
      return <span>Vị trí không khả dụng</span>;
    return (
      <a
        className="location-message"
        target="_blank"
        rel="noopener noreferrer"
        href={`https://www.google.com/maps/search/?api=1&query=${lat},${lon}`}
      >
        📍 Vị trí được chia sẻ
        <br />
        <small>
          {lat.toFixed(5)}, {lon.toFixed(5)} · Mở bản đồ
        </small>
      </a>
    );
  }
  const imageFileName = message.content?.fileName ?? 'Ảnh được gửi';
  const lightboxPortalTarget =
    typeof document !== 'undefined'
      ? (holder.current?.closest('dialog[open]') ?? document.body)
      : null;
  return (
    <div
      ref={holder}
      className={`message-media${message.type === 'voice' ? ' voice-message' : ''}`}
    >
      {message.type === 'image' && url ? (
        <>
          <button
            type="button"
            className="message-media-image-trigger"
            aria-label={`Xem toàn màn hình ${imageFileName}`}
            onClick={() => setLightboxOpen(true)}
          >
            <img src={url} alt={imageFileName} />
          </button>
          {lightboxOpen && lightboxPortalTarget && (
            <ImageLightbox
              url={url}
              fileName={imageFileName}
              conversationId={message.conversationId}
              messageId={message.id}
              portalTarget={lightboxPortalTarget}
              onClose={() => setLightboxOpen(false)}
            />
          )}
        </>
      ) : message.type === 'voice' ? (
        <>
          <VoicePlayer
            url={url}
            initialDuration={message.content?.durationSeconds}
            onLoad={() => load()}
          />
          {onTranscribe && !transcribed && (
            <button
              type="button"
              className="voice-transcribe-trigger"
              disabled={transcribing}
              onClick={onTranscribe}
            >
              <Sparkles size={12} aria-hidden="true" />
              <span>{transcribing ? 'Đang chép…' : 'Chép lời'}</span>
            </button>
          )}
        </>
      ) : (
        <button
          type="button"
          className={
            message.type === 'image'
              ? 'message-media-image-placeholder'
              : undefined
          }
          disabled={loading}
          onClick={() => void load(message.type === 'file')}
        >
          {loading
            ? 'Đang tải…'
            : message.type === 'image'
              ? 'Xem ảnh'
              : `↓ ${message.content?.fileName ?? 'Tải tệp'}`}
        </button>
      )}
      {message.type !== 'voice' && message.content?.size && (
        <small>{(message.content.size / 1024).toFixed(1)} KB</small>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
