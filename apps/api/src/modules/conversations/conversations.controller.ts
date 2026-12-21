import { ConfigService } from '@nestjs/config';
import QRCode from 'qrcode';
import { BadRequestException } from '@nestjs/common';
import { DatabaseIdPipe } from '../../common/database-id';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../auth/auth.decorators';
import type { User } from '../database/entities/user.entity';
import { ConversationsService } from './conversations.service';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- Runtime DTO metadata for validation.
import {
  CreateConversationDto,
  UpdateConversationDto,
  AddConversationMemberDto,
  UpdateConversationMemberDto,
  TransferOwnershipDto,
  ConversationBackgroundDto,
  ConversationNicknameDto,
} from './conversations.dto';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- Runtime DTO metadata for validation.
import { PageDto } from '../../common/page.dto';

const uuid = () => new DatabaseIdPipe();

@Controller('conversations')
export class ConversationsController {
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(ConversationsService)
    private readonly conversations: ConversationsService,
  ) {}

  @Post()
  @HttpCode(200)
  create(@CurrentUser() user: User, @Body() input: CreateConversationDto) {
    return this.conversations.create(user.id, input);
  }

  @Get()
  list(@CurrentUser() user: User, @Query() input: PageDto) {
    return this.conversations.list(user.id, input);
  }

  @Get('cloud')
  cloud(@CurrentUser() user: User) {
    return this.conversations.cloud(user.id);
  }

  @Get(':id')
  get(@CurrentUser() user: User, @Param('id', uuid()) id: string) {
    return this.conversations.get(user.id, id.toLowerCase());
  }

  @Patch(':id')
  rename(
    @CurrentUser() user: User,
    @Param('id', uuid()) id: string,
    @Body() input: UpdateConversationDto,
  ) {
    return this.conversations.rename(user.id, id.toLowerCase(), input.title);
  }

  @Get(':id/members')
  members(
    @CurrentUser() user: User,
    @Param('id', uuid()) id: string,
    @Query() input: PageDto,
  ) {
    return this.conversations.members(user.id, id.toLowerCase(), input);
  }

  @Patch(':id/background')
  background(
    @CurrentUser() user: User,
    @Param('id', uuid()) id: string,
    @Body() input: ConversationBackgroundDto,
  ) {
    return this.conversations.background(
      user.id,
      id.toLowerCase(),
      input.background,
    );
  }

  @Patch(':id/members/:userId/nickname')
  nickname(
    @CurrentUser() user: User,
    @Param('id', uuid()) id: string,
    @Param('userId', uuid()) userId: string,
    @Body() input: ConversationNicknameDto,
  ) {
    return this.conversations.nickname(
      user.id,
      id.toLowerCase(),
      userId.toLowerCase(),
      input.nickname,
    );
  }

  @Post(':id/community')
  upgradeCommunity(@CurrentUser() user: User, @Param('id', uuid()) id: string) {
    return this.conversations.upgradeCommunity(user.id, id);
  }

  @Post(':id/invite')
  async invite(@CurrentUser() user: User, @Param('id', uuid()) id: string) {
    const key = await this.conversations.groupInvite(user.id, id);
    const url =
      this.config.getOrThrow<string>('WEB_ORIGIN') + '/#join=' + id + '.' + key;
    return {
      url,
      image: await QRCode.toDataURL(url, {
        width: 360,
        margin: 1,
        errorCorrectionLevel: 'H',
      }),
    };
  }

  @Delete(':id/invite')
  @HttpCode(204)
  async resetInvite(
    @CurrentUser() user: User,
    @Param('id', uuid()) id: string,
  ) {
    await this.conversations.groupInvite(user.id, id, true);
  }

  @Post('invites/join')
  async joinInvite(@CurrentUser() user: User, @Body('token') token: unknown) {
    const uuidPattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const parts = typeof token === 'string' ? token.split('.') : [];
    const [id, key] = parts;
    if (
      parts.length !== 2 ||
      !id ||
      !key ||
      !uuidPattern.test(id) ||
      !uuidPattern.test(key)
    )
      throw new BadRequestException('Invalid group invite');
    await this.conversations.joinInvite(id, key, user.id);
    return { id };
  }

  @Post(':id/members')
  @HttpCode(200)
  add(
    @CurrentUser() user: User,
    @Param('id', uuid()) id: string,
    @Body() input: AddConversationMemberDto,
  ) {
    return this.conversations.addMember(
      user.id,
      id.toLowerCase(),
      input.userId,
    );
  }

  @Delete(':id/members/:userId')
  @HttpCode(204)
  remove(
    @CurrentUser() user: User,
    @Param('id', uuid()) id: string,
    @Param('userId', uuid()) userId: string,
  ) {
    return this.conversations.removeMember(
      user.id,
      id.toLowerCase(),
      userId.toLowerCase(),
    );
  }

  @Patch(':id/members/:userId')
  role(
    @CurrentUser() user: User,
    @Param('id', uuid()) id: string,
    @Param('userId', uuid()) userId: string,
    @Body() input: UpdateConversationMemberDto,
  ) {
    return this.conversations.role(
      user.id,
      id.toLowerCase(),
      userId.toLowerCase(),
      input.role,
    );
  }

  @Post(':id/transfer-ownership')
  @HttpCode(200)
  transfer(
    @CurrentUser() user: User,
    @Param('id', uuid()) id: string,
    @Body() input: TransferOwnershipDto,
  ) {
    return this.conversations.transfer(user.id, id.toLowerCase(), input.userId);
  }

  @Delete(':id/history')
  @HttpCode(200)
  clearHistory(@CurrentUser() user: User, @Param('id', uuid()) id: string) {
    return this.conversations.clearHistory(user.id, id.toLowerCase());
  }

  @Delete(':id')
  @HttpCode(200)
  dissolve(@CurrentUser() user: User, @Param('id', uuid()) id: string) {
    return this.conversations.dissolve(user.id, id.toLowerCase());
  }
}
