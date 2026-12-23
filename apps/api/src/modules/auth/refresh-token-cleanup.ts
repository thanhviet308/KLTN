import { Inject, Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Injectable()
export class RefreshTokenCleanup implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RefreshTokenCleanup.name);
  private timer?: NodeJS.Timeout;

  constructor(@Inject(DataSource) private readonly db: DataSource) {}

  onModuleInit() {
    this.timer = setInterval(
      () => {
        void this.prune().catch(() =>
          this.logger.error('REFRESH_CLEANUP_FAILED'),
        );
      },
      60 * 60 * 1000,
    ).unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async prune() {
    // Rotation history detects replay on live sessions. Keep the most recent
    // issuance even after expiry for the admin session activity display.
    await this.db.query(`
      DECLARE @cutoff datetimeoffset = DATEADD(day, -30, SYSDATETIMEOFFSET());
      DELETE TOP (500) t
      FROM dbo.session_refresh_tokens t
      JOIN dbo.sessions s ON s.id = t.session_id
      WHERE (s.expires_at < @cutoff OR s.revoked_at < @cutoff)
        AND t.consumed_at < @cutoff
        AND EXISTS (
          SELECT 1 FROM dbo.session_refresh_tokens newer
          WHERE newer.session_id = t.session_id AND newer.created_at > t.created_at
        )`);
  }
}
