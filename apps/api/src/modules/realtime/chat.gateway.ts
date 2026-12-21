import { HttpException, Inject, Logger } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import type {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
} from '@nestjs/websockets';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Namespace, Socket } from 'socket.io';
import { DataSource, In } from 'typeorm';
import { User } from '../database/entities/user.entity';
import { Friendship } from '../database/entities/friendship.entity';
import { Call } from '../database/entities/call.entity';
import { CallParticipant } from '../database/entities/call-participant.entity';
import { parseWebOrigins } from '../../config/environment';
import type { Environment } from '../../config/environment';
import { Public } from '../auth/auth.decorators';
import { AuthService } from '../auth/auth.service';
import { MessagesService } from '../messages/messages.service';
import { RealtimeEvents } from './realtime-events.module';
import type { ChatEvent } from './realtime-events.module';
import {
  ConversationSocketDto,
  ReceiptSocketDto,
  SendSocketDto,
  SyncSocketDto,
  TypingSocketDto,
  PresenceSocketDto,
  WebRtcJoinSocketDto,
  WebRtcLeaveSocketDto,
  WebRtcMediaStateSocketDto,
  WebRtcSignalSocketDto,
} from './realtime.dto';

interface Connection {
  sessionId: string;
  token: string;
  userId: string;
  role: string;
  displayName: string;
  expiresAt: number;
  window: number;
  requests: number;
  pending: number;
  signalWindow: number;
  signalRequests: number;
  signalPending: number;
  rooms: Set<string>;
}

interface CallPeerState {
  socketId: string;
  userId: string;
  displayName: string;
  audioEnabled: boolean;
  videoEnabled: boolean;
}

function reject(status: number, code: string, message: string): never {
  throw new HttpException({ code, message }, status);
}

// HTTP's global guard delegates this gateway to handshake + per-event auth below.
// Unknown payloads bypass HTTP pipes; validation and errors become socket ACKs.
@Public()
@WebSocketGateway({
  namespace: '/chat',
  transports: ['websocket'],
  maxHttpBufferSize: 64 * 1024,
})
export class ChatGateway
  implements
    OnGatewayInit,
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnModuleDestroy
{
  private readonly logger = new Logger(ChatGateway.name);
  private server!: Namespace;
  private readonly connections = new Map<string, Connection>();
  private readonly callPeers = new Map<string, Map<string, CallPeerState>>();
  private readonly queue: ChatEvent[] = [];
  private draining = false;
  private closing = false;
  private handshakes = 0;
  private deliveryTask?: Promise<void>;
  private sweep?: ReturnType<typeof setInterval>;

  constructor(
    @Inject(DataSource) private readonly db: DataSource,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(MessagesService) private readonly messages: MessagesService,
    @Inject(RealtimeEvents) private readonly events: RealtimeEvents,
    @Inject(ConfigService)
    private readonly config: ConfigService<Environment, true>,
  ) {}

  afterInit(server: Namespace) {
    this.server = server;
    this.events.onAccessChange((userId, status) => {
      void this.revalidate();
      if (status) this.server.emit('account:visibility', { userId, status });
    });
    this.events.onFriendshipChange?.((userA, userB, status) => {
      this.handleFriendshipChange(userA, userB, status);
    });
    this.events.onBusinessChange?.((payload) => {
      this.emitToUser(payload.userId, 'account:business-updated', payload);
    });
    this.events.onAdminEvent?.((payload) => {
      this.emitToAdmins('admin:updated', payload);
    });
    server.use((socket, next) => {
      if (
        this.closing ||
        this.handshakes >= 100 ||
        this.connections.size >= 1000
      ) {
        next(new Error('REALTIME_BUSY'));
        return;
      }
      this.handshakes++;
      void this.connect(socket)
        .then(
          () => next(),
          (error: unknown) => {
            const response = this.error(error);
            const failure = new Error(response.code);
            Object.assign(failure, { data: response });
            next(failure);
          },
        )
        .finally(() => {
          this.handshakes--;
        });
    });
    this.events.listen((event) => {
      this.cleanupCallPeers(event);
      if (this.queue.length >= 1000) {
        this.logger.warn({ code: 'REALTIME_QUEUE_FULL' });
        // No private payload: clients must resync their authorized conversations.
        this.server.emit('sync:required', { reason: 'DELIVERY_BACKLOG' });
        return;
      }
      this.queue.push(event);
      if (!this.draining)
        this.deliveryTask = this.drain().catch(() => {
          this.logger.error({ code: 'REALTIME_DELIVERY_FAILED' });
        });
    });
    this.sweep = setInterval(() => {
      void this.revalidate();
    }, 30000);
    this.sweep.unref();
  }

  private async connect(socket: Socket) {
    const { origin } = socket.handshake.headers;
    const allowedWebOrigins = parseWebOrigins(
      this.config.get('WEB_ORIGIN', { infer: true }) ?? '',
    );
    const nativeOrigin = this.config.get('REALTIME_NATIVE_ORIGIN', {
      infer: true,
    });
    // React Native defaults Origin to the HTTP(S) origin of the WebSocket URL.
    if (
      origin !== undefined &&
      !allowedWebOrigins.includes(origin) &&
      origin !== nativeOrigin
    )
      reject(403, 'ORIGIN_FORBIDDEN', 'Origin is not allowed');
    if (Object.keys(socket.handshake.query).some((key) => /token/i.test(key)))
      reject(400, 'INVALID_HANDSHAKE', 'Use auth.accessToken, not a URL token');
    const token: unknown = socket.handshake.auth.accessToken;
    if (typeof token !== 'string' || token.length > 2048)
      reject(401, 'AUTH_REQUIRED', 'Access token is required');
    const principal = await this.auth.authenticate(token);
    const count = [...this.connections.values()].filter(
      (item) => item.userId === principal.user.id,
    ).length;
    if (count >= 20 || this.connections.size >= 1000)
      reject(429, 'CONNECTION_LIMIT', 'Too many active connections');
    const claims = JSON.parse(
      Buffer.from(token.split('.')[1]!, 'base64url').toString(),
    ) as { exp: number };
    if (!socket.conn || socket.conn.readyState !== 'open')
      reject(400, 'CONNECTION_CLOSED', 'Connection closed');
    this.connections.set(socket.id, {
      token,
      userId: principal.user.id,
      sessionId: principal.sessionId,
      role: principal.user.role,
      displayName: principal.user.displayName,
      expiresAt: claims.exp * 1000,
      window: Date.now(),
      requests: 0,
      pending: 0,
      signalWindow: Date.now(),
      signalRequests: 0,
      signalPending: 0,
      rooms: new Set(),
    });
    // Middleware may finish after the transport closes, before Nest disconnect hooks.
    socket.conn.once('close', () => this.handleDisconnect(socket));
  }

  private isUserOnline(userId: string) {
    const now = Date.now();
    for (const [id, item] of this.connections) {
      if (
        item.userId === userId &&
        item.expiresAt > now &&
        this.server?.sockets?.get(id)?.connected
      )
        return true;
    }
    return false;
  }

  private emitToUser(userId: string, event: string, payload: unknown) {
    if (this.closing || !this.server?.sockets) return;
    const now = Date.now();
    const targetUserId = userId.toLowerCase();
    for (const [id, conn] of this.connections) {
      if (conn.userId.toLowerCase() !== targetUserId || conn.expiresAt <= now)
        continue;
      const target = this.server.sockets.get(id);
      if (target?.connected && typeof target.emit === 'function')
        target.emit(event, payload);
    }
  }

  private emitToAdmins(event: string, payload: unknown) {
    if (this.closing || !this.server?.sockets) return;
    const now = Date.now();
    for (const [id, conn] of this.connections) {
      if (conn.role !== 'admin' || conn.expiresAt <= now) continue;
      const target = this.server.sockets.get(id);
      if (target?.connected && typeof target.emit === 'function')
        target.emit(event, payload);
    }
  }

  private handleFriendshipChange(
    userA: string,
    userB: string,
    status: 'accepted' | 'removed' | 'request_updated',
  ) {
    this.emitToUser(userA, 'friends:updated', { peerId: userB, status });
    this.emitToUser(userB, 'friends:updated', { peerId: userA, status });
    if (status === 'accepted') {
      if (this.isUserOnline(userA))
        this.emitToUser(userB, 'presence:update', {
          userId: userA,
          online: true,
        });
      if (this.isUserOnline(userB))
        this.emitToUser(userA, 'presence:update', {
          userId: userB,
          online: true,
        });
    }
  }

  private async broadcastPresence(
    userId: string,
    online: boolean,
    lastActiveAt: string | null = null,
  ) {
    if (this.closing || !this.server?.sockets) return;
    const now = Date.now();
    const peerSockets = new Map<string, string[]>();
    for (const [id, conn] of this.connections) {
      if (
        conn.userId === userId ||
        conn.expiresAt <= now ||
        !this.server.sockets.get(id)?.connected
      )
        continue;
      const list = peerSockets.get(conn.userId) ?? [];
      list.push(id);
      peerSockets.set(conn.userId, list);
    }
    if (!peerSockets.size) return;
    const peerKeysJson = JSON.stringify([...peerSockets.keys()]);
    const rows: { friend_id: string }[] | undefined = await this.db.query(
      `SELECT f.recipient_id AS friend_id
       FROM friendships f
       JOIN users u ON u.id = f.recipient_id AND u.status = 'active'
       WHERE f.requester_id = @0 AND f.status = 'accepted' AND f.recipient_id IN (SELECT CAST([value] AS UNIQUEIDENTIFIER) FROM OPENJSON(@1))
       UNION ALL
       SELECT f.requester_id AS friend_id
       FROM friendships f
       JOIN users u ON u.id = f.requester_id AND u.status = 'active'
       WHERE f.recipient_id = @0 AND f.status = 'accepted' AND f.requester_id IN (SELECT CAST([value] AS UNIQUEIDENTIFIER) FROM OPENJSON(@1))`,
      [userId, peerKeysJson],
    );
    if (this.closing || this.isUserOnline(userId) !== online) return;
    const payload =
      lastActiveAt !== null
        ? { userId, online, lastActiveAt }
        : { userId, online };
    for (const row of rows ?? []) {
      const socketIds =
        peerSockets.get(row.friend_id) ??
        peerSockets.get(row.friend_id.toLowerCase());
      if (!socketIds) continue;
      for (const socketId of socketIds) {
        const target = this.server.sockets.get(socketId);
        if (target?.connected && typeof target.emit === 'function')
          target.emit('presence:update', payload);
      }
    }
  }

  handleConnection(socket: Socket) {
    const connection = this.connections.get(socket.id);
    if (!connection) return;
    const now = Date.now();
    const alreadyOnlineElsewhere = [...this.connections.entries()].some(
      ([id, item]) =>
        id !== socket.id &&
        item.userId === connection.userId &&
        item.expiresAt > now &&
        this.server?.sockets?.get(id)?.connected,
    );
    if (!alreadyOnlineElsewhere) {
      void this.broadcastPresence(connection.userId, true).catch(() =>
        this.logger.error({ code: 'PRESENCE_BROADCAST_FAILED' }),
      );
    }
  }

  handleDisconnect(socket: Socket) {
    const connection = this.connections.get(socket.id);
    if (!connection) return;
    this.connections.delete(socket.id);
    this.events.viewingSession?.(socket.id);
    this.leaveAllWebRtcCalls(socket.id);
    if (!this.isUserOnline(connection.userId)) {
      const activeAt = new Date();
      void this.touchActivity(connection.userId, activeAt)
        .then(() =>
          this.broadcastPresence(
            connection.userId,
            false,
            activeAt.toISOString(),
          ),
        )
        .catch(() => this.logger.error({ code: 'PRESENCE_SAVE_FAILED' }));
    }
  }

  private async touchActivity(userId: string, at = new Date()) {
    await this.db.query(
      'UPDATE users SET last_active_at = CASE WHEN last_active_at IS NULL OR @1 > last_active_at THEN @1 ELSE last_active_at END WHERE id = @0',
      [userId, at],
    );
  }

  private error(error: unknown) {
    if (error instanceof HttpException && error.getStatus() < 500) {
      const body = error.getResponse();
      if (
        typeof body === 'object' &&
        body !== null &&
        'code' in body &&
        'message' in body
      )
        return {
          ok: false as const,
          code: String(body.code),
          message: String(body.message),
        };
    }
    this.logger.error({ code: 'REALTIME_OPERATION_FAILED' });
    return {
      ok: false as const,
      code: 'INTERNAL_ERROR',
      message: 'Operation failed',
    };
  }

  private async run<T extends object>(
    socket: Socket,
    payload: unknown,
    dto: new () => T,
    action: (
      userId: string,
      input: T,
      connection: Connection,
    ) => Promise<unknown>,
  ) {
    const connection = this.connections.get(socket.id);
    let acquired = false;
    try {
      if (!connection)
        reject(401, 'AUTH_REQUIRED', 'Connection is unauthenticated');
      if (Date.now() - connection.window >= 60000) {
        connection.window = Date.now();
        connection.requests = 0;
      }
      if (++connection.requests > 60 || connection.pending >= 4)
        reject(429, 'RATE_LIMITED', 'Too many realtime requests');
      connection.pending++;
      acquired = true;
      const principal = await this.auth.authenticate(connection.token);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload))
        reject(400, 'INVALID_PAYLOAD', 'Payload must be an object');
      const input = plainToInstance(dto, payload);
      const errors = await validate(input, {
        whitelist: true,
        forbidNonWhitelisted: true,
        forbidUnknownValues: true,
      });
      if (errors.length)
        reject(400, 'INVALID_PAYLOAD', 'Payload validation failed');
      return {
        ok: true as const,
        data: await action(principal.user.id, input, connection),
      };
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === 401)
        setImmediate(() => socket.disconnect(true));
      return this.error(error);
    } finally {
      if (connection && acquired) connection.pending--;
    }
  }

  @SubscribeMessage('push:visible')
  pushVisible(socket: Socket, visible: unknown) {
    const connection = this.connections.get(socket.id);
    if (connection)
      this.events.viewingSession(
        socket.id,
        visible === true ? connection.sessionId : undefined,
      );
  }

  @SubscribeMessage('presence:sync')
  presence(socket: Socket, payload: unknown) {
    return this.run(socket, payload, PresenceSocketDto, async (userId) => {
      await this.touchActivity(userId);
      const friends = await this.db.getRepository(Friendship).find({
        where: [
          { requesterId: userId, status: 'accepted' },
          { recipientId: userId, status: 'accepted' },
        ],
      });
      const online = new Set(
        [...this.connections.entries()]
          .filter(
            ([id, connection]) =>
              this.server.sockets.get(id)?.connected &&
              connection.expiresAt > Date.now(),
          )
          .map(([, connection]) => connection.userId.toLowerCase()),
      );
      const userLower = userId.toLowerCase();
      const ids = friends.map((friend) =>
        friend.requesterId.toLowerCase() === userLower
          ? friend.recipientId
          : friend.requesterId,
      );
      const users: Pick<User, 'id' | 'status' | 'lastActiveAt'>[] = [];
      const userRepo = this.db.getRepository(User);
      // Chunk IN(...) queries below SQL Server's 2,100 parameter limit (Error 8003).
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        const batch = await userRepo.find({
          where: { id: In(chunk) },
          select: { id: true, status: true, lastActiveAt: true },
        });
        users.push(...batch);
      }
      const inactiveIds = new Set<string>();
      const lastActive = new Map<string, Date | null>();
      for (const user of users) {
        const key = user.id.toLowerCase();
        if (user.status !== undefined && user.status !== 'active') {
          inactiveIds.add(key);
          continue;
        }
        lastActive.set(key, user.lastActiveAt);
      }
      return Object.fromEntries(
        friends
          .map((friend) =>
            friend.requesterId.toLowerCase() === userLower
              ? friend.recipientId
              : friend.requesterId,
          )
          .filter((peerId) => !inactiveIds.has(peerId.toLowerCase()))
          .map((peerId) => {
            const peerKey = peerId.toLowerCase();
            return [
              peerId,
              {
                online: online.has(peerKey),
                lastActiveAt: lastActive.get(peerKey)?.toISOString() ?? null,
              },
            ];
          }),
      );
    });
  }

  @SubscribeMessage('conversation:subscribe')
  subscribe(socket: Socket, payload: unknown) {
    return this.run(
      socket,
      payload,
      ConversationSocketDto,
      async (userId, input, connection) => {
        const id = input.conversationId.toLowerCase();
        await this.messages.authorizedEvent(userId, id, undefined, async () => {
          if (!connection.rooms.has(id) && connection.rooms.size >= 50)
            reject(429, 'ROOM_LIMIT', 'Subscription limit reached');
          connection.rooms.add(id);
          await socket.join(`conversation:${id}`);
        });
        return { conversationId: id };
      },
    );
  }

  @SubscribeMessage('conversation:unsubscribe')
  unsubscribe(socket: Socket, payload: unknown) {
    return this.run(
      socket,
      payload,
      ConversationSocketDto,
      async (_userId, input, connection) => {
        const id = input.conversationId.toLowerCase();
        connection.rooms.delete(id);
        await socket.leave(`conversation:${id}`);
        return { conversationId: id };
      },
    );
  }

  @SubscribeMessage('message:send')
  send(socket: Socket, payload: unknown) {
    return this.run(socket, payload, SendSocketDto, (userId, input) =>
      this.messages.send(userId, input.conversationId.toLowerCase(), input),
    );
  }

  @SubscribeMessage('message:sync')
  sync(socket: Socket, payload: unknown) {
    return this.run(socket, payload, SyncSocketDto, (userId, input) =>
      this.messages.history(userId, input.conversationId.toLowerCase(), input),
    );
  }

  @SubscribeMessage('message:delivered')
  delivered(socket: Socket, payload: unknown) {
    return this.acknowledge(socket, payload, false);
  }

  @SubscribeMessage('message:read')
  read(socket: Socket, payload: unknown) {
    return this.acknowledge(socket, payload, true);
  }

  private acknowledge(socket: Socket, payload: unknown, read: boolean) {
    return this.run(socket, payload, ReceiptSocketDto, (userId, input) =>
      this.messages.receipt(
        userId,
        input.conversationId.toLowerCase(),
        input.messageId.toLowerCase(),
        read,
      ),
    );
  }

  @SubscribeMessage('typing:update')
  typing(socket: Socket, payload: unknown) {
    return this.run(socket, payload, TypingSocketDto, async (userId, input) => {
      const id = input.conversationId.toLowerCase();
      await this.messages.authorizedEvent(userId, id, undefined, () => {
        this.events.publish({
          name: 'typing:update',
          conversationId: id,
          actorId: userId,
          payload: {
            conversationId: id,
            userId,
            typing: input.typing,
            expiresAt: new Date(Date.now() + 5000).toISOString(),
          },
        });
      });
      return { conversationId: id };
    });
  }

  private async runSignal<T extends object>(
    socket: Socket,
    payload: unknown,
    dto: new () => T,
    action: (
      userId: string,
      input: T,
      connection: Connection,
    ) => Promise<unknown>,
  ) {
    const connection = this.connections.get(socket.id);
    let acquired = false;
    try {
      if (!connection)
        reject(401, 'AUTH_REQUIRED', 'Connection is unauthenticated');
      if (Date.now() >= connection.expiresAt)
        reject(401, 'AUTH_REQUIRED', 'Session expired');
      if (Date.now() - connection.signalWindow >= 60000) {
        connection.signalWindow = Date.now();
        connection.signalRequests = 0;
      }
      if (++connection.signalRequests > 600 || connection.signalPending >= 32)
        reject(429, 'RATE_LIMITED', 'Too many WebRTC signaling requests');
      connection.signalPending++;
      acquired = true;
      const principal = await this.auth.authenticate(connection.token);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload))
        reject(400, 'INVALID_PAYLOAD', 'Payload must be an object');
      const input = plainToInstance(dto, payload);
      const errors = await validate(input, {
        whitelist: true,
        forbidNonWhitelisted: true,
        forbidUnknownValues: true,
      });
      if (errors.length)
        reject(400, 'INVALID_PAYLOAD', 'Payload validation failed');
      return {
        ok: true as const,
        data: await action(principal.user.id, input, connection),
      };
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === 401)
        setImmediate(() => socket.disconnect(true));
      return this.error(error);
    } finally {
      if (connection && acquired) connection.signalPending--;
    }
  }

  private emitToSocket(socketId: string, event: string, payload: unknown) {
    if (this.closing || !this.server?.sockets) return;
    const target = this.server.sockets.get(socketId);
    if (target?.connected && typeof target.emit === 'function') {
      target.emit(event, payload);
    }
  }

  private leaveWebRtcCall(callId: string, socketId: string) {
    const room = this.callPeers.get(callId);
    if (!room) return;
    let removedUserId: string | undefined;
    for (const [userId, peer] of room) {
      if (peer.socketId === socketId) {
        room.delete(userId);
        removedUserId = userId;
        break;
      }
    }
    if (!removedUserId) return;
    if (room.size === 0) {
      this.callPeers.delete(callId);
      return;
    }
    for (const peer of room.values()) {
      this.emitToSocket(peer.socketId, 'webrtc:peer-left', {
        callId,
        userId: removedUserId,
      });
    }
  }

  private leaveAllWebRtcCalls(socketId: string) {
    for (const callId of [...this.callPeers.keys()]) {
      this.leaveWebRtcCall(callId, socketId);
    }
  }

  private cleanupCallPeers(event: ChatEvent) {
    if (event.name !== 'call:updated') return;
    const payload = event.payload as
      | {
          call?: {
            id?: unknown;
            status?: unknown;
            participants?: Array<{ userId?: unknown; status?: unknown }>;
          };
        }
      | null
      | undefined;
    const call = payload?.call;
    if (
      !call ||
      typeof call.id !== 'string' ||
      typeof call.status !== 'string'
    ) {
      return;
    }
    const callId = call.id.toLowerCase();
    if (['ended', 'cancelled', 'rejected', 'missed'].includes(call.status)) {
      this.callPeers.delete(callId);
      return;
    }
    const room = this.callPeers.get(callId);
    if (!room || !Array.isArray(call.participants)) return;
    for (const participant of call.participants) {
      if (
        typeof participant?.userId === 'string' &&
        typeof participant.status === 'string' &&
        ['left', 'rejected', 'cancelled', 'missed'].includes(participant.status)
      ) {
        const peer = room.get(participant.userId.toLowerCase());
        if (peer) this.leaveWebRtcCall(callId, peer.socketId);
      }
    }
  }

  @SubscribeMessage('webrtc:join')
  webrtcJoin(socket: Socket, payload: unknown) {
    return this.runSignal(
      socket,
      payload,
      WebRtcJoinSocketDto,
      async (rawUserId, input, connection) => {
        const userId = rawUserId.toLowerCase();
        const callId = input.callId.toLowerCase();
        const call = await this.db.getRepository(Call).findOne({
          where: { id: callId },
          select: { id: true, status: true },
        });
        if (!call || !['ringing', 'active'].includes(call.status)) {
          reject(409, 'CALL_STATE_CONFLICT', 'Call is no longer active');
        }
        const participant = await this.db
          .getRepository(CallParticipant)
          .findOne({
            where: { callId, userId },
            select: { callId: true, userId: true, status: true },
          });
        if (
          !participant ||
          !['accepted', 'joined'].includes(participant.status)
        ) {
          reject(403, 'CALL_FORBIDDEN', 'Not authorized to join this call');
        }

        let room = this.callPeers.get(callId);
        if (!room) {
          room = new Map<string, CallPeerState>();
          this.callPeers.set(callId, room);
        }

        const existingPeers = [...room.values()]
          .filter((peer) => peer.userId !== userId)
          .map((peer) => ({
            userId: peer.userId,
            displayName: peer.displayName,
            audioEnabled: peer.audioEnabled,
            videoEnabled: peer.videoEnabled,
          }));

        const nextState: CallPeerState = {
          socketId: socket.id,
          userId,
          displayName: connection.displayName,
          audioEnabled: input.audioEnabled ?? true,
          videoEnabled: input.videoEnabled ?? false,
        };
        room.set(userId, nextState);

        for (const peer of room.values()) {
          if (peer.userId === userId) continue;
          this.emitToSocket(peer.socketId, 'webrtc:peer-joined', {
            callId,
            userId: nextState.userId,
            displayName: nextState.displayName,
            audioEnabled: nextState.audioEnabled,
            videoEnabled: nextState.videoEnabled,
          });
        }

        return { callId, peers: existingPeers };
      },
    );
  }

  @SubscribeMessage('webrtc:leave')
  webrtcLeave(socket: Socket, payload: unknown) {
    return this.runSignal(
      socket,
      payload,
      WebRtcLeaveSocketDto,
      async (_userId, input) => {
        const callId = input.callId.toLowerCase();
        this.leaveWebRtcCall(callId, socket.id);
        return { callId };
      },
    );
  }

  @SubscribeMessage('webrtc:media-state')
  webrtcMediaState(socket: Socket, payload: unknown) {
    return this.runSignal(
      socket,
      payload,
      WebRtcMediaStateSocketDto,
      async (rawUserId, input) => {
        const userId = rawUserId.toLowerCase();
        const callId = input.callId.toLowerCase();
        const room = this.callPeers.get(callId);
        const me = room?.get(userId);
        if (!room || !me || me.socketId !== socket.id) {
          return { callId, delivered: 0 };
        }
        me.audioEnabled = input.audioEnabled;
        me.videoEnabled = input.videoEnabled;
        let delivered = 0;
        for (const peer of room.values()) {
          if (peer.userId === userId) continue;
          this.emitToSocket(peer.socketId, 'webrtc:media-state', {
            callId,
            userId,
            audioEnabled: input.audioEnabled,
            videoEnabled: input.videoEnabled,
          });
          delivered++;
        }
        return { callId, delivered };
      },
    );
  }

  @SubscribeMessage('webrtc:signal')
  webrtcSignal(socket: Socket, payload: unknown) {
    return this.runSignal(
      socket,
      payload,
      WebRtcSignalSocketDto,
      async (rawUserId, input) => {
        const userId = rawUserId.toLowerCase();
        const callId = input.callId.toLowerCase();
        const targetUserId = input.targetUserId.toLowerCase();
        const room = this.callPeers.get(callId);
        const me = room?.get(userId);
        if (!room || !me || me.socketId !== socket.id) {
          reject(403, 'CALL_NOT_JOINED', 'Join the call before signaling');
        }
        const target = room.get(targetUserId);
        if (!target) {
          return { callId, delivered: false };
        }
        this.emitToSocket(target.socketId, 'webrtc:signal', {
          callId,
          fromUserId: userId,
          type: input.type,
          payload: input.payload,
        });
        return { callId, delivered: true };
      },
    );
  }

  private async drain() {
    if (this.draining || this.closing) return;
    this.draining = true;
    try {
      let event: ChatEvent | undefined;
      while (!this.closing && (event = this.queue.shift())) {
        const current = event;
        this.cleanupCallPeers(current);
        const normalizedConversationId = current.conversationId.toLowerCase();
        const targets = current.targetUserIds
          ? new Set(current.targetUserIds.map((item) => item.toLowerCase()))
          : undefined;
        // Inbox notifications must also reach members who have not loaded or
        // subscribed to this conversation yet. Look up active members once so
        // delivery scales with conversation size instead of all online sockets.
        const inboxEvent = current.name === 'message:created';
        let ids: string[];
        if (targets) {
          ids = [...this.connections]
            .filter(([, connection]) =>
              targets.has(connection.userId.toLowerCase()),
            )
            .map(([id]) => id);
        } else if (inboxEvent) {
          if (!this.connections.size) {
            ids = [];
          } else if (typeof this.db?.query === 'function') {
            try {
              const memberRows = await this.db.query<{ userId: string }[]>(
                `SELECT user_id AS "userId"
                 FROM conversation_member_periods
                 WHERE conversation_id = @0 AND left_at IS NULL`,
                [normalizedConversationId],
              );
              const memberIds = new Set(
                (memberRows ?? []).map((row) => row.userId.toLowerCase()),
              );
              ids = [...this.connections]
                .filter(([, connection]) =>
                  memberIds.has(connection.userId.toLowerCase()),
                )
                .map(([id]) => id);
            } catch {
              this.logger.error({ code: 'REALTIME_DELIVERY_FAILED' });
              continue;
            }
          } else {
            ids = [...this.connections.keys()];
          }
        } else {
          ids = [
            ...(this.server.adapter.rooms.get(
              `conversation:${normalizedConversationId}`,
            ) ?? []),
          ];
        }
        for (const id of ids) {
          const socket = this.server.sockets.get(id);
          const connection = this.connections.get(id);
          if (
            !socket ||
            !connection ||
            current.actorId?.toLowerCase() === connection.userId.toLowerCase()
          )
            continue;
          try {
            await this.auth.authenticate(connection.token);
            if (current.name === 'conversation:dissolved') {
              if (socket.connected) socket.emit(current.name, current.payload);
              connection.rooms.delete(normalizedConversationId);
              await socket.leave(`conversation:${normalizedConversationId}`);
              continue;
            }
            await this.messages.authorizedEvent(
              connection.userId,
              current.conversationId,
              current.messageId,
              () => {
                if (
                  socket.connected &&
                  (targets ||
                    inboxEvent ||
                    connection.rooms.has(normalizedConversationId))
                )
                  socket.emit(current.name, current.payload);
              },
              current.actorId,
              current.name === 'message:deleted',
            );
          } catch (error) {
            if (error instanceof HttpException && error.getStatus() === 401)
              socket.disconnect(true);
            else if (
              error instanceof HttpException &&
              error.getStatus() === 404
            ) {
              // Rejoined users may lack access to just a historical message
              // (MESSAGE_NOT_FOUND), whereas CONVERSATION_NOT_FOUND means the
              // user is no longer an active member and must leave the room.
              const body = error.getResponse();
              const code =
                typeof body === 'object' && body !== null && 'code' in body
                  ? String((body as { code: unknown }).code)
                  : undefined;
              if (!current.messageId || code === 'CONVERSATION_NOT_FOUND') {
                connection.rooms.delete(normalizedConversationId);
                await socket.leave(`conversation:${normalizedConversationId}`);
              }
            } else this.logger.error({ code: 'REALTIME_DELIVERY_FAILED' });
          }
        }
      }
    } finally {
      this.draining = false;
    }
  }

  private checking = false;
  private revalidatePending = false;
  private async revalidate() {
    if (this.closing) return;
    if (this.checking) {
      this.revalidatePending = true;
      return;
    }
    this.checking = true;
    try {
      for (const [id, connection] of this.connections) {
        if (this.closing) break;
        const socket = this.server.sockets.get(id);
        if (!socket) continue;
        if (Date.now() >= connection.expiresAt) {
          socket.disconnect(true);
          continue;
        }
        try {
          const principal = await this.auth.authenticate(connection.token);
          connection.role = principal.user.role;
        } catch (error) {
          if (error instanceof HttpException && error.getStatus() === 401)
            socket.disconnect(true);
          else this.logger.error({ code: 'REALTIME_SESSION_CHECK_FAILED' });
        }
      }
    } finally {
      this.checking = false;
      if (this.revalidatePending && !this.closing) {
        this.revalidatePending = false;
        void this.revalidate();
      }
    }
  }

  async onModuleDestroy() {
    this.closing = true;
    this.revalidatePending = false;
    if (this.sweep) clearInterval(this.sweep);
    this.events.close();
    this.queue.length = 0;
    this.server?.disconnectSockets(true);
    this.connections.clear();
    this.callPeers.clear();
    await this.deliveryTask;
  }
}
