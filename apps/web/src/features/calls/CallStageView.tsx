import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  ArrowLeftRight,
  CornerUpRight,
  Expand,
  Eye,
  EyeOff,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneOff,
  PictureInPicture2,
  Shrink,
  SwitchCamera,
  Video,
  VideoOff,
  Volume2,
  WifiOff,
} from 'lucide-react';
import { Avatar } from '../../components/Avatar';
import type { Peer } from '../../lib/types';
import {
  formatCallDuration,
  type PipCorner,
  type StageLayout,
  type VideoFitMode,
} from './call-view-model';

export interface MediaTrackItem {
  key: string;
  track: MediaStreamTrack;
  local: boolean;
  mirrorPreview?: boolean;
  kind: 'audio' | 'video';
  participantIdentity: string;
  participantName: string;
  isSpeaking?: boolean;
  audioMuted?: boolean;
}

export interface RemoteParticipantTile {
  identity: string;
  name: string;
  hasVideo: boolean;
  audioMuted: boolean;
  isSpeaking: boolean;
}

function AttachedTrack({
  item,
  roleClass,
  pipCorner,
  videoFit,
  canSwap,
  isMinimized,
  onSwap,
  onCycleCorner,
  onCollapsePip,
  onRegisterRemoteMedia,
  onPlaybackBlocked,
  onPlaybackResumed,
}: {
  item: MediaTrackItem;
  roleClass: string;
  pipCorner: PipCorner;
  videoFit: VideoFitMode;
  canSwap: boolean;
  isMinimized: boolean;
  onSwap?: () => void;
  onCycleCorner?: () => void;
  onCollapsePip?: () => void;
  onRegisterRemoteMedia?: (
    key: string,
    element: HTMLMediaElement | null,
  ) => void;
  onPlaybackBlocked?: (key: string) => void;
  onPlaybackResumed?: (key: string) => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    const element = document.createElement(
      item.kind === 'video' ? 'video' : 'audio',
    );
    element.autoplay = true;
    element.srcObject = new MediaStream([item.track]);
    if (element instanceof HTMLVideoElement) {
      element.playsInline = true;
      element.setAttribute('playsinline', '');
      element.setAttribute('webkit-playsinline', '');
      element.muted = item.local;
    }
    const onPlaying = () => {
      if (!cancelled && !item.local) {
        onPlaybackResumed?.(item.key);
      }
    };
    if (!item.local) {
      element.addEventListener('playing', onPlaying);
      onRegisterRemoteMedia?.(item.key, element);
    }
    holder.current?.prepend(element);
    const playPromise = element.play();
    if (playPromise && typeof playPromise.then === 'function') {
      void playPromise.then(
        () => {
          if (!cancelled && !item.local) {
            onPlaybackResumed?.(item.key);
          }
        },
        (err: unknown) => {
          const isAbort = err instanceof Error && err.name === 'AbortError';
          if (!cancelled && !isAbort && !item.local) {
            onPlaybackBlocked?.(item.key);
          }
        },
      );
    }
    return () => {
      cancelled = true;
      if (!item.local) {
        element.removeEventListener('playing', onPlaying);
        onRegisterRemoteMedia?.(item.key, null);
        onPlaybackResumed?.(item.key);
      }
      element.srcObject = null;
      element.remove();
    };
  }, [
    item.key,
    item.track,
    item.kind,
    item.local,
    onRegisterRemoteMedia,
    onPlaybackBlocked,
    onPlaybackResumed,
  ]);

  const isPip = roleClass === 'is-pip';
  const isPrimary = roleClass === 'is-primary';
  const isGridTile = roleClass === 'is-grid-tile';

  const classes = [
    'call-track',
    item.kind,
    item.local ? 'local' : 'remote',
    item.local && item.mirrorPreview ? 'mirror-preview' : '',
    roleClass,
    isPip ? `corner-${pipCorner}` : '',
    isPrimary && videoFit === 'cover' ? 'fit-cover' : '',
    item.isSpeaking ? 'is-speaking' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={classes}
      ref={holder}
      onClick={
        isPip && !isMinimized
          ? (event) => {
              event.stopPropagation();
              if (canSwap && onSwap) onSwap();
              else onCycleCorner?.();
            }
          : undefined
      }
      title={
        isPip && !isMinimized
          ? canSwap
            ? 'Chạm để đổi khung hình chính/phụ'
            : 'Chạm để đổi vị trí góc hiển thị'
          : undefined
      }
    >
      {item.kind === 'video' && isPip && !isMinimized && (
        <div
          className="call-pip-toolbar"
          onClick={(event) => event.stopPropagation()}
        >
          <span className="call-pip-label">
            {item.local ? 'Bạn' : item.participantName}
          </span>
          <div className="call-pip-actions">
            {canSwap && onSwap && (
              <button
                type="button"
                className="call-pip-btn call-pip-btn-swap"
                onClick={onSwap}
                aria-label="Đổi khung hình chính và phụ"
                title="Đổi khung hình chính/phụ"
              >
                <ArrowLeftRight size={13} />
              </button>
            )}
            {onCycleCorner && (
              <button
                type="button"
                className="call-pip-btn call-pip-btn-corner"
                onClick={onCycleCorner}
                aria-label="Đổi góc khung hình phụ"
                title="Đổi góc hiển thị"
              >
                <CornerUpRight size={13} />
              </button>
            )}
            {onCollapsePip && (
              <button
                type="button"
                className="call-pip-btn call-pip-btn-collapse"
                onClick={onCollapsePip}
                aria-label="Ẩn khung hình phụ"
                title="Ẩn khung hình phụ"
              >
                <EyeOff size={13} />
              </button>
            )}
          </div>
        </div>
      )}

      {item.kind === 'video' && isGridTile && !isMinimized && (
        <div className="call-tile-meta">
          <span className="call-tile-name">
            {item.local ? 'Bạn' : item.participantName}
          </span>
          {item.audioMuted && (
            <span className="call-tile-muted" title="Đã tắt mic">
              <MicOff size={13} />
            </span>
          )}
        </div>
      )}
    </div>
  );
}
export interface CallStageViewProps {
  windowRef: RefObject<HTMLElement | null>;
  callType: 'audio' | 'video';
  callStatus: string;
  callTitle: string;
  avatarPeer: Pick<Peer, 'displayName' | 'avatarUrl'>;
  hasRoom: boolean;
  incoming: boolean;
  busy: boolean;
  ending: boolean;
  error: string;
  reconnecting: boolean;
  elapsedSeconds: number;
  microphone: boolean;
  camera: boolean;
  canSwitchCamera: boolean;
  tracks: MediaTrackItem[];
  remotePeers: RemoteParticipantTile[];
  remoteVideoCount: number;
  hasLocalVideo: boolean;
  layout: StageLayout;
  effectiveSwapped: boolean;
  showHeroOverlay: boolean;
  canAutoHideChrome: boolean;
  chromeHidden: boolean;
  pipCorner: PipCorner;
  pipCollapsed: boolean;
  videoFit: VideoFitMode;
  isMinimized: boolean;
  miniCorner: PipCorner;
  isFullscreen: boolean;
  fullscreenSupported: boolean;
  onRevealChrome: () => void;
  onToggleStageChrome: () => void;
  onToggleMicrophone: () => void;
  onToggleCamera: () => void;
  onSwitchCamera: () => void;
  onAccept: () => void;
  onReject: () => void;
  onHangup: () => void;
  onRejoin: () => void;
  onToggleSwap: () => void;
  onCyclePipCorner: () => void;
  onCollapsePip: () => void;
  onRestorePip: () => void;
  onToggleVideoFit: () => void;
  onToggleMinimize: () => void;
  onCycleMiniCorner: () => void;
  onToggleFullscreen: () => void;
}

export function CallStageView({
  windowRef,
  callType,
  callStatus,
  callTitle,
  avatarPeer,
  hasRoom,
  incoming,
  busy,
  ending,
  error,
  reconnecting,
  elapsedSeconds,
  microphone,
  camera,
  canSwitchCamera,
  tracks,
  remotePeers,
  remoteVideoCount,
  hasLocalVideo,
  layout,
  effectiveSwapped,
  showHeroOverlay,
  canAutoHideChrome,
  chromeHidden,
  pipCorner,
  pipCollapsed,
  videoFit,
  isMinimized,
  miniCorner,
  isFullscreen,
  fullscreenSupported,
  onRevealChrome,
  onToggleStageChrome,
  onToggleMicrophone,
  onToggleCamera,
  onSwitchCamera,
  onAccept,
  onReject,
  onHangup,
  onRejoin,
  onToggleSwap,
  onCyclePipCorner,
  onCollapsePip,
  onRestorePip,
  onToggleVideoFit,
  onToggleMinimize,
  onCycleMiniCorner,
  onToggleFullscreen,
}: CallStageViewProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const remoteMediaElementsRef = useRef<Map<string, HTMLMediaElement>>(
    new Map(),
  );
  const [blockedTrackKeys, setBlockedTrackKeys] = useState<string[]>([]);

  useEffect(() => {
    if (!hasRoom) {
      setBlockedTrackKeys([]);
    }
  }, [hasRoom]);

  const registerRemoteMedia = useCallback(
    (key: string, element: HTMLMediaElement | null) => {
      if (element) {
        remoteMediaElementsRef.current.set(key, element);
      } else {
        remoteMediaElementsRef.current.delete(key);
      }
    },
    [],
  );

  const markPlaybackBlocked = useCallback((key: string) => {
    setBlockedTrackKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
  }, []);

  const markPlaybackResumed = useCallback((key: string) => {
    setBlockedTrackKeys((prev) =>
      prev.includes(key) ? prev.filter((entry) => entry !== key) : prev,
    );
  }, []);

  const handleUnblockAudio = useCallback(() => {
    const targets = new Map<string, HTMLMediaElement>(
      remoteMediaElementsRef.current,
    );
    if (stageRef.current) {
      const domMedia = stageRef.current.querySelectorAll<HTMLMediaElement>(
        '.call-track.remote audio, .call-track.remote video',
      );
      domMedia.forEach((element, index) => {
        const alreadyRegistered = [...targets.values()].includes(element);
        if (!alreadyRegistered) {
          targets.set(`dom:${index}`, element);
        }
      });
    }

    if (targets.size === 0) {
      setBlockedTrackKeys([]);
      return;
    }

    // Call .play() synchronously inside the tap handler so iOS Safari accepts the user gesture.
    const attempts = [...targets.entries()].map(([key, element]) => {
      try {
        const maybePromise = element.play();
        return Promise.resolve(maybePromise).then(
          () => ({ key, ok: true as const }),
          (err: unknown) => {
            const isAbort = err instanceof Error && err.name === 'AbortError';
            return { key, ok: isAbort };
          },
        );
      } catch {
        return Promise.resolve({ key, ok: false as const });
      }
    });

    void Promise.all(attempts).then((results) => {
      const stillBlocked = results
        .filter((result) => !result.ok && !result.key.startsWith('dom:'))
        .map((result) => result.key);
      setBlockedTrackKeys(stillBlocked);
    });
  }, []);

  const audioBlocked = hasRoom && blockedTrackKeys.length > 0;
  const isActiveCall = callStatus === 'active' && hasRoom;
  const statusSubtitle = reconnecting
    ? 'Mất mạng, đang kết nối lại…'
    : isActiveCall
      ? `${callType === 'video' ? 'Video' : 'Thoại'} · ${formatCallDuration(elapsedSeconds)}`
      : incoming
        ? `Cuộc gọi ${callType === 'video' ? 'video' : 'thoại'} đến…`
        : callStatus === 'ringing'
          ? 'Đang đổ chuông…'
          : 'Đang kết nối…';

  const remotePeerMutedAudio =
    remotePeers.length === 1 && remotePeers[0].audioMuted;
  const remotePeerCameraOff =
    callType === 'video' &&
    callStatus === 'active' &&
    remotePeers.length === 1 &&
    !remotePeers[0].hasVideo;

  const canSwapViews =
    layout === 'one-to-one' &&
    remoteVideoCount === 1 &&
    hasLocalVideo &&
    !pipCollapsed;

  function resolveTrackRole(item: MediaTrackItem): string {
    if (item.kind === 'audio') return 'is-audio';
    if (layout === 'grid') {
      return item.local ? 'is-pip' : 'is-grid-tile';
    }
    if (layout === 'solo-preview') {
      return 'is-solo-preview';
    }
    if (layout === 'one-to-one') {
      if (item.local) {
        if (effectiveSwapped) return 'is-primary';
        return pipCollapsed ? 'is-pip-hidden' : 'is-pip';
      }
      return effectiveSwapped ? 'is-pip' : 'is-primary';
    }
    return 'is-pip-hidden';
  }

  const gridCount = Math.max(1, remotePeers.length || remoteVideoCount);

  return (
    <div
      className={`call-overlay${isMinimized ? ` is-minimized mini-${miniCorner}` : ''}`}
      role="dialog"
      aria-modal={!isMinimized}
      aria-label={callTitle}
    >
      <section
        ref={windowRef}
        onPointerMove={
          !isMinimized
            ? (event) => {
                if (event.pointerType === 'mouse') onRevealChrome();
              }
            : undefined
        }
        onFocusCapture={!isMinimized ? onRevealChrome : undefined}
        className={[
          'call-window',
          hasRoom ? 'connected' : 'ringing',
          callType === 'video' ? 'video-mode' : 'audio-mode',
          remoteVideoCount > 0 ? 'has-remote-video' : '',
          chromeHidden && !isMinimized ? 'chrome-hidden' : '',
          isMinimized ? 'is-minimized' : '',
          isFullscreen ? 'is-fullscreen' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <header
          className="call-topbar"
          onPointerDownCapture={!isMinimized ? onRevealChrome : undefined}
        >
          <div className="call-peer-pill">
            <span className="call-peer-avatar" aria-hidden="true">
              <Avatar peer={avatarPeer} />
            </span>
            <div className="call-peer-copy">
              <strong>{callTitle}</strong>
              <small>
                {reconnecting ? (
                  <WifiOff size={12} className="call-reconnecting-icon" />
                ) : isActiveCall ? (
                  <span className="call-live-dot" aria-hidden="true" />
                ) : (
                  <span className="call-ring-dot" aria-hidden="true" />
                )}
                <span className="call-status-text">{statusSubtitle}</span>
                {remotePeerMutedAudio && !isMinimized && (
                  <span
                    className="call-peer-muted-chip"
                    title="Đối phương đang tắt mic"
                  >
                    <MicOff size={11} />
                    <span>Tắt mic</span>
                  </span>
                )}
              </small>
            </div>
          </div>

          <div className="call-top-actions">
            {isMinimized ? (
              <>
                <button
                  type="button"
                  className="call-top-btn"
                  onClick={onCycleMiniCorner}
                  aria-label="Đổi góc cửa sổ thu nhỏ"
                  title="Đổi góc hiển thị"
                >
                  <CornerUpRight size={15} />
                </button>
                <button
                  type="button"
                  className="call-top-btn"
                  onClick={onToggleMinimize}
                  aria-label="Mở rộng cửa sổ cuộc gọi"
                  title="Mở rộng"
                >
                  <Maximize2 size={15} />
                </button>
              </>
            ) : (
              <>
                {callType === 'video' && remoteVideoCount > 0 && (
                  <button
                    type="button"
                    className={`call-top-btn with-label${videoFit === 'cover' ? ' is-active' : ''}`}
                    onClick={onToggleVideoFit}
                    aria-label={
                      videoFit === 'contain'
                        ? 'Lấp đầy khung hình video'
                        : 'Hiển thị vừa khung không cắt hình'
                    }
                    title={
                      videoFit === 'contain'
                        ? 'Chuyển sang lấp đầy khung hình'
                        : 'Chuyển sang vừa khung (không cắt hình)'
                    }
                  >
                    {videoFit === 'contain' ? (
                      <Expand size={15} />
                    ) : (
                      <Shrink size={15} />
                    )}
                    <span>
                      {videoFit === 'contain' ? 'Lấp đầy' : 'Vừa khung'}
                    </span>
                  </button>
                )}
                {!incoming && (
                  <button
                    type="button"
                    className="call-top-btn"
                    onClick={onToggleMinimize}
                    aria-label="Thu nhỏ cuộc gọi để vừa gọi vừa nhắn tin"
                    title="Thu nhỏ (vừa gọi vừa nhắn tin)"
                  >
                    <PictureInPicture2 size={16} />
                  </button>
                )}
                {fullscreenSupported && !incoming && (
                  <button
                    type="button"
                    className="call-top-btn"
                    onClick={onToggleFullscreen}
                    aria-label={
                      isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'
                    }
                    title={
                      isFullscreen
                        ? 'Thoát toàn màn hình (F)'
                        : 'Toàn màn hình (F)'
                    }
                  >
                    {isFullscreen ? (
                      <Minimize2 size={16} />
                    ) : (
                      <Maximize2 size={16} />
                    )}
                  </button>
                )}
              </>
            )}
          </div>
        </header>

        {error && !isMinimized && (
          <p className="message error call-inline-error">{error}</p>
        )}

        {hasRoom ? (
          <div
            ref={stageRef}
            className={[
              'call-stage',
              `layout-${layout}`,
              callType === 'audio' ? 'audio' : 'video',
              layout === 'one-to-one' ? 'one-to-one' : '',
              remoteVideoCount > 0 ? 'has-remote' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            data-grid-count={layout === 'grid' ? gridCount : undefined}
            onClick={() => {
              if (isMinimized) {
                if (audioBlocked) handleUnblockAudio();
                onToggleMinimize();
                return;
              }
              if (canAutoHideChrome) onToggleStageChrome();
            }}
          >
            <div className="call-ambient-backdrop" aria-hidden="true" />

            {tracks.map((item) => (
              <AttachedTrack
                key={item.key}
                item={item}
                roleClass={resolveTrackRole(item)}
                pipCorner={pipCorner}
                videoFit={videoFit}
                canSwap={canSwapViews}
                isMinimized={isMinimized}
                onSwap={onToggleSwap}
                onCycleCorner={onCyclePipCorner}
                onCollapsePip={onCollapsePip}
                onRegisterRemoteMedia={registerRemoteMedia}
                onPlaybackBlocked={markPlaybackBlocked}
                onPlaybackResumed={markPlaybackResumed}
              />
            ))}

            {layout === 'grid' &&
              remotePeers
                .filter((peer) => !peer.hasVideo)
                .map((peer) => (
                  <div
                    key={`placeholder:${peer.identity}`}
                    className={`call-grid-placeholder${peer.isSpeaking ? ' is-speaking' : ''}`}
                  >
                    <span className="call-grid-avatar" aria-hidden="true">
                      <Avatar peer={{ displayName: peer.name }} />
                    </span>
                    <strong className="call-grid-name">{peer.name}</strong>
                    <span className="call-grid-sub">
                      {peer.audioMuted
                        ? 'Đã tắt camera & mic'
                        : 'Đã tắt camera'}
                    </span>
                  </div>
                ))}

            {!isMinimized &&
              callType === 'video' &&
              layout === 'one-to-one' &&
              pipCollapsed &&
              hasLocalVideo && (
                <button
                  type="button"
                  className={`call-pip-restore corner-${pipCorner}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onRestorePip();
                  }}
                  title="Hiện lại khung hình của bạn"
                >
                  <Eye size={14} />
                  <span>Hiện camera bạn</span>
                </button>
              )}

            {!isMinimized &&
              callType === 'video' &&
              !camera &&
              callStatus === 'active' &&
              remoteVideoCount > 0 && (
                <div
                  className={`call-local-off-pill corner-${pipCorner}`}
                  onClick={(event) => event.stopPropagation()}
                  onDoubleClick={onCyclePipCorner}
                  title="Camera của bạn đang tắt"
                >
                  <VideoOff size={13} />
                  <span>Camera bạn đang tắt</span>
                </div>
              )}

            {audioBlocked && !isMinimized && (
              <button
                type="button"
                className="call-audio-unblock-pill"
                onClick={(event) => {
                  event.stopPropagation();
                  handleUnblockAudio();
                }}
                aria-label="Chạm để bật âm thanh cuộc gọi"
              >
                <Volume2 size={16} aria-hidden="true" />
                <span>Chạm để bật âm thanh cuộc gọi</span>
              </button>
            )}

            {showHeroOverlay && (
              <div className="call-hero-center">
                <div
                  className={`call-avatar-pulse${callStatus === 'ringing' ? ' is-ringing' : ''}`}
                >
                  <span className="call-avatar-xl" aria-hidden="true">
                    <Avatar peer={avatarPeer} />
                  </span>
                </div>
                <strong className="call-hero-name">{callTitle}</strong>
                {!isMinimized && (
                  <span className="call-hero-status">
                    {reconnecting
                      ? 'Đang kết nối lại…'
                      : callStatus === 'ringing'
                        ? 'Đang chờ người nhận trả lời…'
                        : remotePeerCameraOff
                          ? `Đối phương đang tắt camera · ${formatCallDuration(elapsedSeconds)}`
                          : formatCallDuration(elapsedSeconds)}
                  </span>
                )}
              </div>
            )}
          </div>
        ) : (
          <div
            className="call-stage call-waiting-stage"
            onClick={isMinimized ? onToggleMinimize : undefined}
          >
            <div className="call-ambient-backdrop" aria-hidden="true" />
            <div className="call-hero-center">
              {!isMinimized && (
                <span className="call-mode-badge">
                  {callType === 'video' ? (
                    <Video size={13} />
                  ) : (
                    <Phone size={13} />
                  )}
                  <span>
                    {callType === 'video' ? 'CUỘC GỌI VIDEO' : 'CUỘC GỌI THOẠI'}
                  </span>
                </span>
              )}
              <div className="call-avatar-pulse is-ringing">
                <span className="call-avatar-xl" aria-hidden="true">
                  <Avatar peer={avatarPeer} />
                </span>
              </div>
              <strong className="call-hero-name">{callTitle}</strong>
              {!isMinimized && (
                <span className="call-hero-status">
                  {incoming
                    ? `Đang gọi ${callType === 'video' ? 'video' : 'thoại'} cho bạn…`
                    : 'Đang kết nối cuộc gọi…'}
                </span>
              )}
            </div>
          </div>
        )}

        <footer
          className="call-controls"
          onPointerDownCapture={!isMinimized ? onRevealChrome : undefined}
        >
          <div
            className="call-controls-dock"
            onClick={(event) => event.stopPropagation()}
          >
            {incoming ? (
              <>
                <div className="call-dock-item">
                  <button
                    type="button"
                    className="call-control reject"
                    disabled={ending}
                    onClick={onReject}
                    aria-label="Từ chối cuộc gọi"
                    title="Từ chối"
                  >
                    <PhoneOff size={24} />
                  </button>
                  <span className="call-dock-label">Từ chối</span>
                </div>
                <div className="call-dock-item">
                  <button
                    type="button"
                    className="call-control accept"
                    disabled={busy || ending}
                    onClick={onAccept}
                    aria-label="Nhận cuộc gọi"
                    title="Nhận cuộc gọi"
                  >
                    {callType === 'video' ? (
                      <Video size={24} />
                    ) : (
                      <Phone size={24} />
                    )}
                  </button>
                  <span className="call-dock-label">Trả lời</span>
                </div>
              </>
            ) : (
              <>
                {!hasRoom && callStatus === 'active' && (
                  <button
                    type="button"
                    className="call-control accept rejoin"
                    disabled={busy || ending}
                    onClick={onRejoin}
                  >
                    Tham gia lại
                  </button>
                )}

                <div className="call-dock-item">
                  <button
                    type="button"
                    className={`call-control${microphone ? '' : ' is-muted'}`}
                    disabled={!hasRoom || busy || ending}
                    onClick={onToggleMicrophone}
                    aria-label={microphone ? 'Tắt mic' : 'Bật mic'}
                    title={microphone ? 'Tắt mic (M)' : 'Bật mic (M)'}
                  >
                    {microphone ? (
                      <Mic size={isMinimized ? 16 : 21} />
                    ) : (
                      <MicOff size={isMinimized ? 16 : 21} />
                    )}
                  </button>
                  {!isMinimized && (
                    <span className="call-dock-label">
                      {microphone ? 'Tắt mic' : 'Bật mic'}
                    </span>
                  )}
                </div>

                {callType === 'video' && (
                  <div className="call-dock-item">
                    <button
                      type="button"
                      className={`call-control${camera ? '' : ' is-muted'}`}
                      disabled={!hasRoom || busy || ending}
                      onClick={onToggleCamera}
                      aria-label={camera ? 'Tắt camera' : 'Bật camera'}
                      title={camera ? 'Tắt camera (V)' : 'Bật camera (V)'}
                    >
                      {camera ? (
                        <Video size={isMinimized ? 16 : 21} />
                      ) : (
                        <VideoOff size={isMinimized ? 16 : 21} />
                      )}
                    </button>
                    {!isMinimized && (
                      <span className="call-dock-label">
                        {camera ? 'Tắt cam' : 'Bật cam'}
                      </span>
                    )}
                  </div>
                )}

                {!isMinimized &&
                  callType === 'video' &&
                  camera &&
                  canSwitchCamera && (
                    <div className="call-dock-item">
                      <button
                        type="button"
                        className="call-control"
                        disabled={!hasRoom || busy || ending}
                        onClick={onSwitchCamera}
                        aria-label="Đổi camera"
                        title="Đổi camera trước/sau"
                      >
                        <SwitchCamera size={20} />
                      </button>
                      <span className="call-dock-label">Đổi cam</span>
                    </div>
                  )}

                {isMinimized && (
                  <div className="call-dock-item">
                    <button
                      type="button"
                      className="call-control"
                      onClick={onToggleMinimize}
                      aria-label="Mở rộng cuộc gọi"
                      title="Mở rộng cuộc gọi"
                    >
                      <Maximize2 size={16} />
                    </button>
                  </div>
                )}

                <div className="call-dock-item">
                  <button
                    type="button"
                    className="call-control reject"
                    disabled={ending}
                    onClick={onHangup}
                    aria-label="Kết thúc cuộc gọi"
                    title="Kết thúc"
                  >
                    <PhoneOff size={isMinimized ? 16 : 21} />
                  </button>
                  {!isMinimized && (
                    <span className="call-dock-label">Kết thúc</span>
                  )}
                </div>
              </>
            )}
          </div>
        </footer>
      </section>
    </div>
  );
}
