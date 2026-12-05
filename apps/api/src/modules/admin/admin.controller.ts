import { DatabaseIdPipe } from '../../common/database-id';
import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import type { AuthRequest } from '../auth/auth.decorators';
import type { User } from '../database/entities/user.entity';
import { AccountsService } from './accounts.service';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- Runtime validation metadata.
import {
  AccountRoleDto,
  AccountStatusDto,
  AdminAuditLogsDto,
  AdminBusinessOrdersDto,
  AdminDashboardDto,
  AdminUsersDto,
  RetentionPolicyDto,
} from './admin.dto';

const uuid = () => new DatabaseIdPipe();

@Controller()
export class AdminController {
  constructor(
    @Inject(AccountsService) private readonly accounts: AccountsService,
  ) {}

  @Get('admin/dashboard')
  @Roles('admin')
  dashboard(@CurrentUser() user: User, @Query() input: AdminDashboardDto) {
    return this.accounts.dashboard(user, input);
  }

  @Get('admin/users')
  @Roles('admin')
  users(@CurrentUser() user: User, @Query() input: AdminUsersDto) {
    return this.accounts.users(user, input);
  }

  @Get('admin/users/:id/overview')
  @Roles('admin')
  userOverview(@CurrentUser() user: User, @Param('id', uuid()) id: string) {
    return this.accounts.userOverview(user, id);
  }

  @Patch('admin/users/:id/status')
  @Roles('admin')
  status(
    @CurrentUser() user: User,
    @Param('id', uuid()) id: string,
    @Body() input: AccountStatusDto,
  ) {
    return this.accounts.status(user, id, input.status);
  }

  @Patch('admin/users/:id/role')
  @Roles('admin')
  role(
    @CurrentUser() user: User,
    @Param('id', uuid()) id: string,
    @Body() input: AccountRoleDto,
  ) {
    return this.accounts.role(user, id, input.role);
  }

  @Delete('admin/content/:targetType/:id')
  @Roles('admin')
  deleteContent(
    @CurrentUser() user: User,
    @Param('targetType') targetType: 'message' | 'attachment',
    @Param('id', uuid()) id: string,
  ) {
    return this.accounts.deleteContent(user, targetType, id);
  }

  @Get('admin/audit-logs')
  @Roles('admin')
  auditLogs(@CurrentUser() user: User, @Query() input: AdminAuditLogsDto) {
    return this.accounts.auditLogs(user, input);
  }

  @Get('admin/users/:id/export')
  @Roles('admin')
  exportUserLog(@CurrentUser() user: User, @Param('id', uuid()) id: string) {
    return this.accounts.exportUserLog(user, id);
  }

  @Post('admin/compliance/retention')
  @Roles('admin')
  applyRetention(@CurrentUser() user: User, @Body() input: RetentionPolicyDto) {
    return this.accounts.applyRetention(user, input);
  }

  @Get('admin/business/orders')
  @Roles('admin')
  businessOrders(
    @CurrentUser() user: User,
    @Query() input: AdminBusinessOrdersDto,
  ) {
    return this.accounts.businessOrders(user, input);
  }

  @Get('auth/sessions')
  sessions(@Req() request: AuthRequest) {
    return this.accounts.sessions(
      request.principal.user.id,
      request.principal.sessionId,
    );
  }

  @Delete('auth/sessions')
  revokeOtherSessions(@Req() request: AuthRequest) {
    return this.accounts.revokeOtherSessions(
      request.principal.user.id,
      request.principal.sessionId,
    );
  }

  @Delete('auth/sessions/:id')
  revoke(@CurrentUser() user: User, @Param('id', uuid()) id: string) {
    return this.accounts.revoke(user.id, id);
  }
}
