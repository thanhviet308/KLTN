import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Optional,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';
import { CurrentUser, Public, Roles } from '../auth/auth.decorators';
import type { User } from '../database/entities/user.entity';
import type { AiProviderService } from '../ai/ai-provider.service';
import type { RealtimeEvents } from '../realtime/realtime-events.module';
import {
  BusinessService,
  cleanupExpiredPendingOrders,
  ORDER_RATE_LIMIT_PER_MINUTE,
  PENDING_ORDER_TTL_MINUTES,
} from './business.service';

export {
  cleanupExpiredPendingOrders,
  ORDER_RATE_LIMIT_PER_MINUTE,
  PENDING_ORDER_TTL_MINUTES,
};

@Controller('business')
export class BusinessController {
  private readonly service: BusinessService;

  constructor(
    @Inject(BusinessService)
    serviceOrDb: BusinessService | DataSource,
    @Optional() config?: ConfigService,
    @Optional() aiProvider?: AiProviderService,
    @Optional() events?: RealtimeEvents,
  ) {
    this.service =
      serviceOrDb instanceof BusinessService
        ? serviceOrDb
        : new BusinessService(serviceOrDb, config!, aiProvider, events);
  }

  @Get()
  status(@CurrentUser() user: User, @Query('order') order?: string) {
    return this.service.status(user, order);
  }

  @Get('auto-reply')
  getAutoReply(@CurrentUser() user: User) {
    return this.service.getAutoReply(user);
  }

  @Put('auto-reply')
  updateAutoReply(
    @CurrentUser() user: User,
    @Body() body: Record<string, unknown>,
  ) {
    return this.service.updateAutoReply(user, body);
  }

  @Post('auto-reply/preview')
  @HttpCode(200)
  previewAutoReply(
    @CurrentUser() user: User,
    @Body() body: Record<string, unknown>,
  ) {
    return this.service.previewAutoReply(user, body);
  }

  @Post('orders')
  order(
    @CurrentUser() user: User,
    @Body('plan') id: unknown,
    @Body('buyer') buyer?: unknown,
  ) {
    return this.service.order(user, id, buyer);
  }

  @Get('invoices')
  invoices(@CurrentUser() user: User) {
    return this.service.invoices(user);
  }

  @Get('admin/invoices/:code')
  @Roles('admin')
  adminInvoice(@Param('code') code: string) {
    return this.service.adminInvoice(code);
  }

  @Public()
  @Post('sepay')
  @HttpCode(200)
  receive(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    return this.service.receive(authorization, body);
  }
}
