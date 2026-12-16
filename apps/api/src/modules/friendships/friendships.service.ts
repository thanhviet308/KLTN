import { ConversationsService } from '../conversations/conversations.service';
import { writeNotification } from '../notifications/notification-writer';
import { HttpException, Inject, Injectable, Optional } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { Friendship } from '../database/entities/friendship.entity';
import { MessageRequest } from '../database/entities/message-request.entity';
import { User } from '../database/entities/user.entity';
import { RealtimeEvents } from '../realtime/realtime-events.module';
import { publicUserView } from '../users/user-view';
import { activeBusinessTiers } from '../business/business-access';
import { pageResult } from '../../common/page.dto';
import type { PageDto } from '../../common/page.dto';
import type {
  FriendRequestsQueryDto,
  RespondFriendRequestDto,
} from './friendships.dto';

function fail(status: number, code: string, message: string): never {
  throw new HttpException({ code, message }, status);
}

@Injectable()
export class FriendshipsService {
  constructor(
    @Inject(DataSource) private readonly db: DataSource,
    @Inject(ConversationsService)
    private readonly conversations: ConversationsService,
    @Optional()
    @Inject(RealtimeEvents)
    private readonly events?: RealtimeEvents,
  ) {}

  private async lockUsers(manager: EntityManager, ids: string[]) {
    // Stable ordering avoids opposite-direction requests taking user locks differently.
    const users = await manager
      .getRepository(User)
      .createQueryBuilder('user')
      .where('user.id IN (:...ids)', { ids: [...new Set(ids)].sort() })
      .orderBy('user.id', 'ASC')
      .setLock('pessimistic_read')
      .getMany();
    if (
      users.length !== new Set(ids).size ||
      users.some((user) => user.status !== 'active')
    ) {
      fail(404, 'USER_UNAVAILABLE', 'User is unavailable');
    }
    return users;
  }

  private async writeFriendRequestNotice(
    manager: EntityManager,
    recipientId: string,
    actor: Pick<User, 'id' | 'displayName'> | undefined,
    actorId: string,
    requestId: string,
  ) {
    const actorName = actor?.displayName.trim() || 'Một người dùng';
    await writeNotification(
      manager,
      recipientId,
      'friend_request',
      {
        title: `${actorName} đã gửi cho bạn lời mời kết bạn`,
        requesterId: actorId,
        actorId,
        actorName,
        requestId,
      },
      `friend_request:${requestId}`,
    );
  }

  private view(row: Friendship) {
    return {
      id: row.id,
      requesterId: row.requesterId,
      recipientId: row.recipientId,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async request(actorId: string, recipientId: string) {
    recipientId = recipientId.toLowerCase();
    if (actorId === recipientId)
      fail(
        400,
        'SELF_FRIEND_REQUEST',
        'Cannot send a friend request to yourself',
      );
    const outcome = await this.db.transaction(async (manager) => {
      const [low, high] = [
        actorId.toLowerCase(),
        recipientId.toLowerCase(),
      ].sort();
      const pairKey = `${low}:${high}`;
      // Serialize request creation/reopening even if the pair has no row yet.
      await manager.query(
        "EXEC sp_getapplock @Resource = @0, @LockMode = 'Exclusive', @LockOwner = 'Transaction'",
        [`friendship:${pairKey}`],
      );
      const users = await this.lockUsers(manager, [actorId, recipientId]);
      const actor = users.find(
        (user) => user.id.toLowerCase() === actorId.toLowerCase(),
      );
      const repository = manager.getRepository(Friendship);
      let row = await repository.findOne({
        where: { pairLowId: low, pairHighId: high },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) {
        row = await repository.save({
          requesterId: actorId,
          recipientId,
          pairLowId: low,
          pairHighId: high,
          status: 'pending',
        });
      }
      if (row.status === 'accepted')
        fail(409, 'ALREADY_FRIENDS', 'Users are already friends');
      if (row.status === 'pending') {
        if (row.requesterId.toLowerCase() !== actorId.toLowerCase()) {
          return { autoAcceptId: row.id };
        }
        await this.writeFriendRequestNotice(
          manager,
          recipientId,
          actor,
          actorId,
          row.id,
        );
        return { request: this.view(row) };
      }
      // A new request gets a new ID; a delayed action cannot mutate a later invitation.
      await repository.delete(row.id);
      const fresh = await repository.save({
        requesterId: actorId,
        recipientId,
        pairLowId: low,
        pairHighId: high,
        status: 'pending',
      });
      await this.writeFriendRequestNotice(
        manager,
        recipientId,
        actor,
        actorId,
        fresh.id,
      );
      return { request: this.view(fresh) };
    });
    if ('autoAcceptId' in outcome && outcome.autoAcceptId) {
      return this.respond(actorId, outcome.autoAcceptId, 'accept');
    }
    return outcome;
  }

  async respond(
    actorId: string,
    id: string,
    action: RespondFriendRequestDto['action'],
  ) {
    let accepted = false;
    const response = await this.db.transaction(async (manager) => {
      const repository = manager.getRepository(Friendship);
      const found = await repository.findOneBy({ id });
      if (!found || ![found.requesterId, found.recipientId].includes(actorId))
        fail(404, 'FRIEND_REQUEST_NOT_FOUND', 'Friend request not found');
      // Match direct creation's lock order before locking the friendship row.
      if (action === 'accept') {
        const [low, high] = [
          found.requesterId.toLowerCase(),
          found.recipientId.toLowerCase(),
        ].sort();
        await manager.query(
          "EXEC sp_getapplock @Resource = @0, @LockMode = 'Exclusive', @LockOwner = 'Transaction'",
          [`conversation:direct:${low}:${high}`],
        );
      }
      const users = await this.lockUsers(manager, [
        found.requesterId,
        found.recipientId,
      ]);
      const row = await repository.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row)
        fail(404, 'FRIEND_REQUEST_NOT_FOUND', 'Friend request not found');
      const allowedActor =
        action === 'cancel' ? row.requesterId : row.recipientId;
      if (allowedActor !== actorId)
        fail(403, 'FRIEND_REQUEST_FORBIDDEN', 'Action is not permitted');
      const next =
        action === 'accept'
          ? 'accepted'
          : action === 'reject'
            ? 'rejected'
            : 'cancelled';
      if (row.status === next) {
        if (next === 'accepted')
          await this.conversations.ensureDirect(
            manager,
            row.requesterId,
            row.recipientId,
          );
        return { request: this.view(row) };
      }
      if (row.status !== 'pending')
        fail(
          409,
          'FRIEND_REQUEST_STATE_CONFLICT',
          'Friend request is no longer pending',
        );
      row.status = next;
      const saved = await repository.save(row);
      if (next === 'accepted') {
        const actor = users.find((user) => user.id === actorId);
        const actorName = actor?.displayName.trim() || 'Một người dùng';
        await writeNotification(
          manager,
          row.requesterId,
          'friend_accepted',
          {
            title: `${actorName} đã chấp nhận lời mời kết bạn của bạn`,
            userId: actorId,
            actorId,
            actorName,
          },
          `friend_accepted:${row.id}`,
        );
        const [low, high] = [row.requesterId, row.recipientId].sort();
        await manager
          .getRepository(MessageRequest)
          .update(
            { pairLowId: low, pairHighId: high, status: 'pending' },
            { status: 'accepted', respondedAt: new Date() },
          );
        await this.conversations.ensureDirect(
          manager,
          row.requesterId,
          row.recipientId,
        );
        accepted = true;
      }
      return { request: this.view(saved) };
    });
    if (accepted) {
      this.events?.friendshipChanged(
        response.request.requesterId,
        response.request.recipientId,
        'accepted',
      );
    }
    return response;
  }

  async requests(actorId: string, input: FriendRequestsQueryDto) {
    const incoming = input.direction === 'incoming';
    const query = this.db
      .getRepository(Friendship)
      .createQueryBuilder('friendship')
      .innerJoinAndSelect(
        incoming ? 'friendship.requester' : 'friendship.recipient',
        'peer',
        "peer.status = 'active'",
      )
      .where(
        incoming
          ? 'friendship.recipientId = :actorId'
          : 'friendship.requesterId = :actorId',
        { actorId },
      )
      .andWhere("friendship.status = 'pending'")
      .orderBy('friendship.id', 'ASC')
      .take(input.limit + 1);
    if (input.cursor)
      query.andWhere('friendship.id > :cursor', { cursor: input.cursor });
    const rows = await query.getMany();
    const peers = rows.map((row) => (incoming ? row.requester : row.recipient));
    const businessTiers = await activeBusinessTiers(
      this.db,
      peers.map((peer) => peer.id),
    );
    return pageResult(
      rows.map((row) => {
        const peer = incoming ? row.requester : row.recipient;
        return {
          ...this.view(row),
          user: publicUserView(
            peer,
            businessTiers.get(peer.id.toLowerCase()) ?? null,
          ),
        };
      }),
      input.limit,
    );
  }

  async friends(actorId: string, input: PageDto) {
    const query = this.db
      .getRepository(Friendship)
      .createQueryBuilder('friendship')
      .innerJoinAndSelect(
        'friendship.requester',
        'requester',
        "requester.status = 'active'",
      )
      .innerJoinAndSelect(
        'friendship.recipient',
        'recipient',
        "recipient.status = 'active'",
      )
      .where(
        '(friendship.requesterId = :actorId OR friendship.recipientId = :actorId)',
        { actorId },
      )
      .andWhere("friendship.status = 'accepted'")
      .orderBy('friendship.id', 'ASC')
      .take(input.limit + 1);
    if (input.cursor)
      query.andWhere('friendship.id > :cursor', { cursor: input.cursor });
    const rows = await query.getMany();
    const actorLower = actorId.toLowerCase();
    const peers = rows.map((row) =>
      row.requesterId.toLowerCase() === actorLower
        ? row.recipient
        : row.requester,
    );
    const businessTiers = await activeBusinessTiers(
      this.db,
      peers.map((peer) => peer.id),
    );
    return pageResult(
      rows.map((row) => {
        const peer =
          row.requesterId.toLowerCase() === actorLower
            ? row.recipient
            : row.requester;
        return {
          id: row.id,
          user: publicUserView(
            peer,
            businessTiers.get(peer.id.toLowerCase()) ?? null,
          ),
          acceptedAt: row.updatedAt,
        };
      }),
      input.limit,
    );
  }

  async remove(actorId: string, userId: string) {
    userId = userId.toLowerCase();
    if (actorId === userId)
      fail(400, 'SELF_FRIEND_REQUEST', 'Cannot remove yourself');
    let removed = false;
    await this.db.transaction(async (manager) => {
      const [low, high] = [actorId, userId].sort();
      const repository = manager.getRepository(Friendship);
      const row = await repository.findOne({
        where: { pairLowId: low, pairHighId: high },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row || row.status === 'removed') return;
      if (row.status !== 'accepted')
        fail(409, 'FRIENDSHIP_STATE_CONFLICT', 'Users are not friends');
      row.status = 'removed';
      await repository.save(row);
      await manager
        .getRepository(MessageRequest)
        .update(
          { pairLowId: low, pairHighId: high, status: 'pending' },
          { status: 'cancelled', respondedAt: new Date() },
        );
      removed = true;
    });
    if (removed) this.events?.friendshipChanged(actorId, userId, 'removed');
  }
}
