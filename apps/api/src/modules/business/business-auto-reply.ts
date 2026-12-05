import { BadRequestException, HttpException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import {
  decryptMessageText,
  encryptMessageText,
} from '../database/message-encryption';
import { activeBusinessTier } from './business-access';

export type AutoReplyMode = 'always' | 'outside_hours';

export interface AutoReplyConfig {
  enabled: boolean;
  mode: AutoReplyMode;
  startMinute: number;
  endMinute: number;
  timezoneOffset: number;
  cooldownHours: number;
  body: string;
}

export interface AutoReplyView {
  enabled: boolean;
  mode: AutoReplyMode;
  startTime: string;
  endTime: string;
  timezoneOffset: number;
  cooldownHours: number;
  body: string;
  eligible: boolean;
}

export const DEFAULT_AUTO_REPLY_BODY =
  'Xin chào! Hiện mình đang bận hoặc ngoài giờ làm việc, mình đã nhận được tin nhắn và sẽ phản hồi ngay khi quay lại nhé.';

type Queryable = Pick<DataSource | EntityManager, 'query'>;

export function parseTimeMinutes(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function formatTimeMinutes(minutes: number): string {
  const clamped = ((Math.trunc(minutes) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function isOutsideWorkingHours(
  startMinute: number,
  endMinute: number,
  timezoneOffset: number,
  now: Date = new Date(),
): boolean {
  if (startMinute === endMinute) return false;
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const localMinutes = (((utcMinutes + timezoneOffset) % 1440) + 1440) % 1440;
  if (startMinute < endMinute) {
    return localMinutes < startMinute || localMinutes >= endMinute;
  }
  return localMinutes >= endMinute && localMinutes < startMinute;
}

export function shouldTriggerAutoReply(
  config: Pick<
    AutoReplyConfig,
    'enabled' | 'mode' | 'startMinute' | 'endMinute' | 'timezoneOffset'
  >,
  now: Date = new Date(),
): boolean {
  if (!config.enabled) return false;
  if (config.mode === 'always') return true;
  return isOutsideWorkingHours(
    config.startMinute,
    config.endMinute,
    config.timezoneOffset,
    now,
  );
}

interface RawAutoReplyRow {
  enabled: boolean | number;
  mode: string;
  startMinute: number;
  endMinute: number;
  timezoneOffset: number;
  cooldownHours: number;
  body: string;
}

export async function loadAutoReplyConfig(
  db: Partial<Queryable> | undefined,
  userId: string,
): Promise<AutoReplyConfig> {
  const fallback: AutoReplyConfig = {
    enabled: false,
    mode: 'outside_hours',
    startMinute: 480,
    endMinute: 1050,
    timezoneOffset: 420,
    cooldownHours: 6,
    body: DEFAULT_AUTO_REPLY_BODY,
  };
  if (!db || typeof db.query !== 'function') return fallback;
  const rows: RawAutoReplyRow[] = await db.query(
    `SELECT
      enabled,
      mode,
      start_minute AS startMinute,
      end_minute AS endMinute,
      timezone_offset AS timezoneOffset,
      cooldown_hours AS cooldownHours,
      body
     FROM business_auto_replies
     WHERE user_id = @0`,
    [userId],
  );
  const row = rows[0];
  if (!row) return fallback;
  const decrypted = decryptMessageText(row.body) ?? DEFAULT_AUTO_REPLY_BODY;
  return {
    enabled: Boolean(row.enabled),
    mode: row.mode === 'always' ? 'always' : 'outside_hours',
    startMinute: Number(row.startMinute),
    endMinute: Number(row.endMinute),
    timezoneOffset: Number(row.timezoneOffset),
    cooldownHours: Number(row.cooldownHours),
    body: decrypted,
  };
}

export function toAutoReplyView(
  config: AutoReplyConfig,
  eligible: boolean,
): AutoReplyView {
  return {
    enabled: eligible ? config.enabled : false,
    mode: config.mode,
    startTime: formatTimeMinutes(config.startMinute),
    endTime: formatTimeMinutes(config.endMinute),
    timezoneOffset: config.timezoneOffset,
    cooldownHours: config.cooldownHours,
    body: config.body,
    eligible,
  };
}

export async function saveAutoReplyConfig(
  db: DataSource,
  userId: string,
  payload: Record<string, unknown>,
): Promise<AutoReplyView> {
  const enabled = Boolean(payload.enabled);
  const mode = payload.mode;
  if (mode !== 'always' && mode !== 'outside_hours') {
    throw new BadRequestException('Invalid auto-reply mode');
  }
  const startMinute = parseTimeMinutes(payload.startTime);
  const endMinute = parseTimeMinutes(payload.endTime);
  if (startMinute === null || endMinute === null) {
    throw new BadRequestException('Invalid working hours');
  }
  if (mode === 'outside_hours' && startMinute === endMinute) {
    throw new BadRequestException(
      'Giờ bắt đầu và giờ kết thúc khung giờ làm việc không được trùng nhau.',
    );
  }
  const timezoneOffset =
    typeof payload.timezoneOffset === 'number' &&
    Number.isInteger(payload.timezoneOffset) &&
    payload.timezoneOffset >= -720 &&
    payload.timezoneOffset <= 840
      ? payload.timezoneOffset
      : 420;
  const cooldownHours =
    typeof payload.cooldownHours === 'number' &&
    Number.isInteger(payload.cooldownHours) &&
    [1, 6, 12, 24].includes(payload.cooldownHours)
      ? payload.cooldownHours
      : null;
  if (cooldownHours === null) {
    throw new BadRequestException('Invalid cooldown hours');
  }
  const body = typeof payload.body === 'string' ? payload.body.trim() : '';
  if (!body || body.length > 500) {
    throw new BadRequestException('Auto-reply body must be 1 to 500 chars');
  }

  const tier = await activeBusinessTier(db, userId);
  const eligible = tier === 'pro';
  if (enabled && !eligible) {
    throw new HttpException(
      {
        code: 'BUSINESS_PRO_REQUIRED',
        message: 'Active Business Pro subscription required',
      },
      403,
    );
  }

  const encryptedBody = encryptMessageText(body) ?? body;
  await db.query(
    `MERGE INTO business_auto_replies WITH (HOLDLOCK) AS target
     USING (SELECT @0 AS user_id) AS src
     ON target.user_id = src.user_id
     WHEN MATCHED THEN UPDATE SET
       enabled = @1,
       mode = @2,
       start_minute = @3,
       end_minute = @4,
       timezone_offset = @5,
       cooldown_hours = @6,
       body = @7,
       updated_at = SYSUTCDATETIME()
     WHEN NOT MATCHED THEN INSERT
       (user_id, enabled, mode, start_minute, end_minute, timezone_offset, cooldown_hours, body, updated_at)
       VALUES (@0, @1, @2, @3, @4, @5, @6, @7, SYSUTCDATETIME());`,
    [
      userId,
      enabled ? 1 : 0,
      mode,
      startMinute,
      endMinute,
      timezoneOffset,
      cooldownHours,
      encryptedBody,
    ],
  );

  return toAutoReplyView(
    {
      enabled,
      mode,
      startMinute,
      endMinute,
      timezoneOffset,
      cooldownHours,
      body,
    },
    eligible,
  );
}

export async function claimAutoReplyCooldown(
  manager: Partial<Queryable> | undefined,
  ownerId: string,
  peerId: string,
  cooldownHours: number,
): Promise<boolean> {
  if (!manager || typeof manager.query !== 'function') return false;
  const rows: { claimed: number }[] = await manager.query(
    `DECLARE @claimed TABLE (claimed int);
     MERGE INTO business_auto_reply_logs WITH (UPDLOCK, HOLDLOCK) AS target
     USING (SELECT @0 AS owner_id, @1 AS peer_id) AS src
     ON target.owner_id = src.owner_id AND target.peer_id = src.peer_id
     WHEN MATCHED AND target.sent_at <= DATEADD(hour, -@2, SYSUTCDATETIME()) THEN
       UPDATE SET sent_at = SYSUTCDATETIME()
       OUTPUT 1 INTO @claimed
     WHEN NOT MATCHED THEN
       INSERT (owner_id, peer_id, sent_at) VALUES (@0, @1, SYSUTCDATETIME())
       OUTPUT 1 INTO @claimed;
     SELECT claimed FROM @claimed;`,
    [ownerId, peerId, cooldownHours],
  );
  return rows.length > 0;
}
