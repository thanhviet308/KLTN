import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  requireNativeComponent,
  StyleSheet,
  Text,
  UIManager,
  View,
  type ViewProps,
  useWindowDimensions,
} from 'react-native';
import { RTCView } from '@livekit/react-native-webrtc';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { UiGlyph } from '../../components/Icons';
import { AudioRoute } from './audio-route';
import { isOpen, type Call } from './call-model';
import type {
  CallConnectionState,
  RemotePeerView,
  WebRtcRoom,
} from './webrtc-room';

const previewName = 'PingPongLocalPreview';
const LocalPreview = requireNativeComponent<
  ViewProps & { streamURL: string; mirror: boolean }
>(previewName);

const statusLabels: Record<Call['status'], string> = {
  ringing: 'Đang đổ chuông…',
  active: 'Đang gọi',
  ended: 'Cuộc gọi đã kết thúc',
  rejected: 'Cuộc gọi đã bị từ chối',
  missed: 'Không có người trả lời',
  cancelled: 'Cuộc gọi đã hủy',
};

type Corner = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
const CORNERS: Corner[] = [
  'top-right',
  'bottom-right',
  'bottom-left',
  'top-left',
];

interface DockLayout {
  compact: boolean;
  dockMaxWidth: number;
  dockPaddingH: number;
  dockPaddingV: number;
  dockGap: number;
  buttonSize: number;
  itemMinWidth: number;
  itemMaxWidth: number;
  iconFontSize: number;
  labelFontSize: number;
}

function getDockLayout(windowWidth: number): DockLayout {
  const dockMaxWidth = Math.max(280, windowWidth - 24);
  const compact = windowWidth < 420;
  const ultraCompact = windowWidth < 360;
  const dockPaddingH = ultraCompact ? 10 : compact ? 12 : 18;
  const dockPaddingV = compact ? 11 : 14;
  const dockGap = ultraCompact ? 6 : compact ? 8 : 14;
  const buttonSize = ultraCompact
    ? 44
    : windowWidth < 380
      ? 46
      : compact
        ? 48
        : 54;
  const availableForFive = Math.floor(
    (dockMaxWidth - dockPaddingH * 2 - 2 - dockGap * 4) / 5,
  );
  const itemMaxWidth = Math.max(
    46,
    Math.min(compact ? 58 : 62, availableForFive),
  );
  const itemMinWidth = Math.min(compact ? 50 : 58, itemMaxWidth);
  return {
    compact,
    dockMaxWidth,
    dockPaddingH,
    dockPaddingV,
    dockGap,
    buttonSize,
    itemMinWidth,
    itemMaxWidth,
    iconFontSize: compact ? 19 : 22,
    labelFontSize: ultraCompact ? 9.5 : compact ? 10 : 11,
  };
}

type CallIconName =
  | 'mic'
  | 'micOff'
  | 'video'
  | 'videoOff'
  | 'switchCamera'
  | 'speaker'
  | 'speakerOff'
  | 'phone'
  | 'phoneOff'
  | 'fit'
  | 'back'
  | 'close';

function CallIcon({
  name,
  color,
  size = 22,
}: {
  name: CallIconName;
  color: string;
  size?: number;
}) {
  if (
    name === 'mic' ||
    name === 'video' ||
    name === 'phone' ||
    name === 'back' ||
    name === 'close'
  ) {
    return <UiGlyph name={name} color={color} size={size} />;
  }
  if (name === 'phoneOff') {
    return (
      <View style={{ transform: [{ rotate: '135deg' }] }}>
        <UiGlyph name="phone" color={color} size={size} />
      </View>
    );
  }
  if (name === 'micOff' || name === 'videoOff') {
    return (
      <View
        style={{
          width: size,
          height: size,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <UiGlyph
          name={name === 'micOff' ? 'mic' : 'video'}
          color={color}
          size={size}
        />
        <View
          style={{
            position: 'absolute',
            width: size + 4,
            height: 2.2,
            borderRadius: 2,
            backgroundColor: color,
            transform: [{ rotate: '-45deg' }],
          }}
        />
      </View>
    );
  }
  if (name === 'switchCamera') {
    const ring = Math.max(16, size - 2);
    return (
      <View
        style={{
          width: size,
          height: size,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            width: ring,
            height: ring,
            borderRadius: ring / 2,
            borderWidth: 2,
            borderColor: color,
            borderTopColor: 'transparent',
            borderBottomColor: 'transparent',
            transform: [{ rotate: '35deg' }],
          }}
        />
        <View
          style={{
            position: 'absolute',
            top: 2,
            right: 2,
            width: 0,
            height: 0,
            borderLeftWidth: 4,
            borderRightWidth: 4,
            borderBottomWidth: 5,
            borderLeftColor: 'transparent',
            borderRightColor: 'transparent',
            borderBottomColor: color,
            transform: [{ rotate: '125deg' }],
          }}
        />
        <View
          style={{
            position: 'absolute',
            bottom: 2,
            left: 2,
            width: 0,
            height: 0,
            borderLeftWidth: 4,
            borderRightWidth: 4,
            borderBottomWidth: 5,
            borderLeftColor: 'transparent',
            borderRightColor: 'transparent',
            borderBottomColor: color,
            transform: [{ rotate: '-55deg' }],
          }}
        />
      </View>
    );
  }
  if (name === 'fit') {
    const box = Math.max(14, size - 4);
    return (
      <View
        style={{
          width: box,
          height: box,
          borderWidth: 1.8,
          borderColor: color,
          borderRadius: 4,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            width: box - 7,
            height: box - 7,
            borderRadius: 1.5,
            backgroundColor: color,
            opacity: 0.75,
          }}
        />
      </View>
    );
  }
  // speaker / speakerOff
  return (
    <View
      style={{
        width: size,
        height: size,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
      }}
    >
      <View
        style={{
          width: 4,
          height: 8,
          borderRadius: 1.5,
          backgroundColor: color,
        }}
      />
      <View
        style={{
          width: 0,
          height: 0,
          marginLeft: -2,
          borderTopWidth: 7,
          borderBottomWidth: 7,
          borderRightWidth: 7,
          borderTopColor: 'transparent',
          borderBottomColor: 'transparent',
          borderRightColor: color,
        }}
      />
      {name === 'speaker' ? (
        <>
          <View
            style={{
              width: 4,
              height: 10,
              borderTopRightRadius: 6,
              borderBottomRightRadius: 6,
              borderWidth: 1.8,
              borderLeftWidth: 0,
              borderColor: color,
            }}
          />
          <View
            style={{
              width: 4,
              height: 15,
              marginLeft: -1,
              borderTopRightRadius: 8,
              borderBottomRightRadius: 8,
              borderWidth: 1.8,
              borderLeftWidth: 0,
              borderColor: color,
            }}
          />
        </>
      ) : (
        <View
          style={{
            width: 3,
            height: 8,
            borderTopRightRadius: 4,
            borderBottomRightRadius: 4,
            borderWidth: 1.8,
            borderLeftWidth: 0,
            borderColor: color,
            opacity: 0.7,
          }}
        />
      )}
    </View>
  );
}

function DockButton({
  icon,
  label,
  onPress,
  disabled,
  danger,
  accept,
  selected,
  layout,
  constrainWidth,
}: {
  icon: CallIconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
  accept?: boolean;
  selected?: boolean;
  layout: DockLayout;
  constrainWidth?: boolean;
}) {
  const iconColor = selected && !danger && !accept ? '#111827' : '#ffffff';
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.dockItem,
        {
          minWidth: layout.itemMinWidth,
          ...(constrainWidth ? { maxWidth: layout.itemMaxWidth } : {}),
        },
        (pressed || disabled) && s.dim,
      ]}
    >
      <View
        style={[
          s.circleBtn,
          {
            width: layout.buttonSize,
            height: layout.buttonSize,
            borderRadius: layout.buttonSize / 2,
          },
          selected && s.circleBtnSelected,
          accept && s.circleBtnAccept,
          danger && s.circleBtnDanger,
        ]}
      >
        <CallIcon name={icon} color={iconColor} size={layout.iconFontSize} />
      </View>
      <Text
        adjustsFontSizeToFit
        minimumFontScale={0.78}
        numberOfLines={1}
        style={[s.dockLabel, { fontSize: layout.labelFontSize }]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function MediaControls({
  room,
  video,
  onError,
  layout,
}: {
  room: WebRtcRoom;
  video: boolean;
  onError: (message: string) => void;
  layout: DockLayout;
}) {
  const [mic, setMic] = useState(room.isMicrophoneEnabled);
  const [camera, setCamera] = useState(room.isCameraEnabled);
  const [speaker, setSpeaker] = useState(video);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    const sync = () => {
      setMic(room.isMicrophoneEnabled);
      setCamera(room.isCameraEnabled);
    };
    sync();
    return room.subscribe(sync);
  }, [room]);

  async function change(work: () => Promise<void>) {
    if (working) return;
    setWorking(true);
    onError('');
    try {
      await work();
    } catch {
      onError('Không thể thay đổi thiết bị. Hãy kiểm tra quyền micro/camera.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <>
      <DockButton
        icon={mic ? 'mic' : 'micOff'}
        label={mic ? 'Tắt mic' : 'Bật mic'}
        selected={!mic}
        disabled={working}
        layout={layout}
        constrainWidth={video}
        onPress={() => {
          void change(async () => {
            await room.setMicrophoneEnabled(!mic);
            setMic(!mic);
          });
        }}
      />
      {video && (
        <DockButton
          icon={camera ? 'video' : 'videoOff'}
          label={camera ? 'Tắt cam' : 'Bật cam'}
          selected={!camera}
          disabled={working}
          layout={layout}
          constrainWidth
          onPress={() => {
            void change(async () => {
              await room.setCameraEnabled(!camera);
              setCamera(!camera);
            });
          }}
        />
      )}
      {video && camera && (
        <DockButton
          icon="switchCamera"
          label="Đổi cam"
          disabled={working}
          layout={layout}
          constrainWidth
          onPress={() => {
            void change(async () => {
              await room.switchCamera();
            });
          }}
        />
      )}
      <DockButton
        icon={speaker ? 'speaker' : 'speakerOff'}
        label={speaker ? 'Loa ngoài' : 'Loa trong'}
        selected={speaker}
        disabled={working}
        layout={layout}
        constrainWidth={video}
        onPress={() => {
          void change(async () => {
            await AudioRoute.selectOutput(speaker ? 'earpiece' : 'speaker');
            setSpeaker(!speaker);
          });
        }}
      />
    </>
  );
}

function RemoteVideo({
  peer,
  objectFit = 'cover',
}: {
  peer: RemotePeerView;
  objectFit?: 'cover' | 'contain';
}) {
  return (
    <RTCView
      key={peer.videoTrackId ?? peer.streamUrl}
      mirror={false}
      objectFit={objectFit}
      streamURL={peer.streamUrl}
      zOrder={0}
      style={s.remoteFullVideo}
    />
  );
}

function VideoStage({
  room,
  title,
  topOffset,
  bottomOffset,
  videoFit,
  onToggleChrome,
}: {
  room: WebRtcRoom;
  title: string;
  topOffset: number;
  bottomOffset: number;
  videoFit: 'cover' | 'contain';
  onToggleChrome: () => void;
}) {
  const [, setVersion] = useState(0);
  useEffect(() => room.subscribe(() => setVersion(v => v + 1)), [room]);

  const localStreamUrl = room.localStreamUrl;
  const useTexturePreview =
    Platform.OS === 'android' && UIManager.hasViewManagerConfig(previewName);
  const remotePeers = room
    .getRemotePeers()
    .filter(peer => peer.hasVideo && peer.streamUrl);
  const [cornerIdx, setCornerIdx] = useState(0);
  const corner = CORNERS[cornerIdx % CORNERS.length];

  const pipPosition = {
    top: corner.startsWith('top') ? topOffset : undefined,
    bottom: corner.startsWith('bottom') ? bottomOffset : undefined,
    right: corner.endsWith('right') ? 16 : undefined,
    left: corner.endsWith('left') ? 16 : undefined,
  };

  return (
    <Pressable style={s.stage} onPress={onToggleChrome}>
      {remotePeers.length === 0 ? (
        <View style={s.waitingStage}>
          <View style={s.avatarLarge}>
            <Text style={s.avatarLargeText}>
              {title.trim().slice(0, 1).toUpperCase() || 'P'}
            </Text>
          </View>
          <Text style={s.waitingHint}>Đang chờ hình ảnh từ đối phương…</Text>
        </View>
      ) : remotePeers.length === 1 ? (
        <RemoteVideo
          key={remotePeers[0].userId}
          peer={remotePeers[0]}
          objectFit={videoFit}
        />
      ) : (
        <View
          style={[
            s.groupGrid,
            { paddingTop: topOffset, paddingBottom: bottomOffset },
          ]}
        >
          {remotePeers.map(peer => (
            <View key={peer.userId} style={s.groupTile}>
              <RemoteVideo peer={peer} objectFit="cover" />
              <View style={s.tileBadge}>
                <Text numberOfLines={1} style={s.tileBadgeText}>
                  {peer.displayName || 'Thành viên'}
                </Text>
              </View>
            </View>
          ))}
        </View>
      )}

      {localStreamUrl && (
        <Pressable
          accessibilityHint="Chạm để đổi góc hiển thị camera của bạn"
          accessibilityLabel="Camera của bạn, chạm để đổi góc"
          onPress={() => setCornerIdx(prev => (prev + 1) % CORNERS.length)}
          style={[s.pipTile, pipPosition]}
        >
          {useTexturePreview ? (
            <LocalPreview
              mirror={room.isFrontCamera}
              streamURL={localStreamUrl}
              style={s.pipVideo}
            />
          ) : (
            <RTCView
              mirror={room.isFrontCamera}
              objectFit="cover"
              streamURL={localStreamUrl}
              zOrder={1}
              style={s.pipVideo}
            />
          )}
          <View style={s.pipBadge}>
            <Text style={s.pipBadgeText}>Bạn</Text>
          </View>
        </Pressable>
      )}
    </Pressable>
  );
}

export function CallScreen({
  call,
  room,
  title,
  incoming,
  busy,
  ending,
  canHangupWhileBusy,
  connection,
  error,
  onJoin,
  onHangup,
  onDismiss,
}: {
  call?: Call;
  room?: WebRtcRoom;
  title: string;
  incoming: boolean;
  busy: boolean;
  ending?: boolean;
  canHangupWhileBusy?: boolean;
  connection: CallConnectionState;
  error: string;
  onJoin: () => void;
  onHangup: () => void;
  onDismiss: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const dockLayout = getDockLayout(windowWidth);
  const [now, setNow] = useState(Date.now());
  const [deviceError, setDeviceError] = useState('');
  const [videoFit, setVideoFit] = useState<'cover' | 'contain'>('cover');
  const [chromeHidden, setChromeHidden] = useState(false);
  const visible = !!call || !!error || busy;

  useEffect(() => {
    setDeviceError('');
    setChromeHidden(false);
    setVideoFit('cover');
  }, [call?.id, visible]);

  useEffect(() => {
    if (!call || !isOpen(call)) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [call]);

  const open = !!call && isOpen(call);
  const isVideo = call?.type === 'video';
  const elapsed = call?.startedAt
    ? Math.max(0, Math.floor((now - Date.parse(call.startedAt)) / 1000))
    : 0;
  const duration = `${Math.floor(elapsed / 60)
    .toString()
    .padStart(2, '0')}:${(elapsed % 60).toString().padStart(2, '0')}`;

  const status = !call
    ? busy
      ? 'Đang chuẩn bị cuộc gọi…'
      : 'Không thể bắt đầu cuộc gọi'
    : !open
      ? statusLabels[call.status]
      : incoming && !room
        ? 'Cuộc gọi đến…'
        : connection === 'reconnecting'
          ? 'Mất mạng, đang kết nối lại…'
          : call.status === 'ringing'
            ? 'Đang đổ chuông…'
            : room
              ? duration
              : busy
                ? connection === 'connected'
                  ? 'Đang thiết lập âm thanh…'
                  : 'Đang kết nối…'
                : 'Chưa kết nối âm thanh/video';

  const combinedError = error || deviceError;
  const hangupDisabled = ending ?? canHangupWhileBusy === false;
  const canDismissOnBack =
    !open ||
    !!combinedError ||
    (!room && connection === 'disconnected' && !incoming);
  const dockStyle = [
    s.bottomDock,
    {
      maxWidth: dockLayout.dockMaxWidth,
      gap: dockLayout.dockGap,
      paddingHorizontal: dockLayout.dockPaddingH,
      paddingVertical: dockLayout.dockPaddingV,
    },
  ];

  return (
    <Modal
      visible={visible}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={canDismissOnBack ? onDismiss : () => {}}
    >
      <View style={s.screen}>
        {room ? (
          <>
            {isVideo ? (
              <VideoStage
                key={call.id}
                room={room}
                title={title}
                topOffset={insets.top + 74}
                bottomOffset={Math.max(insets.bottom + 124, 132)}
                videoFit={videoFit}
                onToggleChrome={() => setChromeHidden(prev => !prev)}
              />
            ) : (
              <View style={s.audioStage}>
                <View style={s.avatarPulseRing}>
                  <View style={s.avatarLarge}>
                    <Text style={s.avatarLargeText}>
                      {title.trim().slice(0, 1).toUpperCase() || 'P'}
                    </Text>
                  </View>
                </View>
                <Text numberOfLines={2} style={s.stageTitle}>
                  {title}
                </Text>
                <Text accessibilityLiveRegion="polite" style={s.stageStatus}>
                  {status}
                </Text>
              </View>
            )}

            {(!isVideo || !chromeHidden) && (
              <View style={[s.topBar, { top: insets.top + 12 }]}>
                <View style={s.topPill}>
                  <View style={s.liveDot} />
                  <Text numberOfLines={1} style={s.topTitle}>
                    {title}
                  </Text>
                  <Text style={s.topStatus}>· {status}</Text>
                </View>
                {isVideo && (
                  <Pressable
                    accessibilityLabel={
                      videoFit === 'cover'
                        ? 'Thu vừa khung hình'
                        : 'Phóng tràn màn hình'
                    }
                    accessibilityRole="button"
                    onPress={() =>
                      setVideoFit(prev =>
                        prev === 'cover' ? 'contain' : 'cover',
                      )
                    }
                    style={s.topActionBtn}
                  >
                    <CallIcon name="fit" color="#ffffff" size={18} />
                  </Pressable>
                )}
              </View>
            )}

            {!!combinedError && (
              <View
                style={[
                  s.errorBanner,
                  { bottom: Math.max(insets.bottom + 122, 130) },
                ]}
              >
                <Text accessibilityRole="alert" style={s.errorText}>
                  {combinedError}
                </Text>
              </View>
            )}

            {(!isVideo || !chromeHidden) && (
              <View
                style={[
                  s.bottomDockWrap,
                  { paddingBottom: Math.max(insets.bottom + 14, 22) },
                ]}
              >
                <View style={dockStyle}>
                  <MediaControls
                    room={room}
                    video={isVideo}
                    onError={setDeviceError}
                    layout={dockLayout}
                  />
                  <DockButton
                    icon="phoneOff"
                    label={
                      call?.status === 'active' && call.participants.length > 2
                        ? 'Rời cuộc gọi'
                        : 'Kết thúc'
                    }
                    danger
                    disabled={hangupDisabled}
                    layout={dockLayout}
                    constrainWidth={isVideo}
                    onPress={onHangup}
                  />
                </View>
              </View>
            )}
          </>
        ) : (
          <View
            style={[
              s.preCallContainer,
              {
                paddingTop: insets.top + 36,
                paddingBottom: Math.max(insets.bottom + 24, 32),
              },
            ]}
          >
            <View style={s.preCallTop}>
              <View style={s.callTypeBadge}>
                <CallIcon
                  name={isVideo ? 'video' : 'phone'}
                  color="#f3d2b8"
                  size={13}
                />
                <Text style={s.callTypeBadgeText}>
                  {isVideo ? 'CUỘC GỌI VIDEO' : 'CUỘC GỌI THOẠI'}
                </Text>
              </View>
              <View style={s.avatarPulseRing}>
                <View style={s.avatarLarge}>
                  <Text style={s.avatarLargeText}>
                    {title.trim().slice(0, 1).toUpperCase() || 'P'}
                  </Text>
                </View>
              </View>
              <Text numberOfLines={2} style={s.stageTitle}>
                {title}
              </Text>
              <Text accessibilityLiveRegion="polite" style={s.stageStatus}>
                {status}
              </Text>
              {busy && (
                <ActivityIndicator
                  color="#f3d2b8"
                  size="large"
                  style={{ marginTop: 14 }}
                />
              )}
              {!!combinedError && (
                <View style={s.inlineErrorCard}>
                  <Text accessibilityRole="alert" style={s.errorText}>
                    {combinedError}
                  </Text>
                </View>
              )}
            </View>

            <View style={dockStyle}>
              {open ? (
                <>
                  <DockButton
                    icon={isVideo ? 'video' : 'phone'}
                    label={incoming ? 'Trả lời' : 'Kết nối'}
                    accept
                    disabled={busy}
                    layout={dockLayout}
                    onPress={onJoin}
                  />
                  <DockButton
                    icon="phoneOff"
                    label={
                      incoming
                        ? 'Từ chối'
                        : call?.status === 'active' &&
                            call.participants.length > 2
                          ? 'Rời cuộc gọi'
                          : 'Kết thúc'
                    }
                    danger
                    disabled={hangupDisabled}
                    layout={dockLayout}
                    onPress={onHangup}
                  />
                  {!!error && !busy && (
                    <DockButton
                      icon="back"
                      label="Đóng"
                      layout={dockLayout}
                      onPress={onDismiss}
                    />
                  )}
                </>
              ) : (
                <DockButton
                  icon="close"
                  label="Đóng"
                  layout={dockLayout}
                  onPress={onDismiss}
                />
              )}
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#0b0d13',
  },
  stage: {
    flex: 1,
    backgroundColor: '#0b0d13',
  },
  remoteFullVideo: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  waitingStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: 16,
  },
  waitingHint: {
    color: '#c4b8ad',
    fontSize: 14,
    textAlign: 'center',
  },
  groupGrid: {
    flex: 1,
    paddingHorizontal: 12,
    gap: 10,
    justifyContent: 'center',
  },
  groupTile: {
    flex: 1,
    minHeight: 160,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#181b24',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  tileBadge: {
    position: 'absolute',
    left: 10,
    bottom: 10,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  tileBadgeText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '600',
  },
  pipTile: {
    position: 'absolute',
    width: 108,
    height: 148,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: '#1f2330',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.28)',
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.38,
    shadowRadius: 8,
  },
  pipVideo: {
    flex: 1,
  },
  pipBadge: {
    position: 'absolute',
    bottom: 6,
    alignSelf: 'center',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: 'rgba(0,0,0,0.58)',
  },
  pipBadgeText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '700',
  },
  topBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  topActionBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(18, 20, 28, 0.76)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topPill: {
    maxWidth: '92%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 22,
    backgroundColor: 'rgba(18, 20, 28, 0.76)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#22c55e',
  },
  topTitle: {
    flexShrink: 1,
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  topStatus: {
    color: '#f3d2b8',
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  audioStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    gap: 12,
  },
  preCallContainer: {
    flex: 1,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  preCallTop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    width: '100%',
  },
  callTypeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: 'rgba(183, 80, 32, 0.25)',
    borderWidth: 1,
    borderColor: 'rgba(243, 210, 184, 0.25)',
    marginBottom: 8,
  },
  callTypeBadgeText: {
    color: '#f3d2b8',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  avatarPulseRing: {
    width: 132,
    height: 132,
    borderRadius: 66,
    backgroundColor: 'rgba(183, 80, 32, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(243, 210, 184, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 8,
  },
  avatarLarge: {
    width: 106,
    height: 106,
    borderRadius: 53,
    backgroundColor: '#b75020',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLargeText: {
    color: '#ffffff',
    fontSize: 44,
    fontWeight: '800',
  },
  stageTitle: {
    color: '#ffffff',
    fontSize: 26,
    fontWeight: '800',
    textAlign: 'center',
    marginTop: 4,
  },
  stageStatus: {
    color: '#f3d2b8',
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  bottomDockWrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 0,
    alignItems: 'center',
  },
  bottomDock: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 34,
    backgroundColor: 'rgba(22, 24, 34, 0.86)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  dockItem: {
    alignItems: 'center',
    gap: 6,
    minWidth: 50,
    flexShrink: 1,
  },
  circleBtn: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleBtnSelected: {
    backgroundColor: '#ffffff',
  },
  circleBtnAccept: {
    backgroundColor: '#1f9d63',
  },
  circleBtnDanger: {
    backgroundColor: '#dc2626',
  },
  circleBtnIcon: {
    color: '#ffffff',
    fontSize: 22,
    fontWeight: '700',
  },
  circleBtnIconSelected: {
    color: '#111827',
  },
  dockLabel: {
    color: '#e5e7eb',
    fontSize: 11,
    fontWeight: '600',
  },
  dim: {
    opacity: 0.5,
  },
  errorBanner: {
    position: 'absolute',
    left: 20,
    right: 20,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: 'rgba(185, 28, 28, 0.88)',
  },
  inlineErrorCard: {
    marginTop: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: 'rgba(185, 28, 28, 0.35)',
    borderWidth: 1,
    borderColor: 'rgba(252, 165, 165, 0.4)',
  },
  errorText: {
    color: '#fee2e2',
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
});
