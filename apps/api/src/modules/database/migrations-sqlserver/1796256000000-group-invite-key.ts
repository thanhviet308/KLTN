import type { MigrationInterface, QueryRunner } from 'typeorm';

export class GroupInviteKey1796256000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(
      'ALTER TABLE conversations ADD invite_key uniqueidentifier NULL',
    );
  }
  async down(runner: QueryRunner) {
    await runner.query('ALTER TABLE conversations DROP COLUMN invite_key');
  }
}
