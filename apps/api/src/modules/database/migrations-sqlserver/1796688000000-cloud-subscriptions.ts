import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CloudSubscriptions1796688000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(`
      CREATE TABLE cloud_orders (
        code varchar(24) NOT NULL PRIMARY KEY,
        user_id uniqueidentifier NOT NULL REFERENCES users(id),
        plan_id varchar(16) NOT NULL CHECK (plan_id IN ('plus_monthly','plus_yearly','max_monthly','max_yearly')),
        amount int NOT NULL CHECK(amount > 0),
        days int NOT NULL CHECK(days IN (30,365)),
        created_at datetime2 NOT NULL DEFAULT SYSUTCDATETIME(),
        transaction_id varchar(40) NULL,
        active_until datetime2 NULL,
        invoice_buyer nvarchar(4000) NULL,
        invoice_issued_at datetime2 NULL,
        invoice_demo_rate tinyint NULL
      );
      CREATE UNIQUE INDEX cloud_transaction ON cloud_orders(transaction_id) WHERE transaction_id IS NOT NULL;
      CREATE INDEX cloud_user_orders ON cloud_orders(user_id,active_until);
      CREATE TABLE cloud_folders (
        id uniqueidentifier NOT NULL PRIMARY KEY DEFAULT NEWSEQUENTIALID(),
        user_id uniqueidentifier NOT NULL REFERENCES users(id),
        name nvarchar(512) NOT NULL
      );
      CREATE INDEX cloud_folder_owner ON cloud_folders(user_id);
      CREATE TABLE cloud_items (
        message_id uniqueidentifier PRIMARY KEY REFERENCES messages(id),
        folder_id uniqueidentifier NULL REFERENCES cloud_folders(id) ON DELETE SET NULL,
        recover_until datetime2 NULL
      );
      CREATE INDEX cloud_folder_items ON cloud_items(folder_id);
      ALTER TABLE attachments DROP CONSTRAINT attachments_size_valid;
      ALTER TABLE attachments ADD CONSTRAINT attachments_size_valid CHECK (size > 0 AND size <= 1073741824);
    `);
  }
  async down(runner: QueryRunner) {
    await runner.query(`
      IF EXISTS (SELECT 1 FROM cloud_orders) OR EXISTS (SELECT 1 FROM cloud_folders)
        OR EXISTS (SELECT 1 FROM cloud_items) OR EXISTS (SELECT 1 FROM attachments WHERE size > 104857600)
        THROW 51000, 'Migrate Cloud subscriptions, folders, trash and large files before rollback.', 1;
      ALTER TABLE attachments DROP CONSTRAINT attachments_size_valid;
      ALTER TABLE attachments ADD CONSTRAINT attachments_size_valid CHECK (size > 0 AND size <= 104857600);
      DROP TABLE cloud_items, cloud_folders, cloud_orders;
    `);
  }
}
