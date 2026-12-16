import { IsDatabaseId } from '../../common/database-id';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PageDto } from '../../common/page.dto';

export class AdminDashboardDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value,
  )
  @IsInt()
  @Min(1)
  @Max(365)
  days = 14;

  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;
}

export class AdminUsersDto extends PageDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(0, 100)
  query?: string;

  @IsOptional()
  @IsIn(['active', 'blocked', 'deleted'])
  status?: 'active' | 'blocked' | 'deleted';

  @IsOptional()
  @IsIn(['user', 'admin'])
  role?: 'user' | 'admin';

  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;
}

export class AccountStatusDto {
  @IsIn(['active', 'blocked', 'deleted'])
  status!: 'active' | 'blocked' | 'deleted';
}

export class AccountRoleDto {
  @IsIn(['user', 'admin'])
  role!: 'user' | 'admin';
}

export class AdminAuditLogsDto extends PageDto {
  @IsOptional()
  @IsDatabaseId()
  actorId?: string;

  @IsOptional()
  @IsIn(['user', 'report', 'message', 'attachment', 'call', 'conversation'])
  targetType?: string;

  @IsOptional()
  @IsDatabaseId()
  targetId?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(80)
  action?: string;

  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;
}

export class RetentionPolicyDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value,
  )
  @IsInt()
  @Min(1)
  @Max(3650)
  days!: number;

  @IsIn(['messages', 'attachments', 'both'])
  scope!: 'messages' | 'attachments' | 'both';
}

export class AdminBusinessOrdersDto {
  @IsOptional()
  @IsIn(['all', 'paid', 'pending'])
  status?: 'all' | 'paid' | 'pending';

  @IsOptional()
  @IsIn([
    'all',
    'lite',
    'pro',
    'lite_monthly',
    'lite_yearly',
    'pro_monthly',
    'pro_yearly',
    'monthly',
    'yearly',
  ])
  plan?:
    | 'all'
    | 'lite'
    | 'pro'
    | 'lite_monthly'
    | 'lite_yearly'
    | 'pro_monthly'
    | 'pro_yearly'
    | 'monthly'
    | 'yearly';

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(0, 100)
  query?: string;

  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value,
  )
  @IsInt()
  @Min(1)
  @Max(200)
  limit = 100;
}
