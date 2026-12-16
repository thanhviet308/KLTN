import { QueryFailedError } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { Notification } from '../database/entities/notification.entity';

function isDuplicateKeyError(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driver = error.driverError as
    { number?: number; code?: string } | undefined;
  return (
    driver?.number === 2601 ||
    driver?.number === 2627 ||
    driver?.code === '23505'
  );
}

// Use the caller's transaction so an event and its notification commit together.
export async function writeNotification(
  manager: EntityManager,
  userId: string,
  type: Notification['type'],
  payload: Record<string, string>,
  deduplicationKey: string | null = null,
) {
  const repository = manager.getRepository(Notification);
  if (deduplicationKey) {
    if (typeof manager.query === 'function') {
      const existing: { id: string }[] = await manager.query(
        'SELECT TOP (1) id FROM notifications WITH (UPDLOCK, HOLDLOCK) WHERE user_id = @0 AND deduplication_key = @1',
        [userId, deduplicationKey],
      );
      if (existing.length > 0) return;
    } else {
      const exists = await repository.findOne({
        where: { userId, deduplicationKey },
        lock: { mode: 'pessimistic_write' },
      });
      if (exists) return;
    }
  }
  try {
    await repository.insert({ userId, type, payload, deduplicationKey });
  } catch (error) {
    if (deduplicationKey && isDuplicateKeyError(error)) return;
    throw error;
  }
}
