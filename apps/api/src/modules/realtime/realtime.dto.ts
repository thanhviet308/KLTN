import { IsDatabaseId } from '../../common/database-id';
import { IsBoolean, IsIn, IsObject, IsOptional } from 'class-validator';
import { MessageHistoryDto, SendMessageDto } from '../messages/messages.dto';

export class PresenceSocketDto {
  @IsOptional()
  @IsBoolean()
  refresh?: boolean;
}

export class ConversationSocketDto {
  @IsDatabaseId()
  conversationId!: string;
}

export class SendSocketDto extends SendMessageDto {
  @IsDatabaseId()
  conversationId!: string;
}

export class SyncSocketDto extends MessageHistoryDto {
  @IsDatabaseId()
  conversationId!: string;
}

export class ReceiptSocketDto extends ConversationSocketDto {
  @IsDatabaseId()
  messageId!: string;
}

export class TypingSocketDto extends ConversationSocketDto {
  @IsBoolean()
  typing!: boolean;
}

export class WebRtcJoinSocketDto {
  @IsDatabaseId()
  callId!: string;

  @IsOptional()
  @IsBoolean()
  audioEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  videoEnabled?: boolean;
}

export class WebRtcLeaveSocketDto {
  @IsDatabaseId()
  callId!: string;
}

export class WebRtcMediaStateSocketDto {
  @IsDatabaseId()
  callId!: string;

  @IsBoolean()
  audioEnabled!: boolean;

  @IsBoolean()
  videoEnabled!: boolean;
}

export class WebRtcSignalSocketDto {
  @IsDatabaseId()
  callId!: string;

  @IsDatabaseId()
  targetUserId!: string;

  @IsIn(['offer', 'answer', 'ice-candidate'])
  type!: 'offer' | 'answer' | 'ice-candidate';

  @IsObject()
  payload!: Record<string, unknown>;
}
