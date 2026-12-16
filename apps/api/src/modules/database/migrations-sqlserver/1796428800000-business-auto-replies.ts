import type { MigrationInterface, QueryRunner } from 'typeorm';

export class BusinessAutoReplies1796428800000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(
      'DROP INDEX IF EXISTS business_community ON conversations',
    );
    await runner.query(
      'CREATE INDEX business_community ON conversations(business_sponsor) WHERE business_sponsor IS NOT NULL AND deleted_at IS NULL',
    );
    await runner.query(`CREATE TABLE business_auto_replies (
      user_id uniqueidentifier NOT NULL PRIMARY KEY REFERENCES users(id),
      enabled bit NOT NULL DEFAULT 0,
      mode varchar(16) NOT NULL DEFAULT 'outside_hours' CHECK (mode IN ('always', 'outside_hours')),
      start_minute smallint NOT NULL DEFAULT 480 CHECK (start_minute >= 0 AND start_minute < 1440),
      end_minute smallint NOT NULL DEFAULT 1050 CHECK (end_minute >= 0 AND end_minute < 1440),
      timezone_offset smallint NOT NULL DEFAULT 420 CHECK (timezone_offset >= -720 AND timezone_offset <= 840),
      cooldown_hours smallint NOT NULL DEFAULT 6 CHECK (cooldown_hours >= 1 AND cooldown_hours <= 72),
      body nvarchar(max) NOT NULL,
      updated_at datetime2 NOT NULL DEFAULT SYSUTCDATETIME()
    );`);
    await runner.query(`CREATE TABLE business_auto_reply_logs (
      owner_id uniqueidentifier NOT NULL REFERENCES users(id),
      peer_id uniqueidentifier NOT NULL REFERENCES users(id),
      sent_at datetime2 NOT NULL DEFAULT SYSUTCDATETIME(),
      PRIMARY KEY (owner_id, peer_id)
    );`);
  }

  async down(runner: QueryRunner) {
    await runner.query('DROP TABLE business_auto_reply_logs');
    await runner.query('DROP TABLE business_auto_replies');
    await runner.query(
      'DROP INDEX IF EXISTS business_community ON conversations',
    );
    await runner.query(
      'CREATE UNIQUE INDEX business_community ON conversations(business_sponsor) WHERE business_sponsor IS NOT NULL AND deleted_at IS NULL',
    );
  }
}
