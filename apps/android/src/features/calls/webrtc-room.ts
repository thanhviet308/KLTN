import {
  MediaStream,
  RTCIceCandidate,
  RTCPeerConnection,
  RTCSessionDescription,
  mediaDevices,
  type MediaStreamTrack,
  type RTCRtpSender,
} from '@livekit/react-native-webrtc';
import { normalizeId, sameId } from './call-model';

const ICE_RESTART_COOLDOWN_MS = 3000;
const RECONNECT_RETRY_DELAY_MS = 1500;
const MAX_RECONNECT_ATTEMPTS = 2;

class SignalingJoinRejectedError extends Error {}

export type CallConnectionState =
  'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface MediaCredentials {
  callId: string;
  roomName: string;
  callType: 'audio' | 'video';
  iceServers: IceServerConfig[];
  expiresAt?: string;
}

export interface RemotePeerView {
  userId: string;
  displayName: string;
  streamUrl?: string;
  videoTrackId?: string;
  hasVideo: boolean;
  audioEnabled: boolean;
  videoEnabled: boolean;
}

export interface SignalingSocket {
  on: <Args extends unknown[]>(
    event: string,
    handler: (...args: Args) => void,
  ) => () => void;
  emit: (event: string, ...args: unknown[]) => void;
  emitWithTimeout: (
    timeoutMs: number,
    event: string,
    ...args: unknown[]
  ) => boolean;
  isConnected: () => boolean;
  connect: (forceRefresh?: boolean) => Promise<void>;
}

interface JoinAck {
  ok: boolean;
  code?: string;
  message?: string;
  data?: {
    callId: string;
    peers: {
      userId: string;
      displayName: string;
      audioEnabled: boolean;
      videoEnabled: boolean;
    }[];
  };
}

interface PeerJoinedEvent {
  callId: string;
  userId: string;
  displayName: string;
  audioEnabled: boolean;
  videoEnabled: boolean;
}

interface PeerLeftEvent {
  callId: string;
  userId: string;
}

interface MediaStateEvent {
  callId: string;
  userId: string;
  audioEnabled: boolean;
  videoEnabled: boolean;
}

interface SignalEvent {
  callId: string;
  fromUserId: string;
  type: 'offer' | 'answer' | 'ice-candidate';
  payload: Record<string, unknown>;
}

interface PeerEntry {
  userId: string;
  displayName: string;
  pc: RTCPeerConnection;
  audioSender?: RTCRtpSender;
  videoSender?: RTCRtpSender;
  remoteStream: MediaStream;
  audioEnabled: boolean;
  videoEnabled: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  polite: boolean;
  pendingNegotiation: boolean;
  pendingIceRestart: boolean;
  lastIceRestartAt: number;
  pendingCandidates: Record<string, unknown>[];
}

export class WebRtcRoom {
  private readonly peers = new Map<string, PeerEntry>();
  private readonly listeners = new Set<() => void>();
  private readonly connectionListeners = new Set<
    (state: CallConnectionState) => void
  >();
  private readonly disconnectListeners = new Set<() => void>();
  private unsubscribers: (() => void)[] = [];

  private localStreamValue?: MediaStream;
  private localAudioTrack?: MediaStreamTrack;
  private localVideoTrack?: MediaStreamTrack;
  private audioEnabled = false;
  private videoEnabled = false;
  private cameraFacingValue: 'front' | 'back' = 'front';
  private micDesired = false;
  private camDesired = false;
  private stateValue: CallConnectionState = 'disconnected';
  private joined = false;
  private disposed = false;
  private reconnectingSignaling = false;
  private reconnectTimer?: ReturnType<typeof setTimeout>;

  private readonly callId: string;
  private readonly localUserId: string;

  constructor(
    private readonly socket: SignalingSocket,
    callId: string,
    localUserId: string,
    private readonly iceServers: IceServerConfig[],
  ) {
    this.callId = normalizeId(callId);
    this.localUserId = normalizeId(localUserId);
  }

  get state(): CallConnectionState {
    return this.stateValue;
  }

  get isMicrophoneEnabled(): boolean {
    return this.audioEnabled;
  }

  get isCameraEnabled(): boolean {
    return this.videoEnabled;
  }

  get cameraFacing(): 'front' | 'back' {
    return this.cameraFacingValue;
  }

  get isFrontCamera(): boolean {
    return this.cameraFacingValue === 'front';
  }

  get localStreamUrl(): string | undefined {
    if (!this.videoEnabled || !this.localVideoTrack || !this.localStreamValue) {
      return undefined;
    }
    return this.localStreamValue.toURL();
  }

  getRemotePeers(): RemotePeerView[] {
    return [...this.peers.values()].map(entry => {
      const videoTracks = entry.remoteStream
        .getVideoTracks()
        .filter(track => track.readyState !== 'ended');
      const hasVideo = entry.videoEnabled && videoTracks.length > 0;
      return {
        userId: entry.userId,
        displayName: entry.displayName,
        streamUrl: hasVideo ? entry.remoteStream.toURL() : undefined,
        videoTrackId: hasVideo ? videoTracks[0].id : undefined,
        hasVideo,
        audioEnabled: entry.audioEnabled,
        videoEnabled: entry.videoEnabled,
      };
    });
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onConnectionStateChange(listener: (state: CallConnectionState) => void) {
    this.connectionListeners.add(listener);
    return () => {
      this.connectionListeners.delete(listener);
    };
  }

  onDisconnected(listener: () => void) {
    this.disconnectListeners.add(listener);
    return () => {
      this.disconnectListeners.delete(listener);
    };
  }

  private notify() {
    for (const listener of [...this.listeners]) listener();
  }

  private setState(next: CallConnectionState) {
    if (this.stateValue === next) return;
    this.stateValue = next;
    for (const listener of [...this.connectionListeners]) listener(next);
    this.notify();
  }

  async connect() {
    if (this.disposed) return;
    this.setState('connecting');
    await this.waitForSocketConnected();
    if (this.disposed) return;

    this.unsubscribers = [
      this.socket.on('webrtc:peer-joined', (event: PeerJoinedEvent) => {
        if (this.disposed || !sameId(event.callId, this.callId)) return;
        if (sameId(event.userId, this.localUserId)) return;
        const peerId = normalizeId(event.userId);
        const existing = this.peers.get(peerId);
        if (
          existing &&
          (existing.pc.signalingState === 'closed' ||
            existing.pc.iceConnectionState === 'closed' ||
            existing.pc.iceConnectionState === 'failed')
        ) {
          this.removePeer(peerId);
        }
        const entry = this.ensurePeer(
          peerId,
          event.displayName,
          event.audioEnabled,
          event.videoEnabled,
        );
        entry.displayName = event.displayName || entry.displayName;
        entry.audioEnabled = event.audioEnabled;
        entry.videoEnabled = event.videoEnabled;
        if (entry.pc.iceConnectionState === 'disconnected') {
          this.triggerIceRestart(entry, true);
        } else if (!entry.polite) {
          void this.negotiatePeer(entry);
        }
        this.notify();
      }),
      this.socket.on('webrtc:peer-left', (event: PeerLeftEvent) => {
        if (this.disposed || !sameId(event.callId, this.callId)) return;
        this.removePeer(event.userId);
        this.notify();
      }),
      this.socket.on('webrtc:media-state', (event: MediaStateEvent) => {
        if (this.disposed || !sameId(event.callId, this.callId)) return;
        const entry = this.peers.get(normalizeId(event.userId));
        if (!entry) return;
        entry.audioEnabled = event.audioEnabled;
        entry.videoEnabled = event.videoEnabled;
        this.notify();
      }),
      this.socket.on('webrtc:signal', (event: SignalEvent) => {
        if (this.disposed || !sameId(event.callId, this.callId)) return;
        if (sameId(event.fromUserId, this.localUserId)) return;
        void this.handleSignal(event);
      }),
      this.socket.on('disconnect', () => {
        if (this.disposed || !this.joined) return;
        this.clearReconnectTimer();
        this.setState('reconnecting');
      }),
      this.socket.on('connect', () => {
        if (this.disposed || !this.joined) return;
        void this.recoverAfterReconnect(0);
      }),
    ];

    await this.joinSignalingRoom(false);
    if (this.disposed) return;
    this.joined = true;
    this.setState('connected');
  }

  private clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
  }

  private syncConnectionState() {
    if (this.disposed) return;
    if (!this.socket.isConnected()) {
      this.setState('reconnecting');
      return;
    }
    const anyRecovering = [...this.peers.values()].some(peer => {
      const state = peer.pc.iceConnectionState;
      return state === 'disconnected' || state === 'failed';
    });
    this.setState(anyRecovering ? 'reconnecting' : 'connected');
  }

  private async recoverAfterReconnect(attempt: number) {
    if (this.disposed || !this.joined || !this.socket.isConnected()) return;
    if (this.reconnectingSignaling) return;
    this.clearReconnectTimer();
    this.reconnectingSignaling = true;
    let shouldRetry = false;
    let fatal = false;
    try {
      await this.joinSignalingRoom(true);
      if (!this.disposed) {
        this.emitMediaState();
        this.syncConnectionState();
      }
    } catch (error) {
      if (this.disposed) return;
      if (error instanceof SignalingJoinRejectedError) {
        fatal = true;
      } else if (this.socket.isConnected()) {
        if (attempt < MAX_RECONNECT_ATTEMPTS) {
          shouldRetry = true;
        } else {
          fatal = true;
        }
      }
    } finally {
      this.reconnectingSignaling = false;
    }
    if (this.disposed) return;
    if (fatal) {
      void this.disconnect();
      return;
    }
    if (shouldRetry && this.socket.isConnected()) {
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = undefined;
        void this.recoverAfterReconnect(attempt + 1);
      }, RECONNECT_RETRY_DELAY_MS);
    }
  }

  private async waitForSocketConnected(timeoutMs = 10000) {
    if (this.socket.isConnected()) return;
    void this.socket.connect();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error('Không thể kết nối máy chủ tín hiệu cuộc gọi.'));
      }, timeoutMs);
      const off = this.socket.on('connect', () => {
        clearTimeout(timer);
        off();
        resolve();
      });
    });
  }

  private async joinSignalingRoom(isReconnect: boolean) {
    const response = await new Promise<JoinAck>((resolve, reject) => {
      const sent = this.socket.emitWithTimeout(
        10000,
        'webrtc:join',
        {
          callId: this.callId,
          audioEnabled: this.audioEnabled,
          videoEnabled: this.videoEnabled,
        },
        (err: Error | null, ack: JoinAck) => {
          if (err) {
            reject(err);
            return;
          }
          resolve(ack);
        },
      );
      if (!sent) {
        reject(new Error('Chưa kết nối tới máy chủ tín hiệu.'));
      }
    });
    if (!response?.ok || !response.data) {
      throw new SignalingJoinRejectedError(
        response?.message || 'Không thể tham gia phòng cuộc gọi WebRTC.',
      );
    }
    if (this.disposed) return;

    const activePeerIds = new Set<string>();
    for (const peer of response.data.peers) {
      if (sameId(peer.userId, this.localUserId)) continue;
      const peerId = normalizeId(peer.userId);
      activePeerIds.add(peerId);
      const existing = this.peers.get(peerId);
      if (existing) {
        existing.displayName = peer.displayName || existing.displayName;
        existing.audioEnabled = peer.audioEnabled;
        existing.videoEnabled = peer.videoEnabled;
        const pcClosed =
          existing.pc.signalingState === 'closed' ||
          existing.pc.iceConnectionState === 'closed';
        if (pcClosed) {
          this.removePeer(peerId);
          const recreated = this.ensurePeer(
            peerId,
            peer.displayName,
            peer.audioEnabled,
            peer.videoEnabled,
          );
          if (!recreated.polite) {
            void this.negotiatePeer(recreated);
          }
        } else if (isReconnect) {
          const iceState = existing.pc.iceConnectionState;
          if (
            iceState === 'failed' ||
            iceState === 'disconnected' ||
            !existing.polite
          ) {
            this.triggerIceRestart(existing, true);
          }
        } else if (!existing.polite) {
          void this.negotiatePeer(existing);
        }
        continue;
      }
      const entry = this.ensurePeer(
        peerId,
        peer.displayName,
        peer.audioEnabled,
        peer.videoEnabled,
      );
      if (!entry.polite) {
        void this.negotiatePeer(entry);
      }
    }

    if (isReconnect) {
      for (const peerId of [...this.peers.keys()]) {
        if (!activePeerIds.has(peerId)) {
          this.removePeer(peerId);
        }
      }
      this.notify();
    }
  }

  private emitMediaState() {
    if (this.disposed || !this.joined || !this.socket.isConnected()) return;
    this.socket.emit('webrtc:media-state', {
      callId: this.callId,
      audioEnabled: this.audioEnabled,
      videoEnabled: this.videoEnabled,
    });
  }

  async setMicrophoneEnabled(enabled: boolean) {
    if (this.disposed) return;
    this.micDesired = enabled;
    if (!enabled) {
      if (this.localAudioTrack) {
        this.localAudioTrack.enabled = false;
      }
      this.audioEnabled = false;
      this.emitMediaState();
      this.notify();
      return;
    }
    if (this.localAudioTrack && this.localAudioTrack.readyState !== 'ended') {
      this.localAudioTrack.enabled = true;
      this.audioEnabled = true;
      this.emitMediaState();
      this.notify();
      return;
    }
    const stream = await mediaDevices.getUserMedia({
      audio: true,
      video: false,
    });
    if (this.disposed || !this.micDesired) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    const track = stream.getAudioTracks()[0];
    if (!track) {
      stream.getTracks().forEach(item => item.stop());
      throw new Error('Không thể mở micro.');
    }
    await this.attachLocalAudioTrack(track);
    if (this.disposed || !this.micDesired) {
      track.stop();
      stream.getTracks().forEach(item => item.stop());
      return;
    }
    this.audioEnabled = true;
    this.emitMediaState();
    this.notify();
  }

  private async openCameraTrack(facing: 'front' | 'back') {
    const stream = await mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: facing === 'front' ? 'user' : 'environment',
        width: 960,
        height: 540,
        frameRate: 30,
      },
    });
    const track = stream.getVideoTracks()[0];
    if (!track) {
      stream.getTracks().forEach(item => item.stop());
      throw new Error('Không thể mở camera.');
    }
    return { stream, track };
  }

  async setCameraEnabled(enabled: boolean) {
    if (this.disposed) return;
    this.camDesired = enabled;
    if (!enabled) {
      if (this.localVideoTrack) {
        this.localVideoTrack.stop();
        this.localVideoTrack = undefined;
      }
      this.rebuildLocalStream();
      for (const entry of [...this.peers.values()]) {
        if (entry.videoSender && entry.pc.signalingState !== 'closed') {
          await entry.videoSender.replaceTrack(null).catch(() => {});
        }
      }
      if (this.disposed) return;
      this.videoEnabled = false;
      this.cameraFacingValue = 'front';
      this.emitMediaState();
      this.notify();
      return;
    }

    const { stream, track } = await this.openCameraTrack('front');
    if (this.disposed || !this.camDesired) {
      track.stop();
      stream.getTracks().forEach(item => item.stop());
      return;
    }
    await this.attachLocalVideoTrack(track);
    if (this.disposed || !this.camDesired) {
      track.stop();
      stream.getTracks().forEach(item => item.stop());
      return;
    }
    this.videoEnabled = true;
    this.cameraFacingValue = 'front';
    this.emitMediaState();
    this.notify();
  }

  async switchCamera() {
    if (this.disposed || !this.videoEnabled || !this.localVideoTrack) return;
    const prevFacing = this.cameraFacingValue;
    const nextFacing = prevFacing === 'front' ? 'back' : 'front';
    // @livekit/react-native-webrtc's CameraCaptureController ignores facingMode in
    // applyConstraints/_switchCamera, so stop the active camera and acquire a fresh
    // track with the requested facingMode instead.
    const prevTrack = this.localVideoTrack;
    prevTrack.stop();
    this.localVideoTrack = undefined;
    try {
      const { stream, track } = await this.openCameraTrack(nextFacing);
      if (this.disposed || !this.camDesired) {
        track.stop();
        stream.getTracks().forEach(item => item.stop());
        return;
      }
      await this.attachLocalVideoTrack(track);
      if (this.disposed || !this.camDesired) {
        track.stop();
        stream.getTracks().forEach(item => item.stop());
        return;
      }
      this.cameraFacingValue = nextFacing;
      this.notify();
    } catch (error) {
      if (!this.disposed && this.camDesired) {
        const fallback = await this.openCameraTrack(prevFacing).catch(
          () => null,
        );
        if (fallback) {
          await this.attachLocalVideoTrack(fallback.track).catch(() => {});
          this.cameraFacingValue = prevFacing;
          this.notify();
        }
      }
      throw error;
    }
  }

  private rebuildLocalStream() {
    const tracks: MediaStreamTrack[] = [];
    if (this.localAudioTrack) tracks.push(this.localAudioTrack);
    if (this.localVideoTrack) tracks.push(this.localVideoTrack);
    this.localStreamValue = tracks.length ? new MediaStream(tracks) : undefined;
  }

  private async attachLocalAudioTrack(track: MediaStreamTrack) {
    if (this.disposed) {
      track.stop();
      return;
    }
    const prev = this.localAudioTrack;
    this.localAudioTrack = track;
    if (prev && prev !== track) prev.stop();
    this.rebuildLocalStream();
    for (const entry of [...this.peers.values()]) {
      if (this.disposed) {
        track.stop();
        return;
      }
      if (entry.pc.signalingState === 'closed') continue;
      if (entry.audioSender) {
        await entry.audioSender.replaceTrack(track).catch(() => {});
      } else if (this.localStreamValue) {
        entry.audioSender = entry.pc.addTrack(track, this.localStreamValue);
      }
    }
  }

  private async attachLocalVideoTrack(track: MediaStreamTrack) {
    if (this.disposed) {
      track.stop();
      return;
    }
    const prev = this.localVideoTrack;
    this.localVideoTrack = track;
    if (prev && prev !== track) prev.stop();
    this.rebuildLocalStream();
    for (const entry of [...this.peers.values()]) {
      if (this.disposed) {
        track.stop();
        return;
      }
      if (entry.pc.signalingState === 'closed') continue;
      if (entry.videoSender) {
        await entry.videoSender.replaceTrack(track).catch(() => {});
      } else if (this.localStreamValue) {
        entry.videoSender = entry.pc.addTrack(track, this.localStreamValue);
      }
    }
  }

  private ensurePeer(
    rawUserId: string,
    displayName: string,
    audioEnabled: boolean,
    videoEnabled: boolean,
  ): PeerEntry {
    const userId = normalizeId(rawUserId);
    const existing = this.peers.get(userId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
      iceCandidatePoolSize: 4,
    });
    const remoteStream = new MediaStream([]);
    const entry: PeerEntry = {
      userId,
      displayName: displayName || 'Thành viên',
      pc,
      remoteStream,
      audioEnabled,
      videoEnabled,
      makingOffer: false,
      ignoreOffer: false,
      polite: this.localUserId > userId,
      pendingNegotiation: false,
      pendingIceRestart: false,
      lastIceRestartAt: 0,
      pendingCandidates: [],
    };

    if (this.localAudioTrack && this.localStreamValue) {
      entry.audioSender = pc.addTrack(
        this.localAudioTrack,
        this.localStreamValue,
      );
    }
    if (this.localVideoTrack && this.localStreamValue) {
      entry.videoSender = pc.addTrack(
        this.localVideoTrack,
        this.localStreamValue,
      );
    }

    pc.addEventListener('icecandidate', event => {
      if (
        !event.candidate ||
        this.disposed ||
        this.peers.get(entry.userId) !== entry
      )
        return;
      const candidate = event.candidate;
      this.socket.emit('webrtc:signal', {
        callId: this.callId,
        targetUserId: userId,
        type: 'ice-candidate',
        payload:
          typeof candidate.toJSON === 'function'
            ? candidate.toJSON()
            : {
                candidate: candidate.candidate,
                sdpMid: candidate.sdpMid,
                sdpMLineIndex: candidate.sdpMLineIndex,
              },
      });
    });

    pc.addEventListener('negotiationneeded', () => {
      if (this.disposed || this.peers.get(entry.userId) !== entry) return;
      // join/peer-joined already elects one initial offerer on both platforms.
      if (!pc.localDescription && !pc.remoteDescription) return;
      void this.negotiatePeer(entry);
    });

    pc.addEventListener('signalingstatechange', () => {
      if (this.disposed || this.peers.get(entry.userId) !== entry) return;
      if (pc.signalingState === 'stable') {
        this.flushPendingNegotiation(entry);
      }
    });

    pc.addEventListener('track', event => {
      if (this.disposed || this.peers.get(entry.userId) !== entry) return;
      const track = event.track;
      if (!track) return;
      const existingTracks = entry.remoteStream
        .getTracks()
        .filter(item => item.kind === track.kind);
      if (existingTracks.includes(track)) return;
      for (const old of existingTracks) {
        entry.remoteStream.removeTrack(old);
      }
      entry.remoteStream.addTrack(track);
      if (!this.disposed) this.notify();
    });

    pc.addEventListener('iceconnectionstatechange', () => {
      if (this.disposed || this.peers.get(entry.userId) !== entry) return;
      const state = pc.iceConnectionState;
      if (state === 'disconnected' || state === 'failed') {
        this.setState('reconnecting');
        if (state === 'failed' && this.socket.isConnected()) {
          this.triggerIceRestart(entry);
        }
      } else if (state === 'connected' || state === 'completed') {
        this.syncConnectionState();
      }
    });

    this.peers.set(userId, entry);
    return entry;
  }

  private triggerIceRestart(entry: PeerEntry, force = false) {
    if (
      this.disposed ||
      this.peers.get(entry.userId) !== entry ||
      entry.pc.signalingState === 'closed'
    ) {
      return;
    }
    const now = Date.now();
    if (!force && now - entry.lastIceRestartAt < ICE_RESTART_COOLDOWN_MS) {
      return;
    }
    entry.lastIceRestartAt = now;
    if (typeof entry.pc.restartIce === 'function') {
      try {
        entry.pc.restartIce();
      } catch {
        // Fallback to createOffer({ iceRestart: true }).
      }
    }
    void this.negotiatePeer(entry, true);
  }

  private flushPendingNegotiation(entry: PeerEntry) {
    if (
      this.disposed ||
      this.peers.get(entry.userId) !== entry ||
      entry.makingOffer ||
      entry.pc.signalingState !== 'stable'
    ) {
      return;
    }
    if (entry.pendingNegotiation || entry.pendingIceRestart) {
      const restart = entry.pendingIceRestart;
      entry.pendingNegotiation = false;
      entry.pendingIceRestart = false;
      void this.negotiatePeer(entry, restart);
    }
  }

  private async negotiatePeer(entry: PeerEntry, iceRestart = false) {
    if (
      this.disposed ||
      entry.pc.signalingState === 'closed' ||
      this.peers.get(entry.userId) !== entry
    ) {
      return;
    }
    if (iceRestart) {
      entry.pendingIceRestart = true;
    }
    if (entry.makingOffer || entry.pc.signalingState !== 'stable') {
      entry.pendingNegotiation = true;
      return;
    }
    const shouldIceRestart = iceRestart || entry.pendingIceRestart;
    entry.pendingNegotiation = false;
    entry.pendingIceRestart = false;
    entry.makingOffer = true;
    try {
      const offer = await entry.pc.createOffer(
        shouldIceRestart ? { iceRestart: true } : {},
      );
      const currentSignalingState: string = entry.pc.signalingState;
      if (
        this.disposed ||
        this.peers.get(entry.userId) !== entry ||
        currentSignalingState === 'closed'
      ) {
        return;
      }
      if (currentSignalingState !== 'stable') {
        entry.pendingNegotiation = true;
        if (shouldIceRestart) entry.pendingIceRestart = true;
        return;
      }
      await entry.pc.setLocalDescription(offer);
      if (this.disposed || this.peers.get(entry.userId) !== entry) return;
      this.socket.emit('webrtc:signal', {
        callId: this.callId,
        targetUserId: entry.userId,
        type: 'offer',
        payload: {
          type: 'offer',
          sdp: entry.pc.localDescription?.sdp ?? offer.sdp ?? '',
        },
      });
    } catch {
      // Transient glare; resolved by incoming offer or queued renegotiation.
      if (shouldIceRestart) {
        entry.pendingIceRestart = true;
        entry.pendingNegotiation = true;
      }
    } finally {
      entry.makingOffer = false;
      this.flushPendingNegotiation(entry);
    }
  }

  private async handleSignal(event: SignalEvent) {
    const entry = this.ensurePeer(
      normalizeId(event.fromUserId),
      'Thành viên',
      true,
      true,
    );
    const { pc } = entry;
    if (pc.signalingState === 'closed') return;

    try {
      if (event.type === 'offer' || event.type === 'answer') {
        const sdp =
          typeof event.payload.sdp === 'string' ? event.payload.sdp : '';
        const offerCollision =
          event.type === 'offer' &&
          (entry.makingOffer || pc.signalingState !== 'stable');
        entry.ignoreOffer = !entry.polite && offerCollision;
        if (entry.ignoreOffer) return;

        if (offerCollision && pc.signalingState === 'have-local-offer') {
          await pc.setLocalDescription({ type: 'rollback', sdp: '' });
        }
        await pc.setRemoteDescription(
          new RTCSessionDescription({ type: event.type, sdp }),
        );
        await this.flushCandidates(entry);

        if (event.type === 'offer') {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          if (this.disposed || this.peers.get(entry.userId) !== entry) return;
          this.socket.emit('webrtc:signal', {
            callId: this.callId,
            targetUserId: entry.userId,
            type: 'answer',
            payload: {
              type: 'answer',
              sdp: pc.localDescription?.sdp ?? answer.sdp ?? '',
            },
          });
        }
      } else if (event.type === 'ice-candidate') {
        if (!pc.remoteDescription) {
          entry.pendingCandidates.push(event.payload);
          return;
        }
        await pc.addIceCandidate(
          new RTCIceCandidate(
            event.payload as {
              candidate: string;
              sdpMid?: string | null;
              sdpMLineIndex?: number | null;
            },
          ),
        );
      }
    } catch {
      // Ignore transient signaling errors.
    } finally {
      if (pc.signalingState === 'stable') {
        this.flushPendingNegotiation(entry);
      }
    }
  }

  private async flushCandidates(entry: PeerEntry) {
    while (entry.pendingCandidates.length) {
      const candidate = entry.pendingCandidates.shift();
      if (!candidate) continue;
      try {
        await entry.pc.addIceCandidate(
          new RTCIceCandidate(
            candidate as {
              candidate: string;
              sdpMid?: string | null;
              sdpMLineIndex?: number | null;
            },
          ),
        );
      } catch {
        // Ignore stale candidates.
      }
    }
  }

  private removePeer(rawUserId: string) {
    const userId = normalizeId(rawUserId);
    const entry = this.peers.get(userId);
    if (!entry) return;
    entry.pendingNegotiation = false;
    entry.pendingIceRestart = false;
    this.peers.delete(userId);
    entry.pc.close();
  }

  async disconnect() {
    if (this.disposed) return;
    this.disposed = true;
    this.micDesired = false;
    this.camDesired = false;
    this.clearReconnectTimer();

    for (const off of this.unsubscribers) off();
    this.unsubscribers = [];

    if (this.joined && this.socket.isConnected()) {
      this.socket.emit('webrtc:leave', { callId: this.callId });
    }
    this.joined = false;

    for (const userId of [...this.peers.keys()]) {
      this.removePeer(userId);
    }

    this.localAudioTrack?.stop();
    this.localAudioTrack = undefined;
    this.localVideoTrack?.stop();
    this.localVideoTrack = undefined;
    this.localStreamValue = undefined;
    this.audioEnabled = false;
    this.videoEnabled = false;
    this.cameraFacingValue = 'front';
    this.setState('disconnected');
    for (const listener of [...this.disconnectListeners]) listener();
    this.listeners.clear();
    this.connectionListeners.clear();
    this.disconnectListeners.clear();
  }
}
