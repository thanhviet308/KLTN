import type { MigrationInterface, QueryRunner } from 'typeorm';

// Existing rows remain inert until the device registers its authenticated session.
export class PushDevices1796860800000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(`ALTER TABLE device_tokens ADD
 session_id uniqueidentifier NULL,
 destination nvarchar(max) NULL,
 muted nvarchar(max) NULL;`);
    await runner.query(
      'CREATE INDEX device_tokens_session_idx ON device_tokens(session_id) WHERE session_id IS NOT NULL',
    );
  }
  async down(runner: QueryRunner) {
    await runner.query(
      'DROP INDEX device_tokens_session_idx ON device_tokens; ALTER TABLE device_tokens DROP COLUMN session_id, destination, muted;',
    );
  }
}
