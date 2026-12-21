import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CloudAdmin1796774400000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(`
      CREATE TABLE cloud_plans (
        tier varchar(4) PRIMARY KEY CHECK(tier IN ('plus','max')),
        monthly int NOT NULL CHECK(monthly BETWEEN 1000 AND 100000000),
        yearly int NOT NULL CHECK(yearly BETWEEN 1000 AND 100000000),
        quota_gb int NOT NULL CHECK(quota_gb BETWEEN 1 AND 10240),
        max_file_mb int NOT NULL CHECK(max_file_mb BETWEEN 21 AND 1024),
        trash_days int NOT NULL CHECK(trash_days BETWEEN 1 AND 365),
        enabled bit NOT NULL DEFAULT 1,
        revision int NOT NULL DEFAULT 1
      );
      INSERT INTO cloud_plans(tier,monthly,yearly,quota_gb,max_file_mb,trash_days)
      VALUES ('plus',15000,149000,20,200,7),('max',39000,389000,100,1024,30);
      CREATE TABLE cloud_grants (
        id uniqueidentifier PRIMARY KEY DEFAULT NEWSEQUENTIALID(),
        user_id uniqueidentifier NOT NULL REFERENCES users(id),
        tier varchar(4) NOT NULL REFERENCES cloud_plans(tier),
        actor_id uniqueidentifier NOT NULL REFERENCES users(id),
        days int NOT NULL CHECK(days BETWEEN 1 AND 3650),
        created_at datetime2 NOT NULL DEFAULT SYSUTCDATETIME(),
        active_until datetime2 NOT NULL,
        revoked_at datetime2 NULL
      );
      CREATE INDEX cloud_grants_owner ON cloud_grants(user_id,active_until);
      ALTER TABLE cloud_orders ADD revoked_at datetime2 NULL;
      CREATE INDEX cloud_orders_history ON cloud_orders(created_at DESC,code);
    `);
    await runner.query(`CREATE VIEW cloud_terms AS
      SELECT user_id, CASE WHEN LEFT(plan_id,4)='max_' THEN 'max' ELSE 'plus' END AS tier,
       invoice_issued_at AS started_at, active_until, revoked_at, 'payment' AS source
      FROM cloud_orders WHERE transaction_id IS NOT NULL
      UNION ALL
      SELECT user_id,tier,created_at,active_until,revoked_at,'manual' FROM cloud_grants`);
  }
  async down(runner: QueryRunner) {
    await runner.query(`
      IF EXISTS (SELECT 1 FROM cloud_plans WHERE revision>1)
        OR EXISTS (SELECT 1 FROM cloud_grants) OR EXISTS (SELECT 1 FROM cloud_orders WHERE revoked_at IS NOT NULL)
        THROW 51000, 'Preserve Cloud plan changes and grants before rollback.', 1;
      DROP VIEW cloud_terms;
      DROP INDEX cloud_orders_history ON cloud_orders;
      ALTER TABLE cloud_orders DROP COLUMN revoked_at;
      DROP TABLE cloud_grants,cloud_plans;
    `);
  }
}
