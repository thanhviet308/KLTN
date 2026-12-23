import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CompactSearch1796947200000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    // Older API instances still write JSON. Compact only rows whose complete
    // token set is present in the searchable table in the same conversation.
    await runner.query(`
      UPDATE i SET tokens = N'[]'
      FROM dbo.message_search_index i
      JOIN dbo.messages m ON m.id = i.message_id
      WHERE i.tokens <> N'[]' AND NOT EXISTS (
        SELECT 1 FROM OPENJSON(i.tokens) j
        WHERE j.[type] <> 1 OR LEN(j.[value]) <> 64 OR NOT EXISTS (
          SELECT 1 FROM dbo.message_search_tokens t
          WHERE t.conversation_id = m.conversation_id AND t.message_id = i.message_id
            AND t.token_hash = j.[value]
        )
      );
      CREATE INDEX attachments_uploader_status_idx
        ON dbo.attachments(uploader_id, status, conversation_id)
        INCLUDE (message_id, size) WITH (DROP_EXISTING = ON);
    `);
  }

  async down(runner: QueryRunner) {
    await runner.query(`
      CREATE INDEX attachments_uploader_status_idx
        ON dbo.attachments(uploader_id, status) WITH (DROP_EXISTING = ON);
      UPDATE i SET tokens = N'[' + restored.hashes + N']'
      FROM dbo.message_search_index i
      JOIN (
        SELECT message_id,
          STRING_AGG(CAST(QUOTENAME(token_hash, '"') AS nvarchar(max)), N',')
            WITHIN GROUP (ORDER BY token_hash) AS hashes
        FROM dbo.message_search_tokens GROUP BY message_id
      ) restored ON restored.message_id = i.message_id
      WHERE i.tokens = N'[]';
    `);
  }
}
