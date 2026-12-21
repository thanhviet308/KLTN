import type { EntityManager } from 'typeorm';

export const CLOUD_LIMIT_BYTES = 500 * 1024 * 1024;
export const CHAT_LIMIT_BYTES = 512 * 1024 * 1024;

const MB = 1024 * 1024;
export type CloudTier = 'plus' | 'max';
export interface CloudConfig {
  tier: CloudTier;
  monthly: number;
  yearly: number;
  quotaGb: number;
  maxFileMb: number;
  trashDays: number;
  enabled: boolean;
  revision: number;
}
export async function cloudConfigs(
  db: Pick<EntityManager, 'query'>,
  lock = false,
) {
  return db.query<
    CloudConfig[]
  >(`SELECT tier,monthly,yearly,quota_gb AS quotaGb,max_file_mb AS maxFileMb,
    trash_days AS trashDays,enabled,revision FROM cloud_plans ${lock ? 'WITH(UPDLOCK,HOLDLOCK)' : ''} ORDER BY tier DESC`);
}

export function cloudOffers(configs: CloudConfig[]) {
  return configs
    .filter((p) => p.enabled)
    .flatMap((p) =>
      (['monthly', 'yearly'] as const).map((billing) => ({
        id: p.tier + '_' + billing,
        tier: p.tier,
        billing,
        amount: p[billing],
        days: billing === 'monthly' ? 30 : 365,
        limitBytes: p.quotaGb * 1024 * MB,
        maxFileMb: p.maxFileMb,
        trashDays: p.trashDays,
        revision: p.revision,
      })),
    );
}

export async function cloudAccess(
  db: Pick<EntityManager, 'query'>,
  userId: string,
) {
  const [row] = await db.query<
    {
      tier: CloudTier;
      quotaGb: number;
      maxFileMb: number;
      trashDays: number;
      expiresAt: Date;
      plusUntil: Date | null;
    }[]
  >(
    `
    SELECT TOP 1 t.tier,p.quota_gb AS quotaGb,p.max_file_mb AS maxFileMb,p.trash_days AS trashDays,
      t.active_until AS expiresAt, MAX(CASE WHEN t.tier='plus' THEN active_until END) OVER() AS plusUntil
    FROM cloud_terms t JOIN cloud_plans p ON p.tier=t.tier
    WHERE t.user_id=@0 AND t.revoked_at IS NULL AND t.active_until>SYSUTCDATETIME()
    ORDER BY CASE WHEN t.tier='max' THEN 0 ELSE 1 END,t.active_until DESC`,
    [userId],
  );
  return {
    tier: row?.tier ?? ('free' as const),
    limitBytes: row ? row.quotaGb * 1024 * MB : CLOUD_LIMIT_BYTES,
    maxFileMb: row?.maxFileMb ?? 20,
    trashDays: row?.trashDays ?? 0,
    expiresAt: row?.expiresAt ?? null,
    plusUntil: row?.plusUntil ?? null,
  };
}

// Both settlement and manual changes hold the user's update lock.
// A pending Plus transfer can settle after Max and then starts after Max.
export const cloudTermEnd = (
  tier: CloudTier,
  days: '@2' | 'days',
  owner: '@0' | '@3',
) =>
  `DATEADD(day,${days},COALESCE((SELECT MAX(active_until) FROM cloud_terms
   WHERE user_id=${owner} AND revoked_at IS NULL AND active_until>SYSUTCDATETIME()
   ${tier === 'max' ? "AND tier='max'" : ''}),SYSUTCDATETIME()))`;

export async function deferCloudPlus(
  db: EntityManager,
  userId: string,
  days: number,
) {
  await db.query(
    `
    UPDATE cloud_orders SET active_until=DATEADD(day,@1,active_until)
    WHERE user_id=@0 AND LEFT(plan_id,5)='plus_' AND transaction_id IS NOT NULL AND revoked_at IS NULL AND active_until>SYSUTCDATETIME();
    UPDATE cloud_grants SET active_until=DATEADD(day,@1,active_until)
    WHERE user_id=@0 AND tier='plus' AND revoked_at IS NULL AND active_until>SYSUTCDATETIME();`,
    [userId, days],
  );
}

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
