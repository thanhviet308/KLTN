import {
  HttpException,
  Inject,
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { writeNotification } from '../notifications/notification-writer';
import { DataSource, IsNull } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { pageResult } from '../../common/page.dto';
import type { PageDto } from '../../common/page.dto';
import { Call } from '../database/entities/call.entity';
import { CallParticipant } from '../database/entities/call-participant.entity';
import { ConversationMember } from '../database/entities/conversation-member.entity';
import { ConversationMemberPeriod } from '../database/entities/conversation-member-period.entity';
import { Conversation } from '../database/entities/conversation.entity';
import { Friendship } from '../database/entities/friendship.entity';
import { MessageRequest } from '../database/entities/message-request.entity';
import { Message } from '../database/entities/message.entity';
import type { CreateCallDto } from './calls.dto';
import { RealtimeEvents } from '../realtime/realtime-events.module';
import { ConfigService } from '@nestjs/config';
import type { Environment } from '../../config/environment';

const DEFAULT_STUN_URLS = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
];

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const RING_TTL_MS = 45_000;
const CALL_SWEEP_INTERVAL_MS = 30_000;
const STALE_ACTIVE_CALL_HOURS = 12;

function fail(status: number, code: string, message: string): never {
  throw new HttpException({ code, message }, status);
}

function monotonicCallTime(
  call: Call,
  participant?: CallParticipant,
  reference = new Date(),
) {
  return new Date(
    Math.max(
      reference.getTime(),
      call.createdAt.getTime(),
      call.startedAt?.getTime() ?? 0,
      participant?.invitedAt.getTime() ?? 0,
      participant?.joinedAt?.getTime() ?? 0,
    ),
  );
}

@Injectable()
export class CallsService implements OnModuleInit, OnModuleDestroy {
  private sweepTimer?: ReturnType<typeof setInterval>;
  private sweeping = false;

  constructor(
    @Inject(DataSource) private readonly db: DataSource,
    @Inject(RealtimeEvents) private readonly events: RealtimeEvents,
    @Inject(ConfigService)
    private readonly config: ConfigService<Environment, true>,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT) {
      return;
    }
    this.sweepTimer = setInterval(() => {
      void this.sweepOverdueCalls().catch(() => {});
    }, CALL_SWEEP_INTERVAL_MS);
    this.sweepTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = undefined;
    }
  }

  async sweepOverdueCalls() {
    if (
      this.sweeping ||
      typeof this.db?.query !== 'function' ||
      typeof this.db?.transaction !== 'function'
    ) {
      return;
    }
    this.sweeping = true;
    try {
      const overdueRinging: { id: string }[] = await this.db.query(
        `SELECT TOP (50) id
         FROM calls
         WHERE status = 'ringing' AND ring_expires_at <= SYSDATETIMEOFFSET()`,
      );
      for (const row of overdueRinging) {
        const outcome = await this.db
          .transaction(async (manager) => {
            const call = await manager.getRepository(Call).findOne({
              where: { id: row.id },
              lock: { mode: 'pessimistic_write' },
            });
            if (!call) return null;
            const wasRinging = call.status === 'ringing';
            const message = await this.expire(manager, call);
            if (!wasRinging || call.status !== 'missed') return null;
            return { result: await this.result(manager, call), message };
          })
          .catch(() => null);
        if (outcome) {
          this.publish('call:updated', '', outcome.result, outcome.message);
        }
      }

      const staleActive: { id: string }[] = await this.db.query(
        `SELECT TOP (50) c.id
         FROM calls c
         WHERE c.status = 'active'
           AND (
             COALESCE(c.started_at, c.created_at) <= DATEADD(hour, -@0, SYSDATETIMEOFFSET())
             OR (
               c.updated_at <= DATEADD(minute, -2, SYSDATETIMEOFFSET())
               AND NOT EXISTS (
                 SELECT 1 FROM call_participants cp
                 WHERE cp.call_id = c.id AND cp.status = 'joined'
               )
             )
           )`,
        [STALE_ACTIVE_CALL_HOURS],
      );
      const staleCutoffMs =
        Date.now() - STALE_ACTIVE_CALL_HOURS * 60 * 60 * 1000;
      for (const row of staleActive) {
        const outcome = await this.db
          .transaction(async (manager) => {
            const call = await manager.getRepository(Call).findOne({
              where: { id: row.id },
              lock: { mode: 'pessimistic_write' },
            });
            if (!call || call.status !== 'active') return null;
            const refMs = (call.startedAt ?? call.createdAt).getTime();
            const joined = await manager.getRepository(CallParticipant).count({
              where: { callId: call.id, status: 'joined' },
            });
            if (refMs > staleCutoffMs && joined > 0) return null;
            const message = await this.finish(
              manager,
              call,
              monotonicCallTime(call),
            );
            return { result: await this.result(manager, call), message };
          })
          .catch(() => null);
        if (outcome) {
          this.publish('call:updated', '', outcome.result, outcome.message);
        }
      }
    } finally {
      this.sweeping = false;
    }
  }

  private publish(
    name: 'call:incoming' | 'call:updated',
    actorId: string,
    result: { call: ReturnType<CallsService['view']> },
    message?: ReturnType<CallsService['messageView']>,
  ) {
    const actorLower = actorId.toLowerCase();
    this.events.publish({
      name,
      actorId: actorId || undefined,
      conversationId: result.call.conversationId,
      targetUserIds: result.call.participants
        .map((participant) => participant.userId)
        .filter((userId) => !actorLower || userId.toLowerCase() !== actorLower),
      payload: result,
    });
    if (message) this.publishMessage(message);
    return result;
  }

  private messageView(message: Message) {
    return {
      id: message.id,
      conversationId: message.conversationId,
      senderId: message.senderId,
      clientMessageId: message.clientMessageId,
      sequence: message.sequence,
      type: message.type,
      body: message.body,
      content: message.content,
      createdAt: message.createdAt,
      editedAt: message.editedAt,
      deletedAt: message.deletedAt,
    };
  }

  private publishMessage(message: ReturnType<CallsService['messageView']>) {
    this.events.publish({
      name: 'message:created',
      conversationId: message.conversationId,
      messageId: message.id,
      payload: message,
    });
  }

  private async createHistoryMessage(manager: EntityManager, call: Call) {
    if (!['ended', 'rejected', 'missed', 'cancelled'].includes(call.status))
      return undefined;
    const callStatus = call.status as
      'ended' | 'rejected' | 'missed' | 'cancelled';
    const messages = manager.getRepository(Message);
    const existing = await messages.findOneBy({
      senderId: call.initiatorId,
      clientMessageId: call.id,
    });
    if (existing) return undefined;
    const rows: { last_message_sequence: string }[] = await manager.query(
      `UPDATE conversations
       SET last_message_sequence = last_message_sequence + 1,
           updated_at = SYSDATETIMEOFFSET()
       OUTPUT CAST(INSERTED.last_message_sequence AS NVARCHAR(30)) AS last_message_sequence
       WHERE id = @0`,
      [call.conversationId],
    );
    const sequence = rows[0]?.last_message_sequence;
    if (!sequence)
      fail(404, 'CONVERSATION_NOT_FOUND', 'Conversation was not found');
    const durationSeconds = call.startedAt
      ? Math.max(
          0,
          Math.floor(
            ((call.endedAt ?? new Date()).getTime() -
              call.startedAt.getTime()) /
              1000,
          ),
        )
      : 0;
    const message = await messages.save({
      conversationId: call.conversationId,
      senderId: call.initiatorId,
      clientMessageId: call.id,
      sequence,
      type: 'call',
      body: null,
      content: {
        callId: call.id,
        callType: call.type,
        callStatus,
        durationSeconds,
      },
    });
    return this.messageView(message);
  }

  private view(call: Call, participants: CallParticipant[]) {
    return {
      id: call.id,
      conversationId: call.conversationId,
      initiatorId: call.initiatorId,
      type: call.type,
      status: call.status,
      ringExpiresAt: call.ringExpiresAt,
      startedAt: call.startedAt,
      endedAt: call.endedAt,
      createdAt: call.createdAt,
      updatedAt: call.updatedAt,
      participants: participants.map((participant) => ({
        userId: participant.userId,
        status: participant.status,
        invitedAt: participant.invitedAt,
        joinedAt: participant.joinedAt,
        leftAt: participant.leftAt,
      })),
    };
  }

  private async participants(manager: EntityManager, callId: string) {
    return manager.getRepository(CallParticipant).find({
      where: { callId },
      order: { userId: 'ASC' },
    });
  }

  private async expire(manager: EntityManager, call: Call, now = new Date()) {
    if (call.status !== 'ringing' || call.ringExpiresAt > now) return undefined;
    call.status = 'missed';
    call.endedAt = monotonicCallTime(call, undefined, now);
    await manager.getRepository(Call).save(call);
    await manager
      .getRepository(CallParticipant)
      .createQueryBuilder()
      .update()
      .set({
        status: () =>
          "CASE WHEN status = 'invited' THEN 'missed' ELSE 'cancelled' END",
      })
      .where('call_id = :callId', { callId: call.id })
      .andWhere("status IN ('invited', 'accepted')")
      .execute();
    for (const participant of await this.participants(manager, call.id)) {
      if (
        participant.status !== 'missed' ||
        participant.userId.toLowerCase() === call.initiatorId.toLowerCase()
      )
        continue;
      await writeNotification(
        manager,
        participant.userId,
        'call',
        {
          title:
            call.type === 'video'
              ? 'Bạn có cuộc gọi video nhỡ'
              : 'Bạn có cuộc gọi thoại nhỡ',
          conversationId: call.conversationId,
          callId: call.id,
          callerId: call.initiatorId,
          actorId: call.initiatorId,
        },
        `missed_call:${call.id}`,
      );
    }
    return this.createHistoryMessage(manager, call);
  }

  private async lockedCall(
    manager: EntityManager,
    id: string,
    actorId: string,
  ) {
    const call = await manager.getRepository(Call).findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!call) fail(404, 'CALL_NOT_FOUND', 'Call was not found');
    const participant = await manager.getRepository(CallParticipant).findOne({
      where: { callId: id, userId: actorId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!participant) fail(404, 'CALL_NOT_FOUND', 'Call was not found');
    const wasRinging = call.status === 'ringing';
    const message = await this.expire(manager, call);
    return {
      call,
      participant,
      message,
      expired: wasRinging && call.status === 'missed',
    };
  }

  private async result(manager: EntityManager, call: Call) {
    return { call: this.view(call, await this.participants(manager, call.id)) };
  }

  async create(actorId: string, conversationId: string, input: CreateCallDto) {
    const result = await this.db.transaction(async (manager) => {
      const requestId = input.clientRequestId.toLowerCase();
      await manager.query(
        "EXEC sp_getapplock @Resource = @0, @LockMode = 'Exclusive', @LockOwner = 'Transaction'",
        [`call:create:${actorId}:${requestId}`],
      );
      const calls = manager.getRepository(Call);
      const duplicate = await calls.findOne({
        where: { initiatorId: actorId, clientRequestId: requestId },
        lock: { mode: 'pessimistic_write' },
      });
      if (duplicate) {
        if (
          duplicate.conversationId !== conversationId ||
          duplicate.type !== input.type
        )
          fail(
            409,
            'IDEMPOTENCY_CONFLICT',
            'Request ID was already used for a different payload',
          );
        const wasRinging = duplicate.status === 'ringing';
        const message = await this.expire(manager, duplicate);
        return {
          result: await this.result(manager, duplicate),
          roomName: duplicate.roomName,
          callType: duplicate.type,
          created: false,
          expired: wasRinging && duplicate.status === 'missed',
          message,
          expiredOpen: undefined,
        };
      }

      // The partial unique index is the final guard. This lock also serializes
      // two different request IDs while no open call row exists yet.
      await manager.query(
        "EXEC sp_getapplock @Resource = @0, @LockMode = 'Exclusive', @LockOwner = 'Transaction'",
        [`call:conversation:${conversationId}`],
      );

      const membership = await manager
        .getRepository(ConversationMemberPeriod)
        .findOne({
          where: { conversationId, userId: actorId, leftAt: IsNull() },
          lock: { mode: 'pessimistic_read' },
        });
      if (!membership)
        fail(404, 'CONVERSATION_NOT_FOUND', 'Conversation was not found');

      const conversation = await manager.getRepository(Conversation).findOne({
        where: { id: conversationId, deletedAt: IsNull() },
        lock: { mode: 'pessimistic_read' },
      });
      if (!conversation)
        fail(404, 'CONVERSATION_NOT_FOUND', 'Conversation was not found');
      if (conversation.type === 'self')
        fail(400, 'CLOUD_CALL_FORBIDDEN', 'Cannot call personal Cloud');
      if (conversation.type === 'direct') {
        const friendship = await manager.getRepository(Friendship).findOneBy({
          pairLowId: conversation.directUserLowId!,
          pairHighId: conversation.directUserHighId!,
          status: 'accepted',
        });
        const acceptedRequest = friendship
          ? null
          : await manager.getRepository(MessageRequest).findOneBy({
              pairLowId: conversation.directUserLowId!,
              pairHighId: conversation.directUserHighId!,
              status: 'accepted',
            });
        if (!friendship && !acceptedRequest)
          fail(
            403,
            'MESSAGING_PERMISSION_REQUIRED',
            'Friendship or an accepted message request is required to start a call',
          );
      }

      const open = await calls
        .createQueryBuilder('call')
        .where('call.conversationId = :conversationId', { conversationId })
        .andWhere("call.status IN ('ringing', 'active')")
        .setLock('pessimistic_write')
        .getOne();
      let expiredOpen:
        | {
            result: { call: ReturnType<CallsService['view']> };
            message?: ReturnType<CallsService['messageView']>;
          }
        | undefined;
      if (open) {
        const wasOpenRinging = open.status === 'ringing';
        const expiredOpenMessage = await this.expire(manager, open);
        if (open.status === 'ringing' || open.status === 'active')
          fail(
            409,
            'CALL_ALREADY_OPEN',
            'Conversation already has an open call',
          );
        if (wasOpenRinging && open.status === 'missed') {
          expiredOpen = {
            result: await this.result(manager, open),
            message: expiredOpenMessage,
          };
        }
      }

      const members = await manager
        .getRepository(ConversationMember)
        .createQueryBuilder('member')
        .innerJoin('member.user', 'user', "user.status = 'active'")
        .innerJoin(
          ConversationMemberPeriod,
          'period',
          'period.conversationId = member.conversationId AND period.userId = member.userId AND period.leftAt IS NULL',
        )
        .where('member.conversationId = :conversationId', { conversationId })
        .orderBy('member.userId', 'ASC')
        .setLock('pessimistic_read')
        .getMany();
      if (members.length < 2)
        fail(409, 'CALL_NO_RECIPIENTS', 'Call requires another active member');

      if (typeof manager.query === 'function') {
        const checkUserIds =
          conversation.type === 'direct'
            ? members.map((m) => m.userId)
            : [actorId];
        const busyRows: { userId: string }[] = await manager.query(
          `SELECT TOP 1 cp.user_id AS "userId"
           FROM call_participants cp
           JOIN calls c ON c.id = cp.call_id
           WHERE cp.user_id IN (${checkUserIds.map((_, i) => `@${i}`).join(', ')})
             AND cp.status IN ('accepted', 'joined')
             AND (
               c.status = 'active'
               OR (c.status = 'ringing' AND c.ring_expires_at > SYSDATETIMEOFFSET())
             )`,
          checkUserIds,
        );
        if (busyRows.length > 0) {
          const callerBusy =
            busyRows[0]!.userId.toLowerCase() === actorId.toLowerCase();
          fail(
            409,
            'USER_BUSY',
            callerBusy
              ? 'Bạn đang tham gia một cuộc gọi khác.'
              : 'Người nhận hiện đang bận trong một cuộc gọi khác.',
          );
        }
      }

      const now = new Date();
      const call = await calls.save({
        clientRequestId: requestId,
        conversationId,
        initiatorId: actorId,
        roomName: `call_${randomUUID()}`,
        type: input.type,
        summaryEnabled: false,
        summaryRecorderId: null,
        status: 'ringing',
        ringExpiresAt: new Date(now.getTime() + RING_TTL_MS),
        startedAt: null,
        endedAt: null,
      });
      await manager.getRepository(CallParticipant).insert(
        members.map((member) => ({
          callId: call.id,
          conversationId,
          userId: member.userId,
          status:
            member.userId.toLowerCase() === actorId.toLowerCase()
              ? 'accepted'
              : 'invited',
        })),
      );
      return {
        result: await this.result(manager, call),
        roomName: call.roomName,
        callType: call.type,
        created: true,
        expired: false,
        message: undefined,
        expiredOpen,
      };
    });
    if (result.expiredOpen) {
      this.publish(
        'call:updated',
        '',
        result.expiredOpen.result,
        result.expiredOpen.message,
      );
    }
    if (result.created) {
      const published = this.publish('call:incoming', actorId, result.result);
      const media = this.issueMediaConfig(
        result.result.call.id,
        result.roomName,
        result.callType,
      );
      return { ...published, media };
    }
    if (result.expired || result.message)
      return this.publish('call:updated', '', result.result, result.message);
    return result.result;
  }

  async get(actorId: string, id: string) {
    const value = await this.db.transaction(async (manager) => {
      const { call, message, expired } = await this.lockedCall(
        manager,
        id,
        actorId,
      );
      return { result: await this.result(manager, call), message, expired };
    });
    if (value.expired || value.message) {
      this.publish('call:updated', '', value.result, value.message);
    }
    return value.result;
  }

  private buildIceServers(): IceServerConfig[] {
    const rawStun = this.config.get('WEBRTC_STUN_URLS', { infer: true });
    const stunUrls = rawStun
      ? rawStun
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      : DEFAULT_STUN_URLS;
    const servers: IceServerConfig[] = [];
    if (stunUrls.length) {
      servers.push({ urls: stunUrls });
    }
    const rawTurn = this.config.get('WEBRTC_TURN_URLS', { infer: true });
    const turnUrls = rawTurn
      ? rawTurn
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      : [];
    if (turnUrls.length) {
      const username = this.config.get('WEBRTC_TURN_USERNAME', { infer: true });
      const credential = this.config.get('WEBRTC_TURN_CREDENTIAL', {
        infer: true,
      });
      servers.push({
        urls: turnUrls,
        ...(username && credential ? { username, credential } : {}),
      });
    }
    return servers;
  }

  private issueMediaConfig(
    callId: string,
    roomName: string,
    callType: 'audio' | 'video',
  ) {
    const ttlSeconds = 10 * 60;
    return {
      callId,
      roomName,
      callType,
      iceServers: this.buildIceServers(),
      expiresAt: new Date(Date.now() + ttlSeconds * 1000),
    };
  }

  async token(actorId: string, id: string) {
    const authorization = await this.db.transaction(async (manager) => {
      const { call, participant, message, expired } = await this.lockedCall(
        manager,
        id,
        actorId,
      );
      if (expired) {
        return {
          expired: true as const,
          result: await this.result(manager, call),
          message,
        };
      }
      if (!['ringing', 'active'].includes(call.status))
        fail(409, 'CALL_STATE_CONFLICT', 'Call is no longer active');
      if (!['accepted', 'joined'].includes(participant.status))
        fail(409, 'CALL_NOT_ACCEPTED', 'Accept the call before joining media');
      return {
        expired: false as const,
        id: call.id,
        roomName: call.roomName,
        type: call.type,
      };
    });

    if (authorization.expired) {
      this.publish(
        'call:updated',
        '',
        authorization.result,
        authorization.message,
      );
      fail(409, 'CALL_STATE_CONFLICT', 'Call is no longer active');
    }

    return this.issueMediaConfig(
      authorization.id,
      authorization.roomName,
      authorization.type,
    );
  }

  async list(actorId: string, input: PageDto) {
    const value = await this.db.transaction(async (manager) => {
      const query = manager
        .getRepository(Call)
        .createQueryBuilder('call')
        .innerJoin(
          CallParticipant,
          'mine',
          'mine.callId = call.id AND mine.userId = :actorId',
          {
            actorId,
          },
        )
        .andWhere(
          "EXISTS (SELECT 1 FROM users u WHERE u.id=call.initiator_id AND u.status='active')",
        )
        .orderBy('call.createdAt', 'DESC')
        .addOrderBy('call.id', 'DESC')
        .setLock('pessimistic_write')
        .take(input.limit + 1);
      if (input.cursor) {
        const cursor = await manager.getRepository(CallParticipant).findOneBy({
          callId: input.cursor.toLowerCase(),
          userId: actorId,
        });
        const cursorCall = cursor
          ? await manager
              .getRepository(Call)
              .findOneBy({ id: input.cursor.toLowerCase() })
          : null;
        if (!cursor || !cursorCall)
          fail(400, 'CURSOR_INVALID', 'Cursor is invalid');
        query.andWhere(
          '(call.createdAt < :cursorCreatedAt OR (call.createdAt = :cursorCreatedAt AND call.id < :cursor))',
          {
            cursorCreatedAt: cursorCall.createdAt,
            cursor: input.cursor.toLowerCase(),
          },
        );
      }
      const rows = await query.getMany();
      const expiredCalls: {
        call: Call;
        message?: ReturnType<CallsService['messageView']>;
      }[] = [];
      for (const call of rows) {
        const wasRinging = call.status === 'ringing';
        const message = await this.expire(manager, call);
        if ((wasRinging && call.status === 'missed') || message) {
          expiredCalls.push({ call, message });
        }
      }
      const participantRows = rows.length
        ? await manager
            .getRepository(CallParticipant)
            .createQueryBuilder('participant')
            .where('participant.callId IN (:...ids)', {
              ids: rows.map((call) => call.id),
            })
            .orderBy('participant.userId', 'ASC')
            .getMany()
        : [];
      const byCall = new Map<string, CallParticipant[]>();
      for (const participant of participantRows) {
        const values = byCall.get(participant.callId) ?? [];
        values.push(participant);
        byCall.set(participant.callId, values);
      }
      const expiredEvents = expiredCalls.map(({ call, message }) => ({
        result: { call: this.view(call, byCall.get(call.id) ?? []) },
        message,
      }));
      return {
        page: pageResult(
          rows.map((call) => this.view(call, byCall.get(call.id) ?? [])),
          input.limit,
        ),
        expiredEvents,
      };
    });
    for (const entry of value.expiredEvents) {
      this.publish('call:updated', '', entry.result, entry.message);
    }
    return value.page;
  }

  async accept(actorId: string, id: string) {
    const value = await this.db.transaction(async (manager) => {
      const { call, participant, message, expired } = await this.lockedCall(
        manager,
        id,
        actorId,
      );
      if (expired) {
        return {
          expired: true as const,
          result: await this.result(manager, call),
          message,
        };
      }
      if (participant.status === 'joined')
        return {
          expired: false as const,
          result: await this.result(manager, call),
          roomName: call.roomName,
          callType: call.type,
        };
      const isInitiator =
        actorId.toLowerCase() === call.initiatorId.toLowerCase();
      if (call.status === 'ringing' && isInitiator) {
        fail(
          409,
          'CALL_STATE_CONFLICT',
          'Initiator cannot accept a ringing call before another participant answers',
        );
      }
      const canAccept =
        (call.status === 'ringing' && participant.status === 'invited') ||
        (call.status === 'active' &&
          ['invited', 'accepted', 'left', 'rejected'].includes(
            participant.status,
          ));
      if (!canAccept)
        fail(409, 'CALL_STATE_CONFLICT', 'Call can no longer be accepted');
      let initiatorBusyElsewhere = false;
      if (typeof manager.query === 'function') {
        const busyRows: { id: string }[] = await manager.query(
          `SELECT TOP 1 c.id
           FROM call_participants cp
           JOIN calls c ON c.id = cp.call_id
           WHERE cp.user_id = @0
             AND cp.call_id <> @1
             AND (
               (cp.status = 'joined' AND c.status = 'active')
               OR (cp.status = 'accepted' AND c.status = 'ringing' AND c.ring_expires_at > SYSDATETIMEOFFSET())
             )`,
          [actorId, id],
        );
        if (busyRows.length > 0) {
          fail(
            409,
            'USER_BUSY',
            'Bạn đang trong một cuộc gọi khác, vui lòng kết thúc trước khi nhận cuộc gọi mới.',
          );
        }
        if (!isInitiator) {
          const initiatorBusyRows: { id: string }[] = await manager.query(
            `SELECT TOP 1 c.id
             FROM call_participants cp
             JOIN calls c ON c.id = cp.call_id
             WHERE cp.user_id = @0
               AND cp.call_id <> @1
               AND cp.status = 'joined'
               AND c.status = 'active'`,
            [call.initiatorId, id],
          );
          initiatorBusyElsewhere = initiatorBusyRows.length > 0;
          if (initiatorBusyElsewhere && call.status === 'ringing') {
            fail(
              409,
              'USER_BUSY',
              'Người gọi hiện đang bận trong một cuộc gọi khác.',
            );
          }
        }
      }
      const now = monotonicCallTime(call, participant);
      if (call.status === 'ringing') {
        call.status = 'active';
        call.startedAt = now;
        await manager.getRepository(Call).save(call);
      }
      await manager.getRepository(CallParticipant).update(
        { callId: id, userId: actorId },
        {
          status: 'joined',
          joinedAt: () =>
            'CASE WHEN SYSDATETIMEOFFSET() > invited_at THEN SYSDATETIMEOFFSET() ELSE invited_at END',
          leftAt: null,
        },
      );
      if (!isInitiator && !initiatorBusyElsewhere)
        await manager.getRepository(CallParticipant).update(
          { callId: id, userId: call.initiatorId, status: 'accepted' },
          {
            status: 'joined',
            joinedAt: () =>
              'CASE WHEN SYSDATETIMEOFFSET() > invited_at THEN SYSDATETIMEOFFSET() ELSE invited_at END',
          },
        );
      return {
        expired: false as const,
        result: await this.result(manager, call),
        roomName: call.roomName,
        callType: call.type,
      };
    });
    if (value.expired) {
      this.publish('call:updated', '', value.result, value.message);
      fail(409, 'CALL_STATE_CONFLICT', 'Call can no longer be accepted');
    }
    const published = this.publish('call:updated', actorId, value.result);
    const media = this.issueMediaConfig(
      value.result.call.id,
      value.roomName,
      value.callType,
    );
    return { ...published, media };
  }

  async reject(actorId: string, id: string) {
    const result = await this.db.transaction(async (manager) => {
      const {
        call,
        participant,
        message: expiredMessage,
        expired,
      } = await this.lockedCall(manager, id, actorId);
      if (expired) {
        return {
          result: await this.result(manager, call),
          message: expiredMessage,
          expired: true,
        };
      }
      if (
        participant.status === 'rejected' ||
        participant.status === 'cancelled'
      )
        return {
          result: await this.result(manager, call),
          message: expiredMessage,
          expired: false,
        };
      if (
        !['ringing', 'active'].includes(call.status) ||
        !['invited', 'accepted'].includes(participant.status)
      )
        fail(409, 'CALL_STATE_CONFLICT', 'Call can no longer be rejected');
      const participants = manager.getRepository(CallParticipant);
      if (actorId.toLowerCase() === call.initiatorId.toLowerCase()) {
        const now = monotonicCallTime(call);
        call.status = 'cancelled';
        call.endedAt = now;
        await manager.getRepository(Call).save(call);
        await participants
          .createQueryBuilder()
          .update()
          .set({ status: 'cancelled' })
          .where('call_id = :id', { id })
          .andWhere("status IN ('invited', 'accepted')")
          .execute();
      } else {
        participant.status = 'rejected';
        await participants.save(participant);
        const remaining = await participants.count({
          where: { callId: id, status: 'invited' },
        });
        if (remaining === 0 && call.status === 'ringing') {
          const now = monotonicCallTime(call);
          call.status = 'rejected';
          call.endedAt = now;
          await manager.getRepository(Call).save(call);
          await participants.update(
            { callId: id, userId: call.initiatorId, status: 'accepted' },
            { status: 'cancelled' },
          );
        }
      }
      return {
        result: await this.result(manager, call),
        message:
          expiredMessage ?? (await this.createHistoryMessage(manager, call)),
        expired: false,
      };
    });
    return this.publish(
      'call:updated',
      result.expired ? '' : actorId,
      result.result,
      result.message,
    );
  }

  async leave(actorId: string, id: string) {
    const result = await this.db.transaction(async (manager) => {
      const {
        call,
        participant,
        message: expiredMessage,
        expired,
      } = await this.lockedCall(manager, id, actorId);
      if (expired) {
        return {
          expired: true as const,
          result: await this.result(manager, call),
          message: expiredMessage,
        };
      }
      if (participant.status === 'left')
        return {
          expired: false as const,
          result: await this.result(manager, call),
          message: expiredMessage,
        };
      if (call.status !== 'active' || participant.status !== 'joined')
        fail(
          409,
          'CALL_STATE_CONFLICT',
          'Participant is not in an active call',
        );
      const now = monotonicCallTime(call, participant);
      participant.status = 'left';
      participant.leftAt = now;
      await manager.getRepository(CallParticipant).save(participant);
      const conversation = await manager.getRepository(Conversation).findOne({
        where: { id: call.conversationId },
        select: { id: true, type: true },
      });
      if (!conversation)
        fail(404, 'CONVERSATION_NOT_FOUND', 'Conversation was not found');
      if (conversation.type === 'direct') {
        const message = await this.finish(manager, call, now);
        return {
          expired: false as const,
          result: await this.result(manager, call),
          message: expiredMessage ?? message,
        };
      }
      const joined = await manager.getRepository(CallParticipant).count({
        where: { callId: id, status: 'joined' },
      });
      const message =
        joined === 0 ? await this.finish(manager, call, now) : undefined;
      return {
        expired: false as const,
        result: await this.result(manager, call),
        message: expiredMessage ?? message,
      };
    });
    if (result.expired) {
      this.publish('call:updated', '', result.result, result.message);
      fail(409, 'CALL_STATE_CONFLICT', 'Participant is not in an active call');
    }
    return this.publish('call:updated', actorId, result.result, result.message);
  }

  async end(actorId: string, id: string) {
    const result = await this.db.transaction(async (manager) => {
      const {
        call,
        message: expiredMessage,
        expired,
      } = await this.lockedCall(manager, id, actorId);
      if (['ended', 'cancelled', 'rejected', 'missed'].includes(call.status))
        return {
          result: await this.result(manager, call),
          message: expiredMessage,
          expired,
        };
      if (actorId.toLowerCase() !== call.initiatorId.toLowerCase())
        fail(403, 'CALL_FORBIDDEN', 'Only the initiator can end the call');
      if (call.status === 'ringing') {
        call.status = 'cancelled';
        call.endedAt = monotonicCallTime(call);
        await manager.getRepository(Call).save(call);
        await manager
          .getRepository(CallParticipant)
          .createQueryBuilder()
          .update()
          .set({ status: 'cancelled' })
          .where('call_id = :id', { id })
          .andWhere("status IN ('invited', 'accepted')")
          .execute();
      } else if (call.status === 'active') {
        const message = await this.finish(
          manager,
          call,
          monotonicCallTime(call),
        );
        return {
          result: await this.result(manager, call),
          message: expiredMessage ?? message,
          expired: false,
        };
      } else fail(409, 'CALL_STATE_CONFLICT', 'Call can no longer be ended');
      return {
        result: await this.result(manager, call),
        message:
          expiredMessage ?? (await this.createHistoryMessage(manager, call)),
        expired: false,
      };
    });
    return this.publish(
      'call:updated',
      result.expired ? '' : actorId,
      result.result,
      result.message,
    );
  }

  private async finish(manager: EntityManager, call: Call, now: Date) {
    call.status = 'ended';
    call.endedAt = now;
    await manager.getRepository(Call).save(call);
    await manager
      .getRepository(CallParticipant)
      .createQueryBuilder()
      .update()
      .set({
        status: () =>
          "CASE WHEN status = 'joined' THEN 'left' ELSE 'cancelled' END",
        leftAt: () =>
          "CASE WHEN status = 'joined' THEN (CASE WHEN SYSDATETIMEOFFSET() > joined_at THEN SYSDATETIMEOFFSET() ELSE joined_at END) ELSE left_at END",
      })
      .where('call_id = :id', { id: call.id })
      .andWhere("status IN ('joined', 'invited', 'accepted')")
      .execute();
    return this.createHistoryMessage(manager, call);
  }
}
