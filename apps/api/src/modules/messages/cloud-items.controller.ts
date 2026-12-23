import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpException,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { DATABASE_ID, DatabaseIdPipe } from '../../common/database-id';
import { CurrentUser } from '../auth/auth.decorators';
import type { User } from '../database/entities/user.entity';
import { Message } from '../database/entities/message.entity';
import {
  encryptMessageText,
  decryptMessageText,
} from '../database/message-encryption';
import { attachmentUsage, cloudAccess } from '../conversations/cloud-storage';
import { ConversationsService } from '../conversations/conversations.service';
import { RealtimeEvents } from '../realtime/realtime-events.module';

@Controller('cloud')
export class CloudItemsController {
  constructor(
    @Inject(DataSource) private readonly db: DataSource,
    @Inject(ConversationsService)
    private readonly conversations: ConversationsService,
    @Inject(RealtimeEvents) private readonly events: RealtimeEvents,
  ) {}

  @Get('folders')
  async folders(@CurrentUser() user: User) {
    const rows = await this.db.query<{ id: string; name: string }[]>(
      'SELECT id,name FROM cloud_folders WHERE user_id=@0 ORDER BY id',
      [user.id],
    );
    return rows.map((row) => ({
      id: row.id.toLowerCase(),
      name: decryptMessageText(row.name),
    }));
  }

  @Post('folders')
  async create(@CurrentUser() user: User, @Body('name') name: unknown) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 64)
      throw new BadRequestException();
    return this.db.transaction(async (manager) => {
      if ((await cloudAccess(manager, user.id)).tier === 'free')
        throw new ForbiddenException();
      const [row] = await manager.query<{ id: string }[]>(
        `INSERT INTO cloud_folders(user_id,name)
       OUTPUT INSERTED.id AS id SELECT @0,@1 WHERE
       (SELECT COUNT(*) FROM cloud_folders WITH (UPDLOCK,HOLDLOCK) WHERE user_id=@0)<100`,
        [user.id, encryptMessageText(name.trim())],
      );
      if (!row) throw new BadRequestException('Too many folders');
      return { id: row.id.toLowerCase(), name: name.trim() };
    });
  }

  @Delete('folders/:id')
  async remove(
    @CurrentUser() user: User,
    @Param('id', new DatabaseIdPipe()) id: string,
  ) {
    await this.db.query(
      'DELETE FROM cloud_folders WHERE user_id=@0 AND id=@1',
      [user.id, id],
    );
    return { success: true };
  }

  @Put('items/:id')
  async move(
    @CurrentUser() user: User,
    @Param('id', new DatabaseIdPipe()) id: string,
    @Body('folderId') folderId: unknown,
  ) {
    if (
      folderId !== null &&
      (typeof folderId !== 'string' || !DATABASE_ID.test(folderId))
    )
      throw new BadRequestException();
    return this.db.transaction(async (manager) => {
      if (folderId && (await cloudAccess(manager, user.id)).tier === 'free')
        throw new ForbiddenException();
      const [row] = await manager.query(
        `SELECT m.id FROM messages m WITH(UPDLOCK,HOLDLOCK)
       JOIN conversations c ON c.id=m.conversation_id
       WHERE m.id=@0 AND c.type='self' AND c.creator_id=@1 AND m.sender_id=@1 AND m.deleted_at IS NULL
       AND (@2 IS NULL OR EXISTS(SELECT 1 FROM cloud_folders WHERE user_id=@1 AND id=@2))`,
        [id, user.id, folderId],
      );
      if (!row) throw new NotFoundException();
      await manager.query(
        `UPDATE cloud_items SET folder_id=@1 WHERE message_id=@0;
       IF @@ROWCOUNT=0 AND @1 IS NOT NULL INSERT INTO cloud_items(message_id,folder_id) VALUES(@0,@1)`,
        [id, folderId],
      );
      return { success: true };
    });
  }

  @Get('items')
  async list(
    @CurrentUser() user: User,
    @Query('folder') folder: string,
    @Query('before') before?: string,
  ) {
    if (
      typeof folder !== 'string' ||
      (folder !== 'trash' && !DATABASE_ID.test(folder))
    )
      throw new BadRequestException();
    if (
      before !== undefined &&
      (typeof before !== 'string' || !/^\d{1,18}$/.test(before))
    )
      throw new BadRequestException();
    const query = this.db
      .getRepository(Message)
      .createQueryBuilder('m')
      .innerJoin('cloud_items', 'i', 'i.message_id=m.id')
      .innerJoin('m.conversation', 'c')
      .where("c.type='self' AND c.creatorId=:owner AND m.senderId=:owner", {
        owner: user.id,
      });
    if (folder === 'trash')
      query.andWhere(
        `m.deletedAt IS NOT NULL AND i.recover_until>SYSUTCDATETIME()
        AND (m.type NOT IN ('image','voice','file') OR EXISTS (
          SELECT 1 FROM attachments a WHERE a.message_id=m.id AND a.status='attached'
        ))`,
      );
    else
      query.andWhere('m.deletedAt IS NULL AND i.folder_id=:folder', { folder });
    if (before) query.andWhere('m.sequence<:before', { before });
    const rows = await query.orderBy('m.sequence', 'DESC').limit(51).getMany();
    const items = rows.slice(0, 50).map((m) => ({
      id: m.id,
      conversationId: m.conversationId,
      sequence: m.sequence,
      senderId: m.senderId,
      clientMessageId: m.clientMessageId,
      body: m.editedBody ?? m.body,
      type: m.type,
      content: m.content,
      createdAt: m.createdAt,
      deletedAt: m.deletedAt,
    }));
    return {
      items,
      nextCursor: rows.length > 50 ? items.at(-1)?.sequence : null,
    };
  }

  @Post('items/:id/restore')
  async restore(
    @CurrentUser() user: User,
    @Param('id', new DatabaseIdPipe()) id: string,
  ) {
    const cloud = await this.conversations.cloud(user.id);
    const result = await this.db.transaction(async (manager) => {
      await manager.query(
        "EXEC sp_getapplock @Resource=@0,@LockMode='Exclusive',@LockOwner='Transaction'",
        ['media-quota:' + user.id],
      );
      await this.conversations.requireAccess(manager, cloud.id, user.id, true);
      const [item] = await manager.query<{ size: string }[]>(
        `SELECT COALESCE(a.size,0) AS size FROM messages m
       JOIN cloud_items i ON i.message_id=m.id
       LEFT JOIN attachments a ON a.message_id=m.id AND a.status='attached'
       WHERE m.id=@0 AND m.sender_id=@1 AND m.conversation_id=@2 AND m.deleted_at IS NOT NULL AND i.recover_until>SYSUTCDATETIME()
       AND (m.type NOT IN ('image','voice','file') OR a.id IS NOT NULL)`,
        [id, user.id, cloud.id],
      );
      if (!item) throw new NotFoundException();
      const { limitBytes } = await cloudAccess(manager, user.id);
      if (
        Number(item.size) > 0 &&
        (await attachmentUsage(manager, user.id, cloud.id)) +
          Number(item.size) >
          limitBytes
      )
        throw new HttpException(
          { code: 'CLOUD_QUOTA_EXCEEDED', message: 'Cloud quota exceeded' },
          413,
        );
      await manager.query(
        'UPDATE messages SET deleted_at=NULL WHERE id=@0; UPDATE cloud_items SET recover_until=NULL WHERE message_id=@0',
        [id],
      );
      return { success: true };
    });
    this.events.requestSearchIndex(id);
    return result;
  }
}
