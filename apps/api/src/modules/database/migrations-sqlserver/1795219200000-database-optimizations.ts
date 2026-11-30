import type { MigrationInterface, QueryRunner } from 'typeorm';

export class DatabaseOptimizations1795219200000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    // 1. Replace local-time GETDATE() defaults on datetimeoffset columns with SYSDATETIMEOFFSET().
    await runner.query(`
DECLARE @sql nvarchar(max) = N'';
SELECT @sql += N'ALTER TABLE ' + QUOTENAME(s.name) + N'.' + QUOTENAME(t.name)
  + N' DROP CONSTRAINT ' + QUOTENAME(dc.name) + N';' + CHAR(10)
  + N'ALTER TABLE ' + QUOTENAME(s.name) + N'.' + QUOTENAME(t.name)
  + N' ADD CONSTRAINT ' + QUOTENAME(dc.name)
  + N' DEFAULT SYSDATETIMEOFFSET() FOR ' + QUOTENAME(c.name) + N';' + CHAR(10)
FROM sys.default_constraints dc
JOIN sys.columns c ON c.object_id = dc.parent_object_id AND c.column_id = dc.parent_column_id
JOIN sys.tables t ON t.object_id = dc.parent_object_id
JOIN sys.schemas s ON s.schema_id = t.schema_id
JOIN sys.types ty ON ty.user_type_id = c.user_type_id
WHERE s.name = 'dbo'
  AND ty.name = 'datetimeoffset'
  AND LOWER(dc.definition) LIKE '%getdate()%';
IF LEN(@sql) > 0 EXEC sp_executesql @sql;
`);

    // 2. Replace random NEWID() default on group_polls.id with NEWSEQUENTIALID() to reduce index fragmentation.
    await runner.query(`
DECLARE @pollSql nvarchar(max) = N'';
SELECT @pollSql += N'ALTER TABLE dbo.group_polls DROP CONSTRAINT ' + QUOTENAME(dc.name) + N';' + CHAR(10)
  + N'ALTER TABLE dbo.group_polls ADD CONSTRAINT ' + QUOTENAME(dc.name) + N' DEFAULT NEWSEQUENTIALID() FOR [id];' + CHAR(10)
FROM sys.default_constraints dc
JOIN sys.columns c ON c.object_id = dc.parent_object_id AND c.column_id = dc.parent_column_id
WHERE dc.parent_object_id = OBJECT_ID('dbo.group_polls')
  AND c.name = 'id'
  AND LOWER(dc.definition) LIKE '%newid()%';
IF LEN(@pollSql) > 0 EXEC sp_executesql @pollSql;
`);

    // 3. Enforce pair ordering and target_id consistency with CHECK constraints.
    await runner.query(`
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'friendships_pair_ordered' AND parent_object_id = OBJECT_ID('dbo.friendships'))
  ALTER TABLE dbo.friendships ADD CONSTRAINT friendships_pair_ordered CHECK (
    CONVERT(char(36), pair_low_id) < CONVERT(char(36), pair_high_id)
    AND ((pair_low_id = requester_id AND pair_high_id = recipient_id)
      OR (pair_low_id = recipient_id AND pair_high_id = requester_id))
  );

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'message_requests_pair_ordered' AND parent_object_id = OBJECT_ID('dbo.message_requests'))
  ALTER TABLE dbo.message_requests ADD CONSTRAINT message_requests_pair_ordered CHECK (
    CONVERT(char(36), pair_low_id) < CONVERT(char(36), pair_high_id)
    AND ((pair_low_id = requester_id AND pair_high_id = recipient_id)
      OR (pair_low_id = recipient_id AND pair_high_id = requester_id))
  );

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'reports_target_id_matches' AND parent_object_id = OBJECT_ID('dbo.reports'))
  ALTER TABLE dbo.reports ADD CONSTRAINT reports_target_id_matches CHECK (
    (target_type = 'user' AND target_id = reported_user_id)
    OR (target_type = 'conversation' AND target_id = reported_conversation_id)
    OR (target_type = 'message' AND target_id = reported_message_id)
    OR (target_type = 'call' AND target_id = reported_call_id)
    OR (target_type = 'attachment' AND target_id = reported_attachment_id)
  );
`);

    // 4. Add missing foreign keys for calls.summary_recorder_id and composite FKs on message_pins.
    await runner.query(`
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_calls_summary_recorder' AND parent_object_id = OBJECT_ID('dbo.calls'))
  ALTER TABLE dbo.calls ADD CONSTRAINT FK_calls_summary_recorder
    FOREIGN KEY (summary_recorder_id) REFERENCES dbo.users(id) ON DELETE NO ACTION;

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_message_pins_conversation_message' AND parent_object_id = OBJECT_ID('dbo.message_pins'))
  ALTER TABLE dbo.message_pins ADD CONSTRAINT FK_message_pins_conversation_message
    FOREIGN KEY (conversation_id, message_id) REFERENCES dbo.messages(conversation_id, id) ON DELETE NO ACTION;

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_message_pins_conversation_member' AND parent_object_id = OBJECT_ID('dbo.message_pins'))
  ALTER TABLE dbo.message_pins ADD CONSTRAINT FK_message_pins_conversation_member
    FOREIGN KEY (conversation_id, user_id) REFERENCES dbo.conversation_members(conversation_id, user_id) ON DELETE NO ACTION;
`);

    // 5. Drop redundant messages_sender_idx (already covered by leading column of messages_client_id).
    await runner.query(`
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'messages_sender_idx' AND object_id = OBJECT_ID('dbo.messages'))
  DROP INDEX messages_sender_idx ON dbo.messages;
`);

    // 6. Create inverted index table for encrypted message search tokens and backfill existing entries.
    await runner.query(`
IF OBJECT_ID('dbo.message_search_tokens', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.message_search_tokens (
    conversation_id uniqueidentifier NOT NULL,
    token_hash char(64) NOT NULL,
    message_id uniqueidentifier NOT NULL,
    CONSTRAINT PK_message_search_tokens PRIMARY KEY (conversation_id, token_hash, message_id),
    CONSTRAINT FK_message_search_tokens_message FOREIGN KEY (conversation_id, message_id)
      REFERENCES dbo.messages(conversation_id, id) ON DELETE CASCADE
  );
  CREATE INDEX message_search_tokens_global_idx
    ON dbo.message_search_tokens (token_hash, message_id);
END;

INSERT INTO dbo.message_search_tokens (conversation_id, token_hash, message_id)
SELECT DISTINCT m.conversation_id, CAST(j.[value] AS char(64)), i.message_id
FROM dbo.message_search_index i
JOIN dbo.messages m ON m.id = i.message_id
CROSS APPLY OPENJSON(i.tokens) j
WHERE LEN(j.[value]) = 64
  AND NOT EXISTS (
    SELECT 1
    FROM dbo.message_search_tokens t
    WHERE t.conversation_id = m.conversation_id
      AND t.token_hash = CAST(j.[value] AS char(64))
      AND t.message_id = i.message_id
  );
`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
DROP TABLE IF EXISTS dbo.message_search_tokens;

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'messages_sender_idx' AND object_id = OBJECT_ID('dbo.messages'))
  CREATE INDEX messages_sender_idx ON dbo.messages (sender_id);

IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_message_pins_conversation_member' AND parent_object_id = OBJECT_ID('dbo.message_pins'))
  ALTER TABLE dbo.message_pins DROP CONSTRAINT FK_message_pins_conversation_member;

IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_message_pins_conversation_message' AND parent_object_id = OBJECT_ID('dbo.message_pins'))
  ALTER TABLE dbo.message_pins DROP CONSTRAINT FK_message_pins_conversation_message;

IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_calls_summary_recorder' AND parent_object_id = OBJECT_ID('dbo.calls'))
  ALTER TABLE dbo.calls DROP CONSTRAINT FK_calls_summary_recorder;

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'reports_target_id_matches' AND parent_object_id = OBJECT_ID('dbo.reports'))
  ALTER TABLE dbo.reports DROP CONSTRAINT reports_target_id_matches;

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'message_requests_pair_ordered' AND parent_object_id = OBJECT_ID('dbo.message_requests'))
  ALTER TABLE dbo.message_requests DROP CONSTRAINT message_requests_pair_ordered;

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'friendships_pair_ordered' AND parent_object_id = OBJECT_ID('dbo.friendships'))
  ALTER TABLE dbo.friendships DROP CONSTRAINT friendships_pair_ordered;
`);
  }
}
