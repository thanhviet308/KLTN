import type { MigrationInterface, QueryRunner } from 'typeorm';

export class DemoInvoices1796515200000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(`ALTER TABLE business_orders ADD
      invoice_buyer nvarchar(4000) NULL,
      invoice_issued_at datetime2 NULL,
      invoice_demo_rate tinyint NULL`);
  }

  async down(runner: QueryRunner) {
    await runner.query(
      'ALTER TABLE business_orders DROP COLUMN invoice_buyer, invoice_issued_at, invoice_demo_rate',
    );
  }
}
