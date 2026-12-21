import { DatabaseIdPipe } from '../../common/database-id';
import { randomUUID } from 'node:crypto';
import {
  Body,
  BadRequestException,
  HttpException,
  Req,
  Res,
  StreamableFile,
  Controller,
  Get,
  Delete,
  Patch,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../auth/auth.decorators';
import type { User } from '../database/entities/user.entity';
import type { Request, Response } from 'express';
import { ChatFilesService } from './chat-files.service';
import { MessagesService } from './messages.service';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- Runtime validation metadata.
import { ForwardDto } from '../workspace/workspace.dto';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- DTO runtime metadata.
import {
  SendMessageDto,
  MessageHistoryDto,
  MessageReceiptDto,
  EditMessageDto,
  MessageReactionDto,
  UploadMessageDto,
} from './messages.dto';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- DTO runtime metadata.
import { PageDto } from '../../common/page.dto';

const uuid = () => new DatabaseIdPipe();

@Controller('conversations/:conversationId')
export class MessagesController {
  @Post('messages/:messageId/forward')
  async forward(
    @CurrentUser() user: User,
    @Param('conversationId', uuid()) id: string,
    @Param('messageId', uuid()) messageId: string,
    @Body() input: ForwardDto,
  ) {
    const { message } = await this.messages.get(user.id, id, messageId);
    if (message.deletedAt || message.type === 'call')
      throw new BadRequestException('Message cannot be forwarded');
    const source = {
      conversationId: id,
      messageId,
      body: message.body,
      editedAt: message.editedAt?.toISOString() ?? null,
    };
    if (message.type === 'text' || message.type === 'location')
      return this.messages.send(
        user.id,
        input.conversationId,
        {
          clientMessageId: input.clientMessageId,
          type: message.type,
          ...(message.type === 'text'
            ? { body: message.body! }
            : {
                location: {
                  latitude: message.content!.latitude!,
                  longitude: message.content!.longitude!,
                },
              }),
        },
        undefined,
        source,
      );
    const attachment = await this.messages.attachment(user.id, id, messageId);
    const { maxFileBytes } = await this.messages.authorizeUpload(
      user.id,
      input.conversationId,
    );
    if (Number(attachment.size) > maxFileBytes) {
      throw new HttpException(
        {
          code: 'FILE_TOO_LARGE',
          message: `Tệp vượt quá giới hạn gói hiện tại (${Math.round(maxFileBytes / (1024 * 1024))} MB).`,
        },
        413,
      );
    }
    const key = await this.files.copy(attachment.objectKey);
    const copyId = key.startsWith('parts:') ? randomUUID() : key;
    try {
      const result = await this.messages.send(
        user.id,
        input.conversationId,
        { clientMessageId: input.clientMessageId, type: 'text' },
        {
          id: copyId,
          objectKey: key,
          fileName: attachment.fileName,
          mimeType: attachment.mimeType,
          size: Number(attachment.size),
          sha256: message.content!.sha256!,
          type: message.type,
          durationSeconds:
            message.type === 'voice'
              ? message.content?.durationSeconds
              : undefined,
        },
        source,
      );
      if (result.message.content?.attachmentId !== copyId)
        await this.files.remove(key).catch(() => undefined);
      return result;
    } catch (error) {
      await this.files.remove(key).catch(() => undefined);
      throw error;
    }
  }
  @Put('messages/:messageId/reaction')
  react(
    @CurrentUser() user: User,
    @Param('conversationId', uuid()) id: string,
    @Param('messageId', uuid()) messageId: string,
    @Body() input: MessageReactionDto,
  ) {
    return this.messages.react(
      user.id,
      id.toLowerCase(),
      messageId.toLowerCase(),
      input.emoji,
    );
  }

  @Delete('messages/:messageId/reaction')
  removeReaction(
    @CurrentUser() user: User,
    @Param('conversationId', uuid()) id: string,
    @Param('messageId', uuid()) messageId: string,
  ) {
    return this.messages.react(
      user.id,
      id.toLowerCase(),
      messageId.toLowerCase(),
      null,
    );
  }

  @Get('messages/:messageId/reactions')
  reactions(
    @CurrentUser() user: User,
    @Param('conversationId', uuid()) id: string,
    @Param('messageId', uuid()) messageId: string,
  ) {
    return this.messages.reactions(
      user.id,
      id.toLowerCase(),
      messageId.toLowerCase(),
    );
  }
  constructor(
    @Inject(MessagesService) private readonly messages: MessagesService,
    @Inject(ChatFilesService) private readonly files: ChatFilesService,
  ) {}

  @Post('messages/upload')
  @HttpCode(200)
  async upload(
    @CurrentUser() user: User,
    @Param('conversationId', uuid()) id: string,
    @Query() input: UploadMessageDto,
    @Req() request: Request,
  ) {
    id = id.toLowerCase();
    const { maxFileBytes, originalImages } =
      await this.messages.authorizeUpload(user.id, id);
    const media = await this.files.receive(
      request,
      input,
      maxFileBytes,
      originalImages,
    );
    try {
      const result = await this.messages.send(
        user.id,
        id,
        { clientMessageId: input.clientMessageId.toLowerCase(), type: 'text' },
        {
          ...media,
          durationSeconds:
            media.type === 'voice' ? input.durationSeconds : undefined,
        },
      );
      if (result.message.content?.attachmentId !== media.id)
        await this.files.remove(media.objectKey).catch(() => undefined);
      return result;
    } catch (error) {
      await this.files.remove(media.objectKey).catch(() => undefined);
      throw error;
    }
  }

  @Get('messages/:messageId/file')
  async file(
    @CurrentUser() user: User,
    @Param('conversationId', uuid()) id: string,
    @Param('messageId', uuid()) messageId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const attachment = await this.messages.attachment(
      user.id,
      id.toLowerCase(),
      messageId.toLowerCase(),
    );
    if (attachment.mimeType.startsWith('image/')) {
      response.setHeader('Cache-Control', 'private, no-cache');
      response.setHeader('ETag', `"image-${attachment.id}"`);
      if (response.req.fresh) {
        response.status(304);
        return;
      }
    } else {
      response.setHeader('Cache-Control', 'private, no-store');
    }
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(await this.files.stream(attachment.objectKey), {
      type: attachment.mimeType,
      disposition: `attachment; filename*=UTF-8''${encodeURIComponent(attachment.fileName).replace(/'/g, '%27')}`,
      length: Number(attachment.size),
    });
  }

  @Post('messages')
  @HttpCode(200)
  send(
    @CurrentUser() user: User,
    @Param('conversationId', uuid()) id: string,
    @Body() input: SendMessageDto,
  ) {
    return this.messages.send(user.id, id.toLowerCase(), input);
  }

  @Get('messages')
  history(
    @CurrentUser() user: User,
    @Param('conversationId', uuid()) id: string,
    @Query() input: MessageHistoryDto,
  ) {
    return this.messages.history(user.id, id.toLowerCase(), input);
  }

  @Post('messages/delivered')
  @HttpCode(200)
  delivered(
    @CurrentUser() user: User,
    @Param('conversationId', uuid()) id: string,
    @Body() input: MessageReceiptDto,
  ) {
    return this.messages.receipt(
      user.id,
      id.toLowerCase(),
      input.messageId,
      false,
    );
  }

  @Post('messages/read')
  @HttpCode(200)
  read(
    @CurrentUser() user: User,
    @Param('conversationId', uuid()) id: string,
    @Body() input: MessageReceiptDto,
  ) {
    return this.messages.receipt(
      user.id,
      id.toLowerCase(),
      input.messageId,
      true,
    );
  }

  @Get('messages/:messageId/receipts')
  receipts(
    @CurrentUser() user: User,
    @Param('conversationId', uuid()) id: string,
    @Param('messageId', uuid()) messageId: string,
    @Query() input: PageDto,
  ) {
    return this.messages.receipts(
      user.id,
      id.toLowerCase(),
      messageId.toLowerCase(),
      input,
    );
  }

  @Get('messages/:messageId')
  get(
    @CurrentUser() user: User,
    @Param('conversationId', uuid()) id: string,
    @Param('messageId', uuid()) messageId: string,
  ) {
    return this.messages.get(
      user.id,
      id.toLowerCase(),
      messageId.toLowerCase(),
    );
  }

  @Patch('messages/:messageId')
  edit(
    @CurrentUser() user: User,
    @Param('conversationId', uuid()) id: string,
    @Param('messageId', uuid()) messageId: string,
    @Body() input: EditMessageDto,
  ) {
    return this.messages.edit(
      user.id,
      id.toLowerCase(),
      messageId.toLowerCase(),
      input,
    );
  }

  @Delete('messages/:messageId')
  remove(
    @CurrentUser() user: User,
    @Param('conversationId', uuid()) id: string,
    @Param('messageId', uuid()) messageId: string,
  ) {
    return this.messages.remove(
      user.id,
      id.toLowerCase(),
      messageId.toLowerCase(),
    );
  }
}
