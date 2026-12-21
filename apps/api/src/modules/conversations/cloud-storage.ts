import type { EntityManager } from 'typeorm';

export const CLOUD_LIMIT_BYTES = 500 * 1024 * 1024;
export const CHAT_LIMIT_BYTES = 512 * 1024 * 1024;

// Send and forward already hold the uploader's media-quota lock. Use the same
// live attachment set for admission and for the owner's storage meter.
export async function attachmentUsage(
  manager: EntityManager,
  owner: string,
  cloudId?: string,
) {
  const [row] = await manager.query<{ bytes: string }[]>(
    `SELECT CAST(COALESCE(SUM(a.size), 0) AS NVARCHAR(30)) AS bytes
     FROM attachments a
     LEFT JOIN messages m ON m.id = a.message_id
     WHERE a.uploader_id = @0 AND a.status = 'attached'
       AND (a.message_id IS NULL OR m.deleted_at IS NULL)
       AND ${
         cloudId
           ? 'a.conversation_id = @1'
           : `NOT EXISTS (
         SELECT 1 FROM conversations c WHERE c.id = a.conversation_id AND c.type = 'self'
       )`
       }`,
    cloudId ? [owner, cloudId] : [owner],
  );
  return Number(row!.bytes);
}
