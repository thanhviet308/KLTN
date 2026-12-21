import {
  attachmentUsage,
  cloudAccess,
  CHAT_LIMIT_BYTES,
} from '../conversations/cloud-storage';
import { HttpException, Inject, Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { EntityManager, SelectQueryBuilder } from 'typeorm';
import { ConversationsService } from '../conversations/conversations.service';
import { Conversation } from '../database/entities/conversation.entity';
import { ConversationMember } from '../database/entities/conversation-member.entity';
import { Attachment } from '../database/entities/attachment.entity';
import { Message } from '../database/entities/message.entity';
import { MessageReceipt } from '../database/entities/message-receipt.entity';
import { Friendship } from '../database/entities/friendship.entity';
import { MessageRequest } from '../database/entities/message-request.entity';
import { User } from '../database/entities/user.entity';
import type {
  EditMessageDto,
  MessageHistoryDto,
  SendMessageDto,
} from './messages.dto';
import type { PageDto } from '../../common/page.dto';
import { pageResult } from '../../common/page.dto';
import { RealtimeEvents } from '../realtime/realtime-events.module';
import { MessageRateLimit } from './message-rate-limit';
import { SpamDetectionService } from './spam-detection.service';
import { analyzeMessageScamRisk } from './scam-shield';
import { AiProviderService } from '../ai/ai-provider.service';
import { writeNotification } from '../notifications/notification-writer';
import {
  activeBusinessTier,
  maxFileBytesForTier,
} from '../business/business-access';
import {
  claimAiReceptionistSlot,
  claimAutoReplyCooldown,
  composeBusinessReceptionistReply,
  loadAutoReplyConfig,
  shouldTriggerAutoReply,
} from '../business/business-auto-reply';

const MAX_SEQUENCE = 9223372036854775807n;
const LEGACY_QUOTE_PATTERN =
  /^> [^:\n]{1,100}: ?(?:[^\n]*(?:\n> [^\n]*)*)\n\n([\s\S]+)$/;
const GAME_INVITE_PATTERN =
  /^🎮\s*\[GAME_INVITE:[a-z0-9_]+(?::[a-f0-9-]+)?\]\s*(.*)$/i;

function fail(status: number, code: string, message: string): never {
  throw new HttpException({ code, message }, status);
}

function buildReplyExcerpt(
  target: Message,
): NonNullable<NonNullable<Message['content']>['replyTo']> {
  if (target.deletedAt) {
    return {
      messageId: target.id,
      senderId: target.senderId,
      type: 'deleted',
      excerpt: 'Tin nhắn đã thu hồi',
    };
  }
  let text = '';
  if (target.type === 'text') {
    const raw = (target.editedBody ?? target.body ?? '').trim();
    const legacy = LEGACY_QUOTE_PATTERN.exec(raw);
    const unwrapped = legacy ? legacy[1]!.trim() : raw;
    const invite = GAME_INVITE_PATTERN.exec(unwrapped);
    text = invite ? `🎮 ${invite[1] || 'Lời mời chơi trò chơi'}` : unwrapped;
  } else if (target.type === 'voice') {
    text = 'Tin nhắn thoại';
  } else if (target.type === 'image') {
    text = 'Ảnh';
  } else if (target.type === 'location') {
    text = 'Vị trí được chia sẻ';
  } else if (target.type === 'file') {
    text = target.content?.fileName ?? 'Tệp đính kèm';
  } else if (target.type === 'call') {
    const video = target.content?.callType === 'video';
    text = `Cuộc gọi ${video ? 'video' : 'thoại'}`;
  }
  const clean = text.replace(/\s+/g, ' ').trim();
  const excerpt =
    clean.length > 140 ? `${clean.slice(0, 139)}…` : clean || 'Tin nhắn';
  return {
    messageId: target.id,
    senderId: target.senderId,
    type: target.type,
    excerpt,
  };
}

@Injectable()
export class MessagesService {
  private async reactionSummary(
    manager: EntityManager,
    actorId: string,
    messageId: string,
  ) {
    const rows: { emoji: string; count: number; reacted: number | boolean }[] =
      await manager.query(
        `SELECT emoji, CAST(COUNT(*) AS INT) AS count, MAX(CASE WHEN user_id = @1 THEN 1 ELSE 0 END) AS reacted
       FROM message_reactions WHERE message_id = @0 GROUP BY emoji ORDER BY emoji`,
        [messageId, actorId],
      );
    const items = rows.map((r) => ({
      emoji: r.emoji,
      count: Number(r.count),
      reacted: Boolean(r.reacted),
    }));
    return { messageId, items };
  }

  async reactions(actorId: string, conversationId: string, messageId: string) {
    return this.db.transaction(async (manager) => {
      await this.conversations.requireAccess(manager, conversationId, actorId);
      await this.findVisible(manager, actorId, conversationId, messageId);
      return this.reactionSummary(manager, actorId, messageId);
    });
  }

  async react(
    actorId: string,
    conversationId: string,
    messageId: string,
    emoji: string | null,
  ) {
    this.rateLimit.take(actorId, 'send');
    const result = await this.db.transaction(async (manager) => {
      // Same lock as edits/deletions: a reaction cannot race a retraction.
      await this.conversations.requireAccess(
        manager,
        conversationId,
        actorId,
        true,
      );
      await this.findVisible(manager, actorId, conversationId, messageId);
      if (emoji === null) {
        await manager.query(
          'DELETE FROM message_reactions WHERE message_id = @0 AND user_id = @1',
          [messageId, actorId],
        );
      } else {
        await manager.query(
          `MERGE INTO message_reactions WITH (HOLDLOCK) AS target
           USING (SELECT @0 AS conversation_id, @1 AS message_id, @2 AS user_id, @3 AS emoji) AS source
           ON target.message_id = source.message_id AND target.user_id = source.user_id
           WHEN MATCHED THEN UPDATE SET emoji = source.emoji, updated_at = SYSDATETIMEOFFSET()
           WHEN NOT MATCHED THEN INSERT (conversation_id, message_id, user_id, emoji, updated_at)
             VALUES (source.conversation_id, source.message_id, source.user_id, source.emoji, SYSDATETIMEOFFSET());`,
          [conversationId, messageId, actorId, emoji],
        );
      }
      return this.reactionSummary(manager, actorId, messageId);
    });
    // Notify clients to re-fetch their own summary; never broadcast actor-specific reacted flags.
    this.events.publish({
      name: 'message:reactions',
      conversationId,
      messageId,
      payload: { conversationId, messageId },
    });
    return result;
  }
  constructor(
    @Inject(DataSource) private readonly db: DataSource,
    @Inject(ConversationsService)
    private readonly conversations: ConversationsService,
    @Inject(RealtimeEvents) private readonly events: RealtimeEvents,
    @Inject(MessageRateLimit) private readonly rateLimit: MessageRateLimit,
    @Inject(SpamDetectionService)
    private readonly spamDetection: SpamDetectionService,
    @Optional()
    @Inject(AiProviderService)
    private readonly aiProvider?: AiProviderService,
  ) {}

  private view(message: Message) {
    const activeBody = message.deletedAt
      ? null
      : (message.editedBody ?? message.body);
    const storedShield = message.content?.scamShield;
    const computedShield =
      !message.deletedAt &&
      message.spamLabel === true &&
      !storedShield &&
      activeBody
        ? analyzeMessageScamRisk(activeBody)
        : null;
    const shieldMeta = storedShield ?? computedShield;
    return {
      id: message.id,
      conversationId: message.conversationId,
      senderId: message.senderId,
      clientMessageId: message.clientMessageId,
      sequence: message.sequence,
      type: message.type,
      body: activeBody,
      content: message.deletedAt ? null : message.content,
      createdAt: message.createdAt,
      editedAt: message.editedAt,
      deletedAt: message.deletedAt,
      spam:
        message.deletedAt || message.spamLabel === null
          ? null
          : {
              suspicious: message.spamLabel,
              score: message.spamScore!,
              model: message.spamModel!,
              ...(shieldMeta
                ? {
                    severity: shieldMeta.severity,
                    category: shieldMeta.category,
                    categoryLabel: shieldMeta.categoryLabel,
                    reasons: shieldMeta.reasons,
                    safetyTip: shieldMeta.safetyTip,
                  }
                : {}),
            },
    };
  }

  private visible(
    query: SelectQueryBuilder<Message>,
    actorId: string,
    includeDeleted = false,
  ) {
    if (!includeDeleted) query.andWhere('message.deletedAt IS NULL');
    query.andWhere(
      "EXISTS (SELECT 1 FROM users visible_sender WHERE visible_sender.id = message.sender_id AND visible_sender.status = 'active')",
    );
    return query
      .andWhere(
        `EXISTS (
      SELECT 1 FROM conversation_member_periods period
      WHERE period.conversation_id = message.conversation_id AND period.user_id = :actorId
        AND message.sequence > period.joined_after_sequence
        AND (period.left_after_sequence IS NULL OR message.sequence <= period.left_after_sequence)
    )`,
        { actorId },
      )
      .andWhere(
        `EXISTS (
      SELECT 1 FROM conversation_members member
      WHERE member.conversation_id = message.conversation_id AND member.user_id = :actorId
        AND message.sequence > member.cleared_after_sequence
    )`,
        { actorId },
      );
  }

  private async findVisible(
    manager: EntityManager,
    actorId: string,
    conversationId: string,
    id: string,
    includeDeleted = false,
  ) {
    const row = await this.visible(
      manager
        .getRepository(Message)
        .createQueryBuilder('message')
        .where(
          'message.conversationId = :conversationId AND message.id = :id',
          { conversationId, id },
        ),
      actorId,
      includeDeleted,
    ).getOne();
    if (!row) fail(404, 'MESSAGE_NOT_FOUND', 'Message not found');
    return row;
  }

  private async classifyChatText(conversationId: string, body: string) {
    // Never submit personal notes to the optional external spam classifier.
    // Conversation type is immutable. Keep network work outside the write lock.
    const shared = await this.db.getRepository(Conversation).existsBy([
      { id: conversationId, type: 'direct' },
      { id: conversationId, type: 'group' },
    ]);
    return shared ? this.spamDetection.predict(body) : null;
  }

  async send(
    actorId: string,
    conversationId: string,
    input: SendMessageDto,
    media?: {
      id: string;
      objectKey: string;
      fileName: string;
      mimeType: string;
      size: number;
      sha256: string;
      type: 'image' | 'file' | 'voice';
      durationSeconds?: number;
    },
    source?: {
      conversationId: string;
      messageId: string;
      body: string | null;
      editedAt: string | null;
    },
  ) {
    if (
      !media &&
      input.type === 'location' &&
      (!input.location || input.body !== undefined)
    )
      fail(
        400,
        'INVALID_LOCATION',
        'Location requires coordinates and no text body',
      );
    if (!media && input.type === 'text' && input.location !== undefined)
      fail(400, 'INVALID_PAYLOAD', 'Text cannot contain coordinates');
    if (input.replyToMessageId && (media || source || input.type !== 'text'))
      fail(
        400,
        'INVALID_PAYLOAD',
        'Replies require a non-forwarded text message',
      );
    const type = media?.type ?? input.type;
    const body = type === 'text' ? input.body! : null;
    const content: Message['content'] = media
      ? {
          attachmentId: media.id,
          fileName: media.fileName,
          mimeType: media.mimeType,
          size: media.size,
          sha256: media.sha256,
          ...(media.type === 'voice' && media.durationSeconds !== undefined
            ? { durationSeconds: media.durationSeconds }
            : {}),
        }
      : input.type === 'location'
        ? {
            latitude: input.location!.latitude,
            longitude: input.location!.longitude,
          }
        : input.mentions?.length
          ? { mentions: [...input.mentions].sort() }
          : source
            ? { forwarded: true }
            : null;
    if (source && content) content.forwarded = true;
    this.rateLimit.take(actorId, 'send');
    const spamPrediction =
      type === 'text' && body
        ? await this.classifyChatText(conversationId, body)
        : null;
    const result = await this.db.transaction(async (manager) => {
      // Acquire transaction-scoped application locks BEFORE any row locks so
      // send(), forward(), and MessageRequestsService follow one consistent
      // lock order and cannot AB-BA deadlock.
      // Key scope is sender across conversations, matching messages_client_id.
      await manager.query(
        "EXEC sp_getapplock @Resource = @0, @LockMode = 'Exclusive', @LockOwner = 'Transaction'",
        [`message:${actorId}:${input.clientMessageId}`],
      );
      if (media)
        await manager.query(
          "EXEC sp_getapplock @Resource = @0, @LockMode = 'Exclusive', @LockOwner = 'Transaction'",
          [`media-quota:${actorId}`],
        );
      if (typeof manager.query === 'function') {
        const pairRows: {
          directUserLowId: string | null;
          directUserHighId: string | null;
        }[] = await manager.query(
          `SELECT direct_user_low_id AS "directUserLowId", direct_user_high_id AS "directUserHighId"
           FROM conversations
           WHERE id = @0 AND type = 'direct' AND deleted_at IS NULL`,
          [conversationId],
        );
        const pair = pairRows[0];
        if (pair?.directUserLowId && pair?.directUserHighId) {
          const [low, high] = [
            pair.directUserLowId.toLowerCase(),
            pair.directUserHighId.toLowerCase(),
          ].sort();
          await manager.query(
            "EXEC sp_getapplock @Resource = @0, @LockMode = 'Exclusive', @LockOwner = 'Transaction'",
            [`conversation:direct:${low}:${high}`],
          );
          await manager.query(
            "EXEC sp_getapplock @Resource = @0, @LockMode = 'Exclusive', @LockOwner = 'Transaction'",
            [`message-request:${low}:${high}`],
          );
        }
      }
      let conversation: Conversation | undefined;
      if (source) {
        for (const id of [
          ...new Set([source.conversationId, conversationId]),
        ].sort()) {
          const access = await this.conversations.requireAccess(
            manager,
            id,
            actorId,
            true,
          );
          if (id.toLowerCase() === conversationId.toLowerCase()) {
            conversation = access.conversation;
          }
        }
        const original = await this.findVisible(
          manager,
          actorId,
          source.conversationId,
          source.messageId,
        );
        if (
          (original.editedBody ?? original.body) !== source.body ||
          (original.editedAt?.toISOString() ?? null) !== source.editedAt
        )
          fail(
            409,
            'FORWARD_SOURCE_CHANGED',
            'Source changed; retry forwarding',
          );
      }
      conversation ??= (
        await this.conversations.requireAccess(
          manager,
          conversationId,
          actorId,
          true,
        )
      ).conversation;
      const messages = manager.getRepository(Message);
      if (input.mentions?.length) {
        if (conversation.type !== 'group' || type !== 'text')
          fail(400, 'MENTIONS_GROUP_ONLY', 'Mentions require a group text');
        const targets: { id: string }[] = await manager.query(
          `SELECT u.id FROM users u JOIN conversation_member_periods p ON p.user_id=u.id
          WHERE p.conversation_id=@0 AND p.left_at IS NULL AND u.status='active' AND u.id IN (SELECT CAST([value] AS UNIQUEIDENTIFIER) FROM OPENJSON(@1))`,
          [conversationId, JSON.stringify(input.mentions)],
        );
        if (targets.length !== input.mentions.length)
          fail(400, 'MENTION_UNAVAILABLE', 'Mentioned member unavailable');
      }
      const existing = await messages.findOneBy({
        senderId: actorId,
        clientMessageId: input.clientMessageId,
      });
      if (existing) {
        if (
          existing.conversationId !== conversationId ||
          existing.type !== type ||
          existing.body !== body ||
          JSON.stringify(existing.content?.mentions ?? []) !==
            JSON.stringify(content?.mentions ?? []) ||
          (existing.content?.replyTo?.messageId ?? null) !==
            (input.replyToMessageId ?? null) ||
          (media
            ? existing.content?.sha256 !== media.sha256 ||
              existing.content?.fileName !== media.fileName ||
              existing.content?.mimeType !== media.mimeType
            : existing.content?.latitude !== content?.latitude ||
              existing.content?.longitude !== content?.longitude)
        )
          fail(
            409,
            'MESSAGE_IDEMPOTENCY_CONFLICT',
            'Message key was already used for a different payload',
          );
        const visible = await this.findVisible(
          manager,
          actorId,
          conversationId,
          existing.id,
          true,
        );
        return {
          message: this.view(visible),
          created: false,
          directPeerId: undefined as string | undefined,
          targetUserIds: undefined as string[] | undefined,
          requestSync: undefined as
            { peerId: string; kind: 'request_updated' } | undefined,
        };
      }
      const users = manager.getRepository(User).createQueryBuilder('user');
      const ids =
        conversation.type === 'direct'
          ? [conversation.directUserLowId!, conversation.directUserHighId!]
          : [actorId];
      const active = await users
        .where('user.id IN (:...ids)', { ids })
        .orderBy('user.id', 'ASC')
        .setLock('pessimistic_read')
        .getMany();
      if (
        active.length !== ids.length ||
        active.some((user) => user.status !== 'active')
      )
        fail(
          403,
          'MESSAGE_SEND_FORBIDDEN',
          'Account is unavailable for messaging',
        );
      let requestSync: { peerId: string; kind: 'request_updated' } | undefined;
      let directPeerId: string | undefined;
      let directAutoReplyEligible = false;
      if (conversation.type === 'direct') {
        const peerId =
          conversation.directUserLowId?.toLowerCase() === actorId.toLowerCase()
            ? conversation.directUserHighId!
            : conversation.directUserLowId!;
        directPeerId = peerId;
        const friendship = await manager.getRepository(Friendship).findOne({
          where: {
            pairLowId: conversation.directUserLowId!,
            pairHighId: conversation.directUserHighId!,
            status: 'accepted',
          },
          lock: { mode: 'pessimistic_read' },
        });
        if (friendship) {
          directAutoReplyEligible = true;
        } else {
          const reqRepo = manager.getRepository(MessageRequest);
          const existingReq = await reqRepo.findOne({
            where: {
              pairLowId: conversation.directUserLowId!,
              pairHighId: conversation.directUserHighId!,
            },
            lock: { mode: 'pessimistic_write' },
          });
          const previewText = (
            body?.trim() ||
            (type === 'image'
              ? '[Hình ảnh]'
              : type === 'voice'
                ? '[Tin nhắn thoại]'
                : type === 'location'
                  ? '[Vị trí]'
                  : '[Tệp đính kèm]')
          ).slice(0, 2000);
          if (!existingReq) {
            const [low, high] = [
              actorId.toLowerCase(),
              peerId.toLowerCase(),
            ].sort() as [string, string];
            await reqRepo.save(
              reqRepo.create({
                requesterId: actorId,
                recipientId: peerId,
                pairLowId: low,
                pairHighId: high,
                body: previewText,
                status: 'pending',
                respondedAt: null,
              }),
            );
            requestSync = { peerId, kind: 'request_updated' };
          } else if (existingReq.status === 'pending') {
            if (
              existingReq.recipientId.toLowerCase() === actorId.toLowerCase()
            ) {
              existingReq.status = 'accepted';
              existingReq.respondedAt = new Date();
              await reqRepo.save(existingReq);
              requestSync = { peerId, kind: 'request_updated' };
              directAutoReplyEligible = true;
            } else {
              existingReq.body = previewText;
              await reqRepo.save(existingReq);
            }
          } else if (existingReq.status === 'accepted') {
            directAutoReplyEligible = true;
          } else {
            const [low, high] = [
              actorId.toLowerCase(),
              peerId.toLowerCase(),
            ].sort() as [string, string];
            existingReq.requesterId = actorId;
            existingReq.recipientId = peerId;
            existingReq.pairLowId = low;
            existingReq.pairHighId = high;
            existingReq.body = previewText;
            existingReq.status = 'pending';
            existingReq.respondedAt = null;
            await reqRepo.save(existingReq);
            requestSync = { peerId, kind: 'request_updated' };
          }
        }
      }
      if (media) {
        const cloud = conversation.type === 'self';
        const used = await attachmentUsage(
          manager,
          actorId,
          cloud ? conversation.id : undefined,
        );
        const access = cloud ? await cloudAccess(manager, actorId) : null;
        if (access && media.size > access.maxFileMb * 1048576)
          fail(413, 'FILE_TOO_LARGE', 'File exceeds Cloud plan');
        if (used + media.size > (access?.limitBytes ?? CHAT_LIMIT_BYTES))
          fail(
            413,
            cloud ? 'CLOUD_QUOTA_EXCEEDED' : 'STORAGE_QUOTA_EXCEEDED',
            cloud
              ? 'PingPong Cloud đã đầy. Hãy xóa bớt tệp để tiếp tục.'
              : 'Attachment storage limit reached',
          );
      }
      let effectiveSpam = spamPrediction;
      if (
        !effectiveSpam?.label &&
        conversation.type === 'direct' &&
        !directAutoReplyEligible &&
        type === 'text' &&
        body
      ) {
        const strangerCheck = analyzeMessageScamRisk(body, null, {
          isStrangerRequest: true,
        });
        if (strangerCheck.suspicious) {
          effectiveSpam = {
            label: true,
            score: strangerCheck.score,
            model: strangerCheck.model,
            severity: strangerCheck.severity,
            category: strangerCheck.category,
            categoryLabel: strangerCheck.categoryLabel,
            reasons: strangerCheck.reasons,
            safetyTip: strangerCheck.safetyTip,
          };
        }
      }
      let finalContent = content;
      if (input.replyToMessageId) {
        const replied = await this.findVisible(
          manager,
          actorId,
          conversationId,
          input.replyToMessageId,
          true,
        );
        finalContent = {
          ...(content ?? {}),
          replyTo: buildReplyExcerpt(replied),
        };
      }
      if (effectiveSpam?.label && effectiveSpam.reasons?.length) {
        finalContent = {
          ...(finalContent ?? {}),
          scamShield: {
            severity: effectiveSpam.severity,
            category: effectiveSpam.category,
            categoryLabel: effectiveSpam.categoryLabel,
            reasons: effectiveSpam.reasons,
            safetyTip: effectiveSpam.safetyTip,
          },
        };
      }
      const sequence = BigInt(conversation.lastMessageSequence) + 1n;
      if (sequence > MAX_SEQUENCE)
        fail(
          409,
          'MESSAGE_SEQUENCE_EXHAUSTED',
          'Conversation sequence limit reached',
        );
      const message = await messages.save({
        conversationId,
        senderId: actorId,
        clientMessageId: input.clientMessageId,
        type,
        body,
        content: finalContent,
        sequence: sequence.toString(),
        spamLabel: effectiveSpam?.label ?? null,
        spamScore: effectiveSpam?.score ?? null,
        spamModel: effectiveSpam?.model ?? null,
      });
      if (media)
        await manager.getRepository(Attachment).insert({
          id: media.id,
          conversationId,
          uploaderId: actorId,
          messageId: message.id,
          clientRequestId: input.clientMessageId,
          objectKey: media.objectKey,
          fileName: media.fileName,
          mimeType: media.mimeType,
          size: String(media.size),
          status: 'attached',
          uploadExpiresAt: () => 'DATEADD(hour, 1, SYSDATETIMEOFFSET())',
          completedAt: () => 'SYSDATETIMEOFFSET()',
        });
      for (const userId of input.mentions ?? []) {
        if (userId !== actorId)
          await writeNotification(
            manager,
            userId,
            'message',
            {
              title: 'Bạn được nhắc đến trong một nhóm',
              conversationId,
              messageId: message.id,
              senderId: actorId,
              actorId,
            },
            `mention:${message.id}`,
          );
      }
      await manager
        .getRepository(Conversation)
        .update(conversationId, { lastMessageSequence: sequence.toString() });
      const targetUserIds =
        conversation.type === 'direct' &&
        conversation.directUserLowId &&
        conversation.directUserHighId
          ? [conversation.directUserLowId, conversation.directUserHighId]
          : undefined;
      return {
        message: this.view(message),
        created: true,
        directPeerId,
        directAutoReplyEligible,
        targetUserIds,
        requestSync,
      };
    });
    if (result.created) {
      this.events.publish({
        name: 'message:created',
        conversationId,
        messageId: result.message.id,
        ...(result.targetUserIds
          ? { targetUserIds: result.targetUserIds }
          : {}),
        payload: result.message,
      });
      if (result.requestSync) {
        this.events.friendshipChanged?.(
          actorId,
          result.requestSync.peerId,
          result.requestSync.kind,
        );
      }
      if (
        result.directPeerId &&
        result.directAutoReplyEligible &&
        !result.message.content?.autoReply
      ) {
        void this.trySendBusinessAutoReply(
          conversationId,
          actorId,
          result.directPeerId,
          type === 'text' ? (body ?? '') : '',
        ).catch(() => undefined);
      }
    }
    return { message: result.message };
  }

  private async trySendBusinessAutoReply(
    conversationId: string,
    senderId: string,
    recipientId: string,
    incomingText: string,
  ) {
    if (
      senderId.toLowerCase() === recipientId.toLowerCase() ||
      typeof this.db.query !== 'function'
    ) {
      return;
    }
    try {
      const [tier, config] = await Promise.all([
        activeBusinessTier(this.db, recipientId),
        loadAutoReplyConfig(this.db, recipientId),
      ]);
      if (tier !== 'pro' || !shouldTriggerAutoReply(config)) return;

      const useAiReceptionist = Boolean(
        config.aiEnabled && config.knowledgeBase.trim() && incomingText.trim(),
      );

      // Claim cooldown / anti-flood slot BEFORE invoking external AI so blocked turns cost 0 quota.
      const claimed = useAiReceptionist
        ? await claimAiReceptionistSlot(this.db, recipientId, senderId, 6)
        : await claimAutoReplyCooldown(
            this.db,
            recipientId,
            senderId,
            config.cooldownHours,
          );
      if (!claimed) return;

      let replyBody = config.body;
      let aiGenerated = false;

      if (useAiReceptionist) {
        let customerName = 'Khách hàng';
        let recentMessages: {
          sender: 'customer' | 'business';
          text: string;
        }[] = [{ sender: 'customer', text: incomingText }];
        try {
          const [senderUser, recentRows] = await Promise.all([
            this.db
              .getRepository(User)
              .findOneBy({ id: senderId })
              .catch(() => null),
            this.db
              .getRepository(Message)
              .createQueryBuilder('m')
              .where(
                "m.conversationId = :conversationId AND m.deletedAt IS NULL AND m.type = 'text'",
                { conversationId },
              )
              .orderBy('m.sequence', 'DESC')
              .take(6)
              .getMany()
              .catch(() => []),
          ]);
          if (senderUser?.displayName) customerName = senderUser.displayName;
          if (recentRows.length > 0) {
            recentMessages = recentRows
              .reverse()
              .map((row) => ({
                sender:
                  row.senderId.toLowerCase() === recipientId.toLowerCase()
                    ? ('business' as const)
                    : ('customer' as const),
                text: (row.editedBody ?? row.body ?? '').trim(),
              }))
              .filter((turn) => Boolean(turn.text));
          }
        } catch {
          // Proceed with single-turn incoming text if history lookup fails.
        }

        const generated = await composeBusinessReceptionistReply({
          config,
          customerName,
          incomingText,
          recentMessages,
          aiProvider: this.aiProvider,
        });
        replyBody = generated.body;
        aiGenerated = generated.aiGenerated;
      }

      const autoMessage = await this.db.transaction(async (manager) => {
        const activeTier = await activeBusinessTier(manager, recipientId);
        if (activeTier !== 'pro') return null;
        const convRepo = manager.getRepository(Conversation);
        const conv = await convRepo.findOne({
          where: { id: conversationId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!conv || conv.deletedAt) return null;
        const nextSeq = BigInt(conv.lastMessageSequence) + 1n;
        if (nextSeq > MAX_SEQUENCE) return null;
        const saved = await manager.getRepository(Message).save({
          conversationId,
          senderId: recipientId,
          clientMessageId: randomUUID(),
          type: 'text',
          body: replyBody,
          content: {
            autoReply: true,
            ...(aiGenerated ? { aiGenerated: true } : {}),
          },
          sequence: nextSeq.toString(),
          spamLabel: null,
          spamScore: null,
          spamModel: null,
        });
        await convRepo.update(conversationId, {
          lastMessageSequence: nextSeq.toString(),
        });
        return this.view(saved);
      });

      if (autoMessage) {
        this.events.publish({
          name: 'message:created',
          conversationId,
          messageId: autoMessage.id,
          targetUserIds: [senderId, recipientId],
          payload: autoMessage,
        });
      }
    } catch {
      // Never fail the caller's original message if auto-reply lookup fails.
    }
  }

  async attachment(actorId: string, conversationId: string, messageId: string) {
    return this.db.transaction(async (manager) => {
      await this.conversations.requireAccess(manager, conversationId, actorId);
      const message = await this.findVisible(
        manager,
        actorId,
        conversationId,
        messageId,
      );
      const attachment = await manager
        .getRepository(Attachment)
        .createQueryBuilder('attachment')
        .addSelect('attachment.objectKey')
        .where(
          'attachment.messageId = :messageId AND attachment.status = :status',
          { messageId: message.id, status: 'attached' },
        )
        .getOne();
      if (!attachment)
        fail(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found');
      return attachment;
    });
  }

  async authorizeUpload(actorId: string, conversationId: string) {
    this.rateLimit.take(actorId, 'upload');
    return this.db.transaction(async (manager) => {
      const { conversation } = await this.conversations.requireAccess(
        manager,
        conversationId,
        actorId,
      );
      if (conversation.type === 'self') {
        const access = await cloudAccess(manager, actorId);
        return {
          maxFileBytes: access.maxFileMb * 1048576,
          originalImages: access.tier !== 'free',
        };
      }
      const tier = await activeBusinessTier(manager, actorId);
      return { maxFileBytes: maxFileBytesForTier(tier) };
    });
  }

  // Hold the same conversation lock used by membership mutations until emit/join.
  // A room is a routing hint, never proof of current membership or visibility.
  async authorizedEvent(
    actorId: string,
    conversationId: string,
    messageId: string | undefined,
    action: () => void | Promise<void>,
    typingActorId?: string,
    includeDeleted = false,
  ) {
    return this.db.transaction(async (manager) => {
      await this.conversations.requireAccess(manager, conversationId, actorId);
      if (typingActorId) {
        try {
          await this.conversations.requireAccess(
            manager,
            conversationId,
            typingActorId,
          );
        } catch (error) {
          if (error instanceof HttpException && error.getStatus() === 404) {
            return;
          }
          throw error;
        }
      }
      if (messageId)
        await this.findVisible(
          manager,
          actorId,
          conversationId,
          messageId,
          includeDeleted,
        );
      await action();
    });
  }

  async get(actorId: string, conversationId: string, messageId: string) {
    return this.db.transaction(async (manager) => {
      await this.conversations.requireAccess(manager, conversationId, actorId);
      return {
        message: this.view(
          await this.findVisible(
            manager,
            actorId,
            conversationId,
            messageId,
            true,
          ),
        ),
      };
    });
  }

  async edit(
    actorId: string,
    conversationId: string,
    messageId: string,
    input: EditMessageDto,
  ) {
    this.rateLimit.take(actorId, 'send');
    const spamPrediction = await this.classifyChatText(
      conversationId,
      input.body,
    );
    const result = await this.db.transaction(async (manager) => {
      const { conversation } = await this.conversations.requireAccess(
        manager,
        conversationId,
        actorId,
        true,
      );
      const message = await this.findVisible(
        manager,
        actorId,
        conversationId,
        messageId,
        true,
      );
      if (message.senderId !== actorId)
        fail(
          403,
          'MESSAGE_EDIT_FORBIDDEN',
          'Only the sender may edit a message',
        );
      if (message.deletedAt)
        fail(409, 'MESSAGE_DELETED', 'Deleted messages cannot be edited');
      if (message.type !== 'text')
        fail(
          409,
          'MESSAGE_EDIT_UNSUPPORTED',
          'Only text messages can be edited',
        );
      if (
        (message.body && message.body.startsWith('🎮 [GAME_INVITE:')) ||
        input.body.startsWith('🎮 [GAME_INVITE:')
      )
        fail(
          409,
          'MESSAGE_EDIT_UNSUPPORTED',
          'System game invitations cannot be edited',
        );
      // A retry with the already-current body is a no-op, including after lost ACK.
      if ((message.editedBody ?? message.body) === input.body)
        return { message: this.view(message), changed: false };
      if ((message.editedAt?.toISOString() ?? null) !== input.expectedEditedAt)
        fail(
          409,
          'MESSAGE_EDIT_CONFLICT',
          'Message changed; fetch its current state before editing',
        );
      let effectiveSpam = spamPrediction;
      if (
        !effectiveSpam?.label &&
        conversation.type === 'direct' &&
        conversation.directUserLowId &&
        conversation.directUserHighId
      ) {
        const friendship = await manager.getRepository(Friendship).findOne({
          where: {
            pairLowId: conversation.directUserLowId,
            pairHighId: conversation.directUserHighId,
            status: 'accepted',
          },
          lock: { mode: 'pessimistic_read' },
        });
        const acceptedRequest = friendship
          ? null
          : await manager.getRepository(MessageRequest).findOne({
              where: {
                pairLowId: conversation.directUserLowId,
                pairHighId: conversation.directUserHighId,
                status: 'accepted',
              },
              lock: { mode: 'pessimistic_read' },
            });
        if (!friendship && !acceptedRequest) {
          const strangerCheck = analyzeMessageScamRisk(input.body, null, {
            isStrangerRequest: true,
          });
          if (strangerCheck.suspicious) {
            effectiveSpam = {
              label: true,
              score: strangerCheck.score,
              model: strangerCheck.model,
              severity: strangerCheck.severity,
              category: strangerCheck.category,
              categoryLabel: strangerCheck.categoryLabel,
              reasons: strangerCheck.reasons,
              safetyTip: strangerCheck.safetyTip,
            };
          }
        }
      }
      const nextContent: NonNullable<Message['content']> = {
        ...(message.content ?? {}),
      };
      delete nextContent.scamShield;
      if (effectiveSpam?.label && effectiveSpam.reasons?.length) {
        nextContent.scamShield = {
          severity: effectiveSpam.severity,
          category: effectiveSpam.category,
          categoryLabel: effectiveSpam.categoryLabel,
          reasons: effectiveSpam.reasons,
          safetyTip: effectiveSpam.safetyTip,
        };
      }
      message.editedBody = input.body;
      message.content =
        Object.keys(nextContent).length > 0 ? nextContent : null;
      message.spamLabel = effectiveSpam?.label ?? null;
      message.spamScore = effectiveSpam?.score ?? null;
      message.spamModel = effectiveSpam?.model ?? null;
      message.editedAt = new Date(
        Math.max(
          Date.now(),
          (message.editedAt ?? message.createdAt).getTime() + 1,
        ),
      );
      await manager.getRepository(Message).save(message);
      await manager.query(
        'DELETE FROM message_search_tokens WHERE conversation_id = @0 AND message_id = @1',
        [conversationId, message.id],
      );
      await manager.query(
        'DELETE FROM message_search_index WHERE message_id = @0',
        [message.id],
      );
      return { message: this.view(message), changed: true };
    });
    if (result.changed)
      this.events.publish({
        name: 'message:updated',
        conversationId,
        messageId,
        payload: result.message,
      });
    return { message: result.message };
  }

  async remove(actorId: string, conversationId: string, messageId: string) {
    this.rateLimit.take(actorId, 'send');
    const result = await this.db.transaction(async (manager) => {
      const access = await this.conversations.requireAccess(
        manager,
        conversationId,
        actorId,
        true,
      );
      const message = await this.findVisible(
        manager,
        actorId,
        conversationId,
        messageId,
        true,
      );
      if (message.senderId !== actorId)
        fail(
          403,
          'MESSAGE_DELETE_FORBIDDEN',
          'Only the sender may delete a message',
        );
      if (message.deletedAt)
        return { message: this.view(message), changed: false };
      message.deletedAt = new Date(
        Math.max(
          Date.now(),
          (message.editedAt ?? message.createdAt).getTime() + 1,
        ),
      );
      await manager.getRepository(Message).save(message);
      if (access?.conversation?.type === 'self') {
        const { trashDays } = await cloudAccess(manager, actorId);
        if (trashDays)
          await manager.query(
            `UPDATE cloud_items SET recover_until=DATEADD(day,@1,SYSUTCDATETIME()) WHERE message_id=@0;
           IF @@ROWCOUNT=0 INSERT INTO cloud_items(message_id,recover_until) VALUES(@0,DATEADD(day,@1,SYSUTCDATETIME()))`,
            [messageId, trashDays],
          );
      }
      if (typeof manager.query === 'function') {
        await manager.query('DELETE FROM message_pins WHERE message_id = @0', [
          message.id,
        ]);
        await manager.query(
          'DELETE FROM message_search_tokens WHERE conversation_id = @0 AND message_id = @1',
          [conversationId, message.id],
        );
        await manager.query(
          'DELETE FROM message_search_index WHERE message_id = @0',
          [message.id],
        );
      }
      return { message: this.view(message), changed: true };
    });
    if (result.changed)
      this.events.publish({
        name: 'message:deleted',
        conversationId,
        messageId,
        payload: result.message,
      });
    return { message: result.message };
  }

  async pinnedMessages(actorId: string, conversationId: string) {
    return this.db.transaction(async (manager) => {
      await this.conversations.requireTimelineAccess(
        manager,
        conversationId,
        actorId,
      );
      const rows = await this.visible(
        manager
          .getRepository(Message)
          .createQueryBuilder('message')
          .innerJoin(
            'message_pins',
            'pin',
            'pin.message_id = message.id AND pin.conversation_id = message.conversationId',
          )
          .where('message.conversationId = :conversationId', {
            conversationId,
          }),
        actorId,
      )
        .orderBy('pin.created_at', 'DESC')
        .addOrderBy('message.id', 'DESC')
        .limit(50)
        .getMany();
      return { items: rows.map((message) => this.view(message)) };
    });
  }

  async history(
    actorId: string,
    conversationId: string,
    input: MessageHistoryDto,
  ) {
    if (input.cursor !== undefined && BigInt(input.cursor) > MAX_SEQUENCE)
      fail(400, 'INVALID_MESSAGE_CURSOR', 'Cursor exceeds bigint range');
    return this.db.transaction(async (manager) => {
      const highWatermark = await this.conversations.requireTimelineAccess(
        manager,
        conversationId,
        actorId,
      );
      const query = this.visible(
        manager
          .getRepository(Message)
          .createQueryBuilder('message')
          .where('message.conversationId = :conversationId', {
            conversationId,
          }),
        actorId,
        input.mediaType === undefined,
      );
      if (input.mediaType)
        query.andWhere('message.type = :mediaType', {
          mediaType: input.mediaType,
        });
      const forward = input.direction === 'forward';
      if (input.cursor !== undefined)
        query.andWhere(
          forward ? 'message.sequence > :cursor' : 'message.sequence < :cursor',
          { cursor: input.cursor },
        );
      query
        .orderBy('message.sequence', forward ? 'ASC' : 'DESC')
        .take(input.limit + 1);
      const rows = await query.getMany();
      const items = rows
        .slice(0, input.limit)
        .map((message) => this.view(message));
      return {
        items,
        nextCursor: rows.length > input.limit ? items.at(-1)!.sequence : null,
        highWatermark,
        direction: input.direction,
      };
    });
  }

  async receipt(
    actorId: string,
    conversationId: string,
    messageId: string,
    read: boolean,
  ) {
    this.rateLimit.take(actorId, 'receipt');
    const result = await this.db.transaction(async (manager) => {
      const { member } = await this.conversations.requireAccess(
        manager,
        conversationId,
        actorId,
        true,
      );
      const message = await this.findVisible(
        manager,
        actorId,
        conversationId,
        messageId,
      );
      if (message.senderId === actorId)
        fail(
          400,
          'SELF_MESSAGE_RECEIPT',
          'Receipts are acknowledgements from recipients',
        );
      const receipts = manager.getRepository(MessageReceipt);
      let receipt = await receipts.findOneBy({
        messageId: message.id,
        userId: actorId,
      });
      if (!receipt)
        receipt = await receipts.save({
          messageId: message.id,
          userId: actorId,
          conversationId,
        });
      if (read && !receipt.readAt) {
        await receipts
          .createQueryBuilder()
          .update()
          .set({
            readAt: () =>
              'CASE WHEN SYSDATETIMEOFFSET() > delivered_at THEN SYSDATETIMEOFFSET() ELSE delivered_at END',
          })
          .where({ messageId: message.id, userId: actorId })
          .execute();
        receipt = await receipts.findOneByOrFail({
          messageId: message.id,
          userId: actorId,
        });
      }
      if (
        read &&
        (member.lastReadSequence === null ||
          BigInt(member.lastReadSequence) < BigInt(message.sequence))
      ) {
        member.lastReadSequence = message.sequence;
        await manager
          .getRepository(ConversationMember)
          .update(
            { conversationId, userId: actorId },
            { lastReadSequence: member.lastReadSequence },
          );
      }
      return {
        receipt: {
          messageId: receipt.messageId,
          userId: actorId,
          deliveredAt: receipt.deliveredAt,
          readAt: receipt.readAt,
        },
        lastReadSequence: member.lastReadSequence,
      };
    });
    this.events.publish({
      name: 'message:receipt',
      conversationId,
      messageId,
      payload: { conversationId, ...result },
    });
    return result;
  }

  async receipts(
    actorId: string,
    conversationId: string,
    messageId: string,
    input: PageDto,
  ) {
    return this.db.transaction(async (manager) => {
      await this.conversations.requireAccess(manager, conversationId, actorId);
      await this.findVisible(manager, actorId, conversationId, messageId);
      const query = manager
        .getRepository(MessageReceipt)
        .createQueryBuilder('receipt')
        .where(
          'receipt.messageId = :messageId AND receipt.conversationId = :conversationId',
          { messageId, conversationId },
        )
        .orderBy('receipt.userId', 'ASC')
        .take(input.limit + 1);
      if (input.cursor)
        query.andWhere('receipt.userId > :cursor', { cursor: input.cursor });
      return pageResult(
        (await query.getMany()).map((receipt) => ({
          id: receipt.userId,
          messageId: receipt.messageId,
          userId: receipt.userId,
          deliveredAt: receipt.deliveredAt,
          readAt: receipt.readAt,
        })),
        input.limit,
      );
    });
  }
}
