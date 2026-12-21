import type { MigrationInterface, QueryRunner } from 'typeorm';

export class PersonalCloud1796601600000 implements MigrationInterface {
  private async constraints(runner: QueryRunner, cloud: boolean) {
    const privateTypes = cloud ? "('direct', 'self')" : "('direct')";
    const extraShape = cloud
      ? `OR (type = 'self' AND title IS NULL AND direct_user_low_id IS NULL
      AND direct_user_high_id IS NULL AND invite_key IS NULL AND business_sponsor IS NULL)`
      : '';
    await runner.query(`ALTER TABLE conversations DROP CONSTRAINT
      conversations_request_shape, conversations_shape, conversations_type_valid`);
    await runner.query(`ALTER TABLE conversations WITH CHECK ADD
      CONSTRAINT conversations_type_valid CHECK (type IN ${privateTypes} OR type = 'group'),
      CONSTRAINT conversations_shape CHECK (
        (type = 'direct' AND title IS NULL AND direct_user_low_id IS NOT NULL AND direct_user_high_id IS NOT NULL
          AND CONVERT(char(36), direct_user_low_id) < CONVERT(char(36), direct_user_high_id)
          AND creator_id IN (direct_user_low_id, direct_user_high_id))
        OR (type = 'group' AND direct_user_low_id IS NULL AND direct_user_high_id IS NULL
          AND title IS NOT NULL AND LEN(trim(title)) > 0)
        ${extraShape}),
      CONSTRAINT conversations_request_shape CHECK (
        (type IN ${privateTypes} AND client_request_id IS NULL AND creation_fingerprint IS NULL)
        OR (type = 'group' AND ((client_request_id IS NULL AND creation_fingerprint IS NULL)
          OR (client_request_id IS NOT NULL AND LEN(creation_fingerprint) = 64
            AND creation_fingerprint COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9a-f]%'))))`);
  }
  async up(runner: QueryRunner) {
    await this.constraints(runner, true);
    await runner.query(
      "CREATE UNIQUE INDEX conversations_cloud_owner ON conversations(creator_id) WHERE type = 'self'",
    );
  }
  async down(runner: QueryRunner) {
    await runner.query(
      "IF EXISTS (SELECT 1 FROM conversations WHERE type = 'self') THROW 51000, 'Migrate personal Cloud data before rollback.', 1;",
    );
    await runner.query('DROP INDEX conversations_cloud_owner ON conversations');
    await this.constraints(runner, false);
  }
}
