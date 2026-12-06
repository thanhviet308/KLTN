const { test } = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { CallsService } = require('../dist/modules/calls/calls.service');
const { Call } = require('../dist/modules/database/entities/call.entity');
const {
  CallParticipant,
} = require('../dist/modules/database/entities/call-participant.entity');
const { validateEnvironment } = require('../dist/config/environment');

const baseEnvironment = {
  NODE_ENV: 'test',
  DATABASE_URL: 'mssql://app:secret@localhost:1433/chat',
  JWT_ACCESS_SECRET: 'a'.repeat(64),
};

test('WebRTC ICE configuration validates STUN/TURN URLs and credentials', () => {
  assert.throws(
    () =>
      validateEnvironment({
        ...baseEnvironment,
        WEBRTC_STUN_URLS: 'https://invalid.example',
      }),
    /stun: or stuns:/,
  );
  assert.throws(
    () =>
      validateEnvironment({
        ...baseEnvironment,
        WEBRTC_TURN_URLS: 'turn:turn.example.com:3478',
        WEBRTC_TURN_USERNAME: 'user-only',
      }),
    /must be configured together/,
  );
  const environment = validateEnvironment({
    ...baseEnvironment,
    WEBRTC_STUN_URLS:
      'stun:stun.l.google.com:19302, stun:stun1.l.google.com:19302',
    WEBRTC_TURN_URLS: 'turn:turn.example.com:3478',
    WEBRTC_TURN_USERNAME: 'turn-user',
    WEBRTC_TURN_CREDENTIAL: 'turn-pass',
  });
  assert.equal(
    environment.WEBRTC_STUN_URLS,
    'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302',
  );
  assert.equal(environment.WEBRTC_TURN_URLS, 'turn:turn.example.com:3478');
});

test('call media config returns default free STUN servers and optional TURN config', async () => {
  const manager = {
    getRepository: (entity) => ({
      findOne: async () => {
        if (entity === Call)
          return {
            id: 'call-id',
            status: 'active',
            roomName: 'server-owned-room',
            type: 'video',
            ringExpiresAt: new Date(Date.now() + 60000),
          };
        if (entity === CallParticipant)
          return { status: 'joined', userId: 'user-id' };
        throw new Error('Unexpected repository');
      },
    }),
  };
  const db = { transaction: async (action) => action(manager) };
  const values = {
    WEBRTC_TURN_URLS: 'turn:turn.example.com:3478',
    WEBRTC_TURN_USERNAME: 'turn-user',
    WEBRTC_TURN_CREDENTIAL: 'turn-pass',
  };
  const service = new CallsService(
    db,
    { publish: () => {} },
    { get: (name) => values[name] },
  );

  const result = await service.token('user-id', 'call-id');

  assert.equal(result.callId, 'call-id');
  assert.equal(result.roomName, 'server-owned-room');
  assert.equal(result.callType, 'video');
  assert.ok(Array.isArray(result.iceServers));
  assert.equal(result.iceServers.length, 2);
  assert.deepEqual(result.iceServers[0], {
    urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'],
  });
  assert.deepEqual(result.iceServers[1], {
    urls: ['turn:turn.example.com:3478'],
    username: 'turn-user',
    credential: 'turn-pass',
  });
});

test('a terminal call creates one chat history message with duration', async () => {
  const saved = [];
  const manager = {
    getRepository: (entity) => {
      assert.equal(entity.name, 'Message');
      return {
        findOneBy: async () => null,
        save: async (value) => {
          const message = {
            id: 'message-id',
            createdAt: new Date('2026-01-01T00:02:05.000Z'),
            editedAt: null,
            deletedAt: null,
            ...value,
          };
          saved.push(message);
          return message;
        },
      };
    },
    query: async () => [{ last_message_sequence: '8' }],
  };
  const service = new CallsService(
    {},
    { publish: () => {} },
    { get: () => undefined },
  );
  const result = await service.createHistoryMessage(manager, {
    id: '11111111-1111-4111-8111-111111111111',
    conversationId: '22222222-2222-4222-8222-222222222222',
    initiatorId: '33333333-3333-4333-8333-333333333333',
    type: 'video',
    status: 'ended',
    startedAt: new Date('2026-01-01T00:00:00.000Z'),
    endedAt: new Date('2026-01-01T00:02:05.999Z'),
  });

  assert.equal(saved.length, 1);
  assert.equal(result.type, 'call');
  assert.equal(result.sequence, '8');
  assert.deepEqual(result.content, {
    callId: '11111111-1111-4111-8111-111111111111',
    callType: 'video',
    callStatus: 'ended',
    durationSeconds: 125,
  });
});
