import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Query,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import type { User } from '../database/entities/user.entity';
import {
  cloudAccess,
  cloudConfigs,
  cloudOffers,
} from '../conversations/cloud-storage';
import { BusinessService } from './business.service';

@Controller('cloud')
export class CloudBillingController {
  constructor(
    @Inject(DataSource) private readonly db: DataSource,
    @Inject(BusinessService) private readonly billing: BusinessService,
  ) {}

  @Get('plans')
  async plans(@CurrentUser() user: User, @Query('order') code?: string) {
    const paid =
      typeof code === 'string' && /^PPGC[A-F0-9]{16}$/.test(code)
        ? await this.db.query(
            'SELECT code FROM cloud_orders WHERE user_id=@0 AND code=@1 AND transaction_id IS NOT NULL',
            [user.id, code],
          )
        : [];
    return {
      ...(await cloudAccess(this.db.manager, user.id)),
      plans: cloudOffers(await cloudConfigs(this.db.manager)),
      orderPaid: paid.length > 0,
    };
  }
  @Post('orders')
  order(
    @CurrentUser() user: User,
    @Body('plan') plan: unknown,
    @Body('buyer') buyer?: unknown,
    @Body('revision') revision?: unknown,
  ) {
    return this.billing.order(user, plan, buyer, true, revision);
  }
  @Get('invoices')
  invoices(@CurrentUser() user: User) {
    return this.billing.invoices(user, true);
  }

  @Get('admin/revenue')
  @Roles('admin')
  async revenue(@Query('from') from?: string, @Query('to') to?: string) {
    const bound = (s?: string) => {
      if (s === undefined) return null;
      if (typeof s !== 'string' || !Number.isFinite(Date.parse(s)))
        throw new BadRequestException();
      return new Date(s).toISOString();
    };
    return this.db.query(
      `SELECT plan_id AS planId,COUNT(*) AS orders,
      SUM(CAST(amount AS bigint)) AS revenue FROM cloud_orders
      WHERE transaction_id IS NOT NULL
      AND (@0 IS NULL OR invoice_issued_at >= CONVERT(datetime2,@0,127))
      AND (@1 IS NULL OR invoice_issued_at <= CONVERT(datetime2,@1,127))
      GROUP BY plan_id ORDER BY plan_id`,
      [bound(from), bound(to)],
    );
  }
}
