import type { MigrationInterface, QueryRunner } from 'typeorm';

export class BusinessSubscriptions1796342400000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(`CREATE TABLE business_orders (
      code varchar(24) NOT NULL PRIMARY KEY,
      user_id uniqueidentifier NOT NULL REFERENCES users(id),
      plan_id varchar(12) NOT NULL,
      amount int NOT NULL CHECK(amount > 0),
      days int NOT NULL CHECK(days > 0),
      created_at datetime2 NOT NULL DEFAULT SYSUTCDATETIME(),
      transaction_id varchar(40) NULL,
      active_until datetime2 NULL
    );
    CREATE UNIQUE INDEX business_transaction ON business_orders(transaction_id) WHERE transaction_id IS NOT NULL;
    CREATE INDEX business_user_orders ON business_orders(user_id, active_until);
    ALTER TABLE conversations ADD business_sponsor uniqueidentifier NULL CONSTRAINT FK_conversations_business_sponsor REFERENCES users(id); `);
    await runner.query(
      'CREATE UNIQUE INDEX business_community ON conversations(business_sponsor) WHERE business_sponsor IS NOT NULL AND deleted_at IS NULL',
    );
  }

  async down(runner: QueryRunner) {
    await runner.query('DROP INDEX business_community ON conversations');
    await runner.query(
      'ALTER TABLE conversations DROP CONSTRAINT FK_conversations_business_sponsor',
    );
    await runner.query(
      'ALTER TABLE conversations DROP COLUMN business_sponsor',
    );
    await runner.query('DROP TABLE business_orders');
  }
}
