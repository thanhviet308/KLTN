import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import {
  formatCallMediaError,
  isOverconstrainedMediaError,
} from '../src/features/calls/call-media.ts';
import {
  computeCallElapsedSeconds,
  formatCallDuration,
  nextPipCorner,
  resolveCallExitAction,
  resolveStageVideoState,
  sameCallId,
  shouldAutoHideCallChrome,
} from '../src/features/calls/call-view-model.ts';
import { isEmbeddedInAppBrowser } from '../src/features/chat/location-helper.ts';

test('embedded browsers without mediaDevices instruct user to open Safari or Chrome', () => {
  const userAgent =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Zalo/24.0';
  const message = formatCallMediaError({
    missingDevices: ['microphone', 'camera'],
    callType: 'video',
    mediaSupported: false,
    secureContext: true,
    userAgent,
    embedded: isEmbeddedInAppBrowser(userAgent),
  });
  assert.match(message, /Safari.*Chrome/);
});

test('iPhone permission denial explains how to enable mic and camera cleanly', () => {
  const message = formatCallMediaError({
    failure: Object.assign(new Error('Permission denied'), {
      name: 'NotAllowedError',
    }),
    missingDevices: ['camera'],
    callType: 'video',
    mediaSupported: true,
    secureContext: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Version/17.5 Mobile/15E148 Safari/604.1',
  });
  assert.match(message, /không mở được camera/i);
  assert.match(message, /iPhone\/Safari/i);
});

test('hardware busy errors work even when wrapped in plain Error rather than DOMException', () => {
  const message = formatCallMediaError({
    failure: Object.assign(new Error('Could not start video source'), {
      name: 'TrackStartError',
    }),
    callType: 'video',
    mediaSupported: true,
    secureContext: true,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0',
  });
  assert.match(message, /ứng dụng hoặc tab khác sử dụng/i);
});

test('isOverconstrainedMediaError identifies OverconstrainedError variants', () => {
  assert.equal(
    isOverconstrainedMediaError(
      Object.assign(new Error('constraint failed'), {
        name: 'OverconstrainedError',
      }),
    ),
    true,
  );
  assert.equal(isOverconstrainedMediaError(new Error('denied')), false);
});

test('computeCallElapsedSeconds stays zero while ringing and counts active time', () => {
  assert.equal(
    computeCallElapsedSeconds({
      status: 'ringing',
      startedAt: '2026-11-18T04:00:00.000Z',
      nowMs: Date.parse('2026-11-18T04:00:15.000Z'),
    }),
    0,
  );
  assert.equal(
    computeCallElapsedSeconds({
      status: 'active',
      startedAt: '2026-11-18T04:00:00.000Z',
      nowMs: Date.parse('2026-11-18T04:01:05.900Z'),
    }),
    65,
  );
  assert.equal(formatCallDuration(65), '01:05');
  assert.equal(formatCallDuration(3661), '01:01:01');
});

test('resolveStageVideoState handles solo preview, 1-1 swap, grid, and PiP corner cycle', () => {
  assert.deepEqual(
    resolveStageVideoState({
      callType: 'video',
      callStatus: 'ringing',
      hasLocalVideo: true,
      remoteVideoCount: 0,
    }),
    {
      layout: 'solo-preview',
      effectiveSwapped: false,
      showHeroOverlay: true,
      canAutoHideChrome: false,
    },
  );
  assert.deepEqual(
    resolveStageVideoState({
      callType: 'video',
      callStatus: 'active',
      hasLocalVideo: true,
      remoteVideoCount: 1,
      swapped: true,
    }),
    {
      layout: 'one-to-one',
      effectiveSwapped: true,
      showHeroOverlay: false,
      canAutoHideChrome: true,
    },
  );
  assert.equal(
    resolveStageVideoState({
      callType: 'video',
      callStatus: 'active',
      hasLocalVideo: true,
      remoteVideoCount: 1,
      remoteParticipantCount: 3,
    }).layout,
    'grid',
  );
  assert.equal(nextPipCorner('top-right'), 'bottom-right');
  assert.equal(nextPipCorner('top-left'), 'top-right');
});

test('sameCallId matches SQL Server uppercase and lowercase UUIDs safely', () => {
  assert.equal(
    sameCallId(
      'A1B2C3D4-E5F6-4789-ABCD-0123456789AB',
      'a1b2c3d4-e5f6-4789-abcd-0123456789ab',
    ),
    true,
  );
  assert.equal(sameCallId('user-a', 'user-b'), false);
  assert.equal(sameCallId(null, 'user-a'), false);
});

test('resolveCallExitAction chooses valid backend action across ringing, active, group, and case-mismatched UUIDs', () => {
  const initiatorUpper = '11111111-1111-4111-8111-111111111111'.toUpperCase();
  const initiatorLower = initiatorUpper.toLowerCase();
  const peerA = '22222222-2222-4222-8222-222222222222';
  const peerB = '33333333-3333-4333-8333-333333333333';

  // Ringing: initiator cancels via end, callee rejects via reject (never invalid leave)
  assert.equal(
    resolveCallExitAction(
      {
        status: 'ringing',
        initiatorId: initiatorUpper,
        participants: [
          { userId: initiatorUpper, status: 'accepted' },
          { userId: peerA, status: 'invited' },
        ],
      },
      initiatorLower,
    ),
    'end',
  );
  assert.equal(
    resolveCallExitAction(
      {
        status: 'ringing',
        initiatorId: initiatorUpper,
        participants: [
          { userId: initiatorUpper, status: 'accepted' },
          { userId: peerA.toUpperCase(), status: 'invited' },
        ],
      },
      peerA,
    ),
    'reject',
  );

  // Active 1-1: initiator ends, joined callee leaves
  assert.equal(
    resolveCallExitAction(
      {
        status: 'active',
        initiatorId: initiatorUpper,
        participants: [
          { userId: initiatorUpper, status: 'joined' },
          { userId: peerA, status: 'joined' },
        ],
      },
      initiatorLower,
    ),
    'end',
  );
  assert.equal(
    resolveCallExitAction(
      {
        status: 'active',
        initiatorId: initiatorUpper,
        participants: [
          { userId: initiatorUpper, status: 'joined' },
          { userId: peerA, status: 'joined' },
        ],
      },
      peerA,
    ),
    'leave',
  );

  // Active 3+ group call: joined initiator leaves so remaining 2+ keep talking
  assert.equal(
    resolveCallExitAction(
      {
        status: 'active',
        initiatorId: initiatorUpper,
        participants: [
          { userId: initiatorUpper, status: 'joined' },
          { userId: peerA, status: 'joined' },
          { userId: peerB, status: 'joined' },
        ],
      },
      initiatorLower,
    ),
    'leave',
  );

  // Active group call where non-initiator is still invited -> reject (not leave)
  assert.equal(
    resolveCallExitAction(
      {
        status: 'active',
        initiatorId: initiatorUpper,
        participants: [
          { userId: initiatorUpper, status: 'joined' },
          { userId: peerA, status: 'joined' },
          { userId: peerB, status: 'invited' },
        ],
      },
      peerB,
    ),
    'reject',
  );

  // Terminal call or already-left participant -> null (already closed)
  assert.equal(
    resolveCallExitAction(
      {
        status: 'ended',
        initiatorId: initiatorUpper,
        participants: [{ userId: initiatorUpper, status: 'left' }],
      },
      initiatorLower,
    ),
    null,
  );
  assert.equal(
    resolveCallExitAction(
      {
        status: 'active',
        initiatorId: initiatorUpper,
        participants: [
          { userId: initiatorUpper, status: 'joined' },
          { userId: peerA, status: 'left' },
        ],
      },
      peerA,
    ),
    null,
  );
});

test('shouldAutoHideCallChrome disables idle auto-hide on touch devices while preserving desktop auto-hide', () => {
  assert.equal(
    shouldAutoHideCallChrome({
      canAutoHideChrome: true,
      isTouchDevice: true,
    }),
    false,
  );
  assert.equal(
    shouldAutoHideCallChrome({
      canAutoHideChrome: true,
      isTouchDevice: false,
    }),
    true,
  );
  assert.equal(
    shouldAutoHideCallChrome({
      canAutoHideChrome: false,
      isTouchDevice: false,
    }),
    false,
  );
});

async function loadWebRtcRoomClass() {
  const source = await readFile(
    new URL('../src/features/calls/webrtc-room.ts', import.meta.url),
    'utf8',
  );
  const callMediaUrl = new URL(
    '../src/features/calls/call-media.ts',
    import.meta.url,
  ).href;
  const rewritten = source.replace(
    /from\s+['"]\.\/call-media['"]/g,
    `from '${callMediaUrl}'`,
  );
  const compiled = ts.transpileModule(rewritten, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  }).outputText;
  const mod = await import(
    `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}#${crypto.randomUUID()}`
  );
  return mod.WebRtcRoom;
}

test('WebRtcRoom stops active local video track before requesting new camera (Android single-camera-lock fix) and recovers on failure', async () => {
  const WebRtcRoom = await loadWebRtcRoomClass();
  const originalNavigator = Object.getOwnPropertyDescriptor(
    globalThis,
    'navigator',
  );
  const originalMediaStream = globalThis.MediaStream;

  let activeHardwareLocks = 0;
  const events = [];
  let failRearCamera = false;
  let reportFacingMode = true;

  function makeFakeTrack(id, settings) {
    activeHardwareLocks++;
    let stopped = false;
    return {
      id,
      kind: 'video',
      readyState: 'live',
      enabled: true,
      getSettings() {
        return settings;
      },
      stop() {
        if (stopped) return;
        stopped = true;
        this.readyState = 'ended';
        activeHardwareLocks--;
        events.push(`stop:${id}`);
      },
    };
  }

  class FakeMediaStream {
    constructor(tracks = []) {
      this._tracks = tracks;
    }
    getTracks() {
      return this._tracks;
    }
    getAudioTracks() {
      return this._tracks.filter((t) => t.kind === 'audio');
    }
    getVideoTracks() {
      return this._tracks.filter((t) => t.kind === 'video');
    }
  }

  let seq = 0;
  const fakeMediaDevices = {
    async getUserMedia(constraints) {
      const video = constraints?.video;
      const facing =
        typeof video === 'object' && video?.facingMode
          ? typeof video.facingMode === 'string'
            ? video.facingMode
            : video.facingMode.exact
          : undefined;
      const deviceId =
        typeof video === 'object' && video?.deviceId
          ? typeof video.deviceId === 'string'
            ? video.deviceId
            : video.deviceId.exact
          : undefined;
      events.push(
        `gum:${deviceId ?? facing ?? 'default'}:locks=${activeHardwareLocks}`,
      );

      // Simulate strict Android single-camera hardware lock.
      if (activeHardwareLocks > 0) {
        throw Object.assign(new Error('Camera busy'), {
          name: 'NotReadableError',
        });
      }

      if (
        failRearCamera &&
        (facing === 'environment' || deviceId === 'rear-cam')
      ) {
        throw Object.assign(new Error('Requested rear lens unavailable'), {
          name: 'NotReadableError',
        });
      }

      const nextId = `track-${++seq}-${deviceId ?? facing ?? 'front'}`;
      const track = makeFakeTrack(nextId, {
        deviceId:
          deviceId ?? (facing === 'environment' ? 'rear-cam' : 'front-cam'),
        facingMode: reportFacingMode ? (facing ?? 'user') : undefined,
      });
      return new FakeMediaStream([track]);
    },
    addEventListener() {},
    removeEventListener() {},
  };

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: fakeMediaDevices },
  });
  globalThis.MediaStream = FakeMediaStream;

  const fakeSocket = {
    connected: false,
    on() {},
    off() {},
    emit() {},
  };

  try {
    const room = new WebRtcRoom(fakeSocket, 'call-1', 'user-1', [], {
      onStateChange() {},
      onReconnectingChange() {},
      onDisconnected() {},
    });

    await room.setCameraEnabled(true);
    assert.equal(activeHardwareLocks, 1);
    const firstTrack = room.localVideo;
    assert.ok(firstTrack);
    assert.equal(room.isFrontCamera, true);

    // Switching facingMode must release front track BEFORE getUserMedia runs.
    await room.switchCameraFacing('environment');
    assert.equal(firstTrack.readyState, 'ended');
    assert.equal(activeHardwareLocks, 1);
    assert.equal(room.localVideo.getSettings().facingMode, 'environment');
    assert.equal(room.isFrontCamera, false);
    assert.ok(
      events.includes('gum:environment:locks=0'),
      `expected 0 active locks before rear getUserMedia, got: ${events.join(', ')}`,
    );

    // Switching by deviceId must also release current track before getUserMedia.
    const rearTrack = room.localVideo;
    await room.switchCameraDevice('front-cam');
    assert.equal(rearTrack.readyState, 'ended');
    assert.equal(activeHardwareLocks, 1);
    assert.equal(room.getActiveVideoDeviceId(), 'front-cam');
    assert.ok(events.includes('gum:front-cam:locks=0'));
    assert.equal(room.isFrontCamera, true);

    // If switching to rear fails, room must recover the previous front camera before rethrowing.
    failRearCamera = true;
    await assert.rejects(
      () => room.switchCameraFacing('environment'),
      /rear lens unavailable/i,
    );
    assert.equal(room.isVideoEnabled, true);
    assert.equal(activeHardwareLocks, 1);
    assert.equal(room.getActiveVideoDeviceId(), 'front-cam');
    assert.equal(room.isFrontCamera, true);

    // A browser can omit facingMode. Switching and reopening the default
    // camera must still update the mirror state in the preview.
    reportFacingMode = false;
    failRearCamera = false;
    await room.switchCameraFacing('environment');
    assert.equal(room.isFrontCamera, false);
    await room.setCameraEnabled(false);
    await room.setCameraEnabled(true);
    assert.equal(room.isFrontCamera, true);

    await room.disconnect();
    assert.equal(activeHardwareLocks, 0);
  } finally {
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      delete globalThis.navigator;
    }
    if (originalMediaStream !== undefined) {
      globalThis.MediaStream = originalMediaStream;
    } else {
      delete globalThis.MediaStream;
    }
  }
});

test('WebRtcRoom normalizes mixed-case UUIDs across join, media-state, signal, glare polarity, and peer-left', async () => {
  const WebRtcRoom = await loadWebRtcRoomClass();
  const originalRTCPeerConnection = globalThis.RTCPeerConnection;
  const originalMediaStream = globalThis.MediaStream;

  const createdPcs = [];

  class FakeRTCPeerConnection {
    constructor() {
      this.signalingState = 'stable';
      this.iceConnectionState = 'new';
      this.localDescription = null;
      this.remoteDescription = null;
      this.closed = false;
      this.addedCandidates = [];
      this.offersCreated = 0;
      this.answersCreated = 0;
      createdPcs.push(this);
    }
    addTrack() {
      return { replaceTrack: async () => {} };
    }
    async createOffer() {
      this.offersCreated++;
      return { type: 'offer', sdp: 'v=0-offer' };
    }
    async createAnswer() {
      this.answersCreated++;
      return { type: 'answer', sdp: 'v=0-answer' };
    }
    async setLocalDescription(desc) {
      this.localDescription = desc;
      this.signalingState =
        desc.type === 'offer' ? 'have-local-offer' : 'stable';
    }
    async setRemoteDescription(desc) {
      this.remoteDescription = desc;
      this.signalingState =
        desc.type === 'offer' ? 'have-remote-offer' : 'stable';
    }
    async addIceCandidate(candidate) {
      this.addedCandidates.push(candidate);
    }
    close() {
      this.closed = true;
      this.signalingState = 'closed';
    }
  }

  class FakeMediaStream {
    constructor(tracks = []) {
      this._tracks = tracks;
    }
    getTracks() {
      return this._tracks;
    }
  }

  globalThis.RTCPeerConnection = FakeRTCPeerConnection;
  globalThis.MediaStream = FakeMediaStream;

  const callIdUpper = 'A1B2C3D4-E5F6-4789-ABCD-0123456789AB';
  const callIdLower = callIdUpper.toLowerCase();
  // Local ID starts with 'A' (lexicographically < 'b' ONLY when case-normalized!).
  // Without case normalization, 'a' (97) > 'B' (66), which would invert `polite`.
  const selfUpper = 'AAAAAAAA-1111-4111-8111-111111111111';
  const peerUpper = 'BBBBBBBB-2222-4222-8222-222222222222';
  const peerLower = peerUpper.toLowerCase();

  const listeners = new Map();
  const emitted = [];
  const fakeSocket = {
    connected: true,
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
    },
    off(event, fn) {
      listeners.get(event)?.delete(fn);
    },
    emit(event, payload) {
      emitted.push({ event, payload });
    },
    timeout() {
      return {
        emit(event, payload, ack) {
          emitted.push({ event, payload });
          if (event === 'webrtc:join') {
            ack(null, {
              ok: true,
              data: {
                callId: callIdUpper,
                peers: [
                  // Self echoed back with uppercase UUID — must be ignored
                  {
                    userId: selfUpper,
                    displayName: 'Self',
                    audioEnabled: true,
                    videoEnabled: false,
                  },
                  // Remote peer with uppercase UUID
                  {
                    userId: peerUpper,
                    displayName: 'Remote Peer',
                    audioEnabled: true,
                    videoEnabled: true,
                  },
                ],
              },
            });
          }
        },
      };
    },
  };

  function dispatch(event, payload) {
    for (const fn of listeners.get(event) ?? []) {
      fn(payload);
    }
  }

  try {
    const room = new WebRtcRoom(fakeSocket, callIdUpper, selfUpper, [], {
      onStateChange() {},
      onReconnectingChange() {},
      onDisconnected() {},
    });

    await room.connect();
    // Wait a microtask for impolite offer negotiation.
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Only remote peer should be registered (self skipped despite uppercase),
    // and stored under normalized lowercase ID.
    const peersAfterJoin = room.getRemotePeers();
    assert.equal(peersAfterJoin.length, 1);
    assert.equal(peersAfterJoin[0].userId, peerLower);
    assert.equal(peersAfterJoin[0].audioEnabled, true);
    assert.equal(peersAfterJoin[0].videoEnabled, true);

    // Since 'aaaa...' < 'bbbb...', self is impolite and must initiate an offer
    // targeted at the normalized lowercase peer ID.
    const offerEmit = emitted.find(
      (item) => item.event === 'webrtc:signal' && item.payload.type === 'offer',
    );
    assert.ok(offerEmit, 'impolite peer must create and emit an offer');
    assert.equal(offerEmit.payload.callId, callIdLower);
    assert.equal(offerEmit.payload.targetUserId, peerLower);

    // Media-state event arriving with uppercase callId and mixed-case userId must update the peer.
    dispatch('webrtc:media-state', {
      callId: callIdUpper,
      userId: 'BbBbBbBb-2222-4222-8222-222222222222',
      audioEnabled: false,
      videoEnabled: false,
    });
    assert.equal(room.getRemotePeers()[0].audioEnabled, false);
    assert.equal(room.getRemotePeers()[0].videoEnabled, false);

    // Signal arriving from self in uppercase must be ignored (no second peer created).
    dispatch('webrtc:signal', {
      callId: callIdUpper,
      fromUserId: selfUpper,
      type: 'offer',
      payload: { type: 'offer', sdp: 'v=0-self' },
    });
    assert.equal(room.getRemotePeers().length, 1);

    // Answer arriving from remote peer in uppercase must match existing PC (not create duplicate).
    dispatch('webrtc:signal', {
      callId: callIdUpper,
      fromUserId: peerUpper,
      type: 'answer',
      payload: { type: 'answer', sdp: 'v=0-remote-answer' },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(createdPcs.length, 1);
    assert.equal(createdPcs[0].remoteDescription?.type, 'answer');

    // Peer-left arriving with uppercase callId and mixed-case userId must remove the peer and close PC.
    dispatch('webrtc:peer-left', {
      callId: callIdUpper,
      userId: peerUpper,
    });
    assert.equal(room.getRemotePeers().length, 0);
    assert.equal(createdPcs[0].closed, true);

    // A mobile peer with a lower ID is the offerer even when web started the call.
    const mobileId = '00000000-3333-4333-8333-333333333333';
    dispatch('webrtc:peer-joined', {
      callId: callIdUpper,
      userId: mobileId,
      displayName: 'Android',
      audioEnabled: true,
      videoEnabled: true,
    });
    const pc = createdPcs[1];
    pc.onnegotiationneeded();
    assert.equal(pc.offersCreated, 0);
    dispatch('webrtc:signal', {
      callId: callIdUpper,
      fromUserId: mobileId,
      type: 'offer',
      payload: { type: 'offer', sdp: 'v=0-android-offer' },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(pc.signalingState, 'stable');
    assert.equal(pc.answersCreated, 1);
    assert.ok(
      emitted.some(
        ({ event, payload }) =>
          event === 'webrtc:signal' &&
          payload.targetUserId === mobileId &&
          payload.type === 'answer',
      ),
    );
    const track = { kind: 'video', id: 'android-camera', readyState: 'live' };
    pc.ontrack({ track });
    assert.equal(room.getRemotePeers()[0].videoEnabled, true);
    assert.equal(room.getRemotePeers()[0].videoTrack, track);

    await room.disconnect();
  } finally {
    if (originalRTCPeerConnection !== undefined) {
      globalThis.RTCPeerConnection = originalRTCPeerConnection;
    } else {
      delete globalThis.RTCPeerConnection;
    }
    if (originalMediaStream !== undefined) {
      globalThis.MediaStream = originalMediaStream;
    } else {
      delete globalThis.MediaStream;
    }
  }
});
