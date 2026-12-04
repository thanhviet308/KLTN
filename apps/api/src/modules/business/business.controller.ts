import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Query,
  HttpCode,
  Inject,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { DataSource } from 'typeorm';
import { CurrentUser, Public } from '../auth/auth.decorators';
import type { User } from '../database/entities/user.entity';

const plans = [
  { id: 'monthly', amount: 29000, days: 30 },
  { id: 'yearly', amount: 290000, days: 365 },
] as const;

@Controller('business')
export class BusinessController {
  constructor(
    @Inject(DataSource) private readonly db: DataSource,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  @Get()
  async status(@CurrentUser() user: User, @Query('order') order?: string) {
    const [row] = await this.db.query(
      'SELECT MAX(active_until) AS expiresAt FROM business_orders WHERE user_id=@0',
      [user.id],
    );
    const paid =
      typeof order === 'string' && /^PPG[A-F0-9]{16}$/.test(order)
        ? await this.db.query(
            'SELECT code FROM business_orders WHERE code=@0 AND user_id=@1 AND transaction_id IS NOT NULL',
            [order, user.id],
          )
        : [];
    return { plans, expiresAt: row.expiresAt, orderPaid: paid.length > 0 };
  }

  @Post('orders')
  async order(@CurrentUser() user: User, @Body('plan') id: unknown) {
    const plan = plans.find((item) => item.id === id);
    if (!plan) throw new BadRequestException('Invalid plan');
    const bank = this.config.get<string>('SEPAY_BANK');
    const account = this.config.get<string>('SEPAY_ACCOUNT');
    if (!bank || !account || !this.config.get('SEPAY_WEBHOOK_KEY'))
      throw new ServiceUnavailableException({
        code: 'PAYMENT_UNAVAILABLE',
        message: 'Payments are not configured',
      });
    const code = await this.db.transaction(async (manager) => {
      await manager.query(
        'SELECT id FROM users WITH (UPDLOCK,HOLDLOCK) WHERE id=@0',
        [user.id],
      );
      const [existing] = await manager.query(
        'SELECT TOP 1 code FROM business_orders WHERE user_id=@0 AND plan_id=@1 AND transaction_id IS NULL AND created_at>DATEADD(day,-1,SYSUTCDATETIME()) ORDER BY created_at DESC',
        [user.id, plan.id],
      );
      if (existing) return String(existing.code);
      const newCode = 'PPG' + randomBytes(8).toString('hex').toUpperCase();
      await manager.query(
        'INSERT INTO business_orders(code,user_id,plan_id,amount,days) VALUES (@0,@1,@2,@3,@4)',
        [newCode, user.id, plan.id, plan.amount, plan.days],
      );
      return newCode;
    });
    const query = new URLSearchParams({
      bank,
      acc: account,
      amount: String(plan.amount),
      des: code,
    });
    return {
      code,
      amount: plan.amount,
      bank,
      account,
      qrUrl: 'https://vietqr.app/img?' + query,
    };
  }

  @Public()
  @Post('sepay')
  @HttpCode(200)
  async receive(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    const key = this.config.get<string>('SEPAY_WEBHOOK_KEY');
    const digest = (value: string) =>
      createHash('sha256').update(value).digest();
    if (
      !key ||
      !authorization ||
      !timingSafeEqual(digest(authorization), digest('Apikey ' + key))
    )
      throw new UnauthorizedException();
    const account = this.config.get<string>('SEPAY_ACCOUNT');
    if (
      !account ||
      body.transferType !== 'in' ||
      body.accountNumber !== account
    )
      return { success: true };
    const transactionId = String(body.id ?? '');
    if (!/^\d{1,40}$/.test(transactionId))
      throw new BadRequestException('Invalid transaction');
    const code =
      typeof body.code === 'string' && /^PPG[A-F0-9]{16}$/i.test(body.code)
        ? body.code.toUpperCase()
        : String(body.content ?? '')
            .toUpperCase()
            .match(/\bPPG[A-F0-9]{16}\b/)?.[0];
    if (!code) return { success: true };
    await this.db.transaction(async (manager) => {
      const [order] = await manager.query(
        'SELECT user_id FROM business_orders WHERE code=@0',
        [code],
      );
      if (!order) return;
      // Serialize renewals for this account before extending its existing term.
      await manager.query(
        'SELECT id FROM users WITH (UPDLOCK,HOLDLOCK) WHERE id=@0',
        [order.user_id],
      );
      await manager.query(
        `UPDATE business_orders SET transaction_id=@1,
        active_until=DATEADD(day,days,COALESCE((SELECT MAX(active_until) FROM business_orders WHERE user_id=@3 AND active_until>SYSUTCDATETIME()),SYSUTCDATETIME()))
        WHERE code=@0 AND transaction_id IS NULL AND amount=@2
        AND NOT EXISTS (SELECT 1 FROM business_orders WHERE transaction_id=@1)`,
        [
          code,
          transactionId,
          Number.isSafeInteger(body.transferAmount) ? body.transferAmount : -1,
          order.user_id,
        ],
      );
    });
    return { success: true };
  }
}
