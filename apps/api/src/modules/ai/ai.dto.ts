import { IsDatabaseId } from '../../common/database-id';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class AiRequestDto {
  @IsIn(['summary', 'replies', 'translate'])
  kind!: 'summary' | 'replies' | 'translate';

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsDatabaseId({ each: true })
  messageIds!: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @Matches(/^[a-f0-9]{64}$/, { each: true })
  sourceRevisions!: string[];

  @IsOptional()
  @IsDatabaseId()
  targetMessageId?: string;

  @IsOptional()
  @IsIn(['concise', 'friendly', 'formal'])
  tone?: 'concise' | 'friendly' | 'formal';

  @IsOptional()
  @IsString()
  @IsIn(['vi', 'en', 'ja', 'ko', 'zh', 'fr'])
  language?: string;
}

export class AiChatTurnDto {
  @IsIn(['user', 'model'])
  role!: 'user' | 'model';

  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  text!: string;
}

export class AiChatRequestDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => AiChatTurnDto)
  messages!: AiChatTurnDto[];
}

export interface AiResult {
  summary: string;
  decisions: string[];
  tasks: string[];
  replies: string[];
  translation: string;
}

export interface AiChatResult {
  reply: string;
  suggestions: string[];
}

export class AiTranscribeDto {
  @IsOptional()
  @IsString()
  @IsIn(['vi', 'en', 'ja', 'ko', 'zh', 'fr'])
  translateTo?: 'vi' | 'en' | 'ja' | 'ko' | 'zh' | 'fr';

  @IsOptional()
  @IsBoolean()
  includeReplies?: boolean;

  @IsOptional()
  @IsIn(['concise', 'friendly', 'formal'])
  tone?: 'concise' | 'friendly' | 'formal';
}

export interface AiTranscriptResult {
  transcript: string;
  language: string;
  translation: string;
  replies: string[];
}
