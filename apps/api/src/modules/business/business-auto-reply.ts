import { BadRequestException, HttpException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import type { AiProviderService } from '../ai/ai-provider.service';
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
  aiEnabled: boolean;
  businessName: string;
  knowledgeBase: string;
}

export interface AutoReplyView {
  enabled: boolean;
  mode: AutoReplyMode;
  startTime: string;
  endTime: string;
  timezoneOffset: number;
  cooldownHours: number;
  body: string;
  aiEnabled: boolean;
  businessName: string;
  knowledgeBase: string;
  eligible: boolean;
}

export const DEFAULT_AUTO_REPLY_BODY =
  'Xin chào! Hiện mình đang bận hoặc ngoài giờ làm việc, mình đã nhận được tin nhắn và sẽ phản hồi ngay khi quay lại nhé.';

type Queryable = Pick<DataSource | EntityManager, 'query'>;

interface StoredAutoReplyEnvelopeV2 {
  __v: 2;
  body: string;
  aiEnabled: boolean;
  businessName: string;
  knowledgeBase: string;
}

export function decodeStoredAutoReplyBody(raw: string | null | undefined): {
  body: string;
  aiEnabled: boolean;
  businessName: string;
  knowledgeBase: string;
} {
  const text = (raw ?? '').trim();
  if (!text) {
    return {
      body: DEFAULT_AUTO_REPLY_BODY,
      aiEnabled: false,
      businessName: '',
      knowledgeBase: '',
    };
  }
  if (text.startsWith('{"__v":2')) {
    try {
      const parsed = JSON.parse(text) as Partial<StoredAutoReplyEnvelopeV2>;
      if (parsed.__v === 2 && typeof parsed.body === 'string') {
        return {
          body: parsed.body.trim() || DEFAULT_AUTO_REPLY_BODY,
          aiEnabled: Boolean(parsed.aiEnabled),
          businessName:
            typeof parsed.businessName === 'string'
              ? parsed.businessName.trim().slice(0, 120)
              : '',
          knowledgeBase:
            typeof parsed.knowledgeBase === 'string'
              ? parsed.knowledgeBase.trim().slice(0, 3000)
              : '',
        };
      }
    } catch {
      // Treat malformed JSON as legacy plain body.
    }
  }
  return {
    body: text,
    aiEnabled: false,
    businessName: '',
    knowledgeBase: '',
  };
}

export function encodeStoredAutoReplyBody(input: {
  body: string;
  aiEnabled: boolean;
  businessName: string;
  knowledgeBase: string;
}): string {
  if (
    !input.aiEnabled &&
    !input.businessName.trim() &&
    !input.knowledgeBase.trim()
  ) {
    return input.body;
  }
  const envelope: StoredAutoReplyEnvelopeV2 = {
    __v: 2,
    body: input.body,
    aiEnabled: input.aiEnabled,
    businessName: input.businessName.trim().slice(0, 120),
    knowledgeBase: input.knowledgeBase.trim().slice(0, 3000),
  };
  return JSON.stringify(envelope);
}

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
    aiEnabled: false,
    businessName: '',
    knowledgeBase: '',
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
  const decoded = decodeStoredAutoReplyBody(decrypted);
  return {
    enabled: Boolean(row.enabled),
    mode: row.mode === 'always' ? 'always' : 'outside_hours',
    startMinute: Number(row.startMinute),
    endMinute: Number(row.endMinute),
    timezoneOffset: Number(row.timezoneOffset),
    cooldownHours: Number(row.cooldownHours),
    body: decoded.body,
    aiEnabled: decoded.aiEnabled,
    businessName: decoded.businessName,
    knowledgeBase: decoded.knowledgeBase,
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
    aiEnabled: config.aiEnabled,
    businessName: config.businessName,
    knowledgeBase: config.knowledgeBase,
    eligible,
  };
}

export function parseAutoReplySchedule(
  payload: Record<string, unknown>,
  mode: AutoReplyMode,
) {
  const startMinute = parseTimeMinutes(payload.startTime);
  const endMinute = parseTimeMinutes(payload.endTime);
  if (startMinute === null || endMinute === null) {
    throw new BadRequestException(
      'Vui lòng nhập giờ mở cửa và đóng cửa hợp lệ.',
    );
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
  return { startMinute, endMinute, timezoneOffset };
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
  const { startMinute, endMinute, timezoneOffset } = parseAutoReplySchedule(
    payload,
    mode,
  );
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

  const aiEnabled = Boolean(payload.aiEnabled);
  const businessName =
    typeof payload.businessName === 'string'
      ? payload.businessName.trim().slice(0, 120)
      : '';
  const knowledgeBase =
    typeof payload.knowledgeBase === 'string'
      ? payload.knowledgeBase.trim()
      : '';
  if (knowledgeBase.length > 3000) {
    throw new BadRequestException(
      'Tri thức cửa hàng tối đa 3.000 ký tự để phản hồi nhanh và chính xác.',
    );
  }
  if (aiEnabled && knowledgeBase.length < 10) {
    throw new BadRequestException(
      'Vui lòng nhập thông tin dịch vụ, bảng giá hoặc câu hỏi thường gặp (tối thiểu 10 ký tự) khi bật Lễ tân AI.',
    );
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

  const rawStored = encodeStoredAutoReplyBody({
    body,
    aiEnabled,
    businessName,
    knowledgeBase,
  });
  const encryptedBody = encryptMessageText(rawStored) ?? rawStored;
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
      aiEnabled,
      businessName,
      knowledgeBase,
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
     WHEN NOT MATCHED THEN
       INSERT (owner_id, peer_id, sent_at) VALUES (@0, @1, SYSUTCDATETIME())
     OUTPUT 1 INTO @claimed;
     SELECT claimed FROM @claimed;`,
    [ownerId, peerId, cooldownHours],
  );
  return rows.length > 0;
}

export async function claimAiReceptionistSlot(
  manager: Partial<Queryable> | undefined,
  ownerId: string,
  peerId: string,
  minIntervalSeconds = 6,
): Promise<boolean> {
  if (!manager || typeof manager.query !== 'function') return false;
  const rows: { claimed: number }[] = await manager.query(
    `DECLARE @claimed TABLE (claimed int);
     MERGE INTO business_auto_reply_logs WITH (UPDLOCK, HOLDLOCK) AS target
     USING (SELECT @0 AS owner_id, @1 AS peer_id) AS src
     ON target.owner_id = src.owner_id AND target.peer_id = src.peer_id
     WHEN MATCHED AND target.sent_at <= DATEADD(second, -@2, SYSUTCDATETIME()) THEN
       UPDATE SET sent_at = SYSUTCDATETIME()
     WHEN NOT MATCHED THEN
       INSERT (owner_id, peer_id, sent_at) VALUES (@0, @1, SYSUTCDATETIME())
     OUTPUT 1 INTO @claimed;
     SELECT claimed FROM @claimed;`,
    [ownerId, peerId, minIntervalSeconds],
  );
  return rows.length > 0;
}

function foldVietnamese(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

export function buildKnowledgeFallbackReply(input: {
  businessName: string;
  knowledgeBase: string;
  fallbackBody: string;
  workingHoursLabel: string;
  customerMessage: string;
}): { reply: string; matchedKnowledge: boolean } {
  const kb = input.knowledgeBase.trim();
  const questionFolded = foldVietnamese(input.customerMessage);
  if (
    input.workingHoursLabel &&
    /\b(?:mo cua|dong cua|gio (?:hoat dong|lam viec|mo shop|dong shop)|(?:shop|cua hang) (?:mo|dong) (?:luc|may gio))\b/.test(
      questionFolded,
    )
  ) {
    return {
      reply: `Dạ, theo lịch hiện tại, cửa hàng mở cửa từ ${input.workingHoursLabel}.`,
      matchedKnowledge: true,
    };
  }
  const stopWords = new Set([
    'cho',
    'hoi',
    'shop',
    'minh',
    'ben',
    'co',
    'khong',
    'bao',
    'nhieu',
    'với',
    'voi',
    'la',
    'cua',
    'nha',
    'nhe',
    'vay',
    'ad',
    'oi',
  ]);
  const tokens = questionFolded
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 2 && !stopWords.has(tok));

  if (kb && tokens.length > 0) {
    const lines = kb
      .split(/\r?\n|;/)
      .map((l) => l.trim().replace(/^[-•*]\s*/, ''))
      .filter((l) => l.length >= 4);

    const scored = lines
      .map((line) => {
        const lineFolded = foldVietnamese(line);
        let hits = 0;
        for (const tok of tokens) {
          if (lineFolded.includes(tok)) hits++;
        }
        if (
          /\b(gia|tien|phi|bao nhieu)\b/.test(questionFolded) &&
          /\b(\d+k|\d+[.,]\d+|vnd|dong|gia)\b/.test(lineFolded)
        ) {
          hits += 1.5;
        }
        if (
          /\b(gio|mo cua|dong cua|lich|lam viec)\b/.test(questionFolded) &&
          /\b(gio|\d{1,2}h|\d{1,2}:\d{2}|thu|chu nhat)\b/.test(lineFolded)
        ) {
          hits += 1.5;
        }
        if (
          /\b(dia chi|o dau|chi nhanh|ship|giao hang)\b/.test(questionFolded) &&
          /\b(dia chi|duong|quan|phuong|ship|giao|freeship)\b/.test(lineFolded)
        ) {
          hits += 1.5;
        }
        return { line, hits };
      })
      .filter((item) => item.hits > 0)
      .sort((a, b) => b.hits - a.hits);

    if (scored.length > 0) {
      const topFacts = scored
        .slice(0, 2)
        .map((s) => `• ${s.line}`)
        .join('\n');
      const brandPrefix = input.businessName.trim()
        ? `Chào bạn! ${input.businessName.trim()} gửi bạn thông tin sau.`
        : 'Chào bạn! Mình gửi bạn thông tin sau.';
      const suffix = input.workingHoursLabel
        ? `Khung giờ làm việc chính: ${input.workingHoursLabel}. Chủ tài khoản sẽ hỗ trợ thêm khi online nhé!`
        : 'Mình sẽ phản hồi chi tiết thêm khi online nhé!';
      return {
        reply: `${brandPrefix}\n\n${topFacts}\n\n${suffix}`.slice(0, 750),
        matchedKnowledge: true,
      };
    }
  }

  return {
    reply: input.fallbackBody,
    matchedKnowledge: false,
  };
}

function isGreetingOnly(message: string): boolean {
  const words = foldVietnamese(message)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return /^(?:(?:xin chao|chao|hello|hi|alo|helo)(?: (?:shop|ban|ad|anh|chi|em))?|shop oi)(?: (?:a|nhe|nha))?$/.test(
    words,
  );
}

// Only strip the hours clause from old templates. A line may also contain
// an address, delivery times or another policy after the schedule.
function omitLegacyHours(line: string): string {
  const label =
    /^\s*[-•*]?\s*(?:khung )?gio (?:mo cua|hoat dong|lam viec)\s*:\s*\d/;
  if (!label.test(foldVietnamese(line))) return line;
  const separator = line.search(/[,|]|\.\s/);
  return separator < 0 ? '' : line.slice(separator + 1).trimStart();
}

export async function composeBusinessReceptionistReply(input: {
  config: Pick<
    AutoReplyConfig,
    | 'aiEnabled'
    | 'businessName'
    | 'knowledgeBase'
    | 'body'
    | 'startMinute'
    | 'endMinute'
    | 'timezoneOffset'
  >;
  customerName: string;
  incomingText: string;
  recentMessages?: { sender: 'customer' | 'business'; text: string }[];
  aiProvider?: AiProviderService;
}): Promise<{ body: string; aiGenerated: boolean }> {
  const cleanIncoming = input.incomingText.trim();
  if (
    !input.config.aiEnabled ||
    !input.config.knowledgeBase.trim() ||
    !cleanIncoming
  ) {
    return { body: input.config.body, aiGenerated: false };
  }

  // Reply availability and store opening hours are independent.
  const { startMinute, endMinute, timezoneOffset } = input.config;
  const workingHoursLabel =
    startMinute === endMinute
      ? ''
      : `${formatTimeMinutes(startMinute)} đến ${formatTimeMinutes(endMinute)}${startMinute > endMinute ? ' hôm sau' : ''}`;
  const knowledgeBase = workingHoursLabel
    ? input.config.knowledgeBase
        .split(/\r?\n|;/)
        .map(omitLegacyHours)
        .join('\n')
        .trim()
    : input.config.knowledgeBase;

  // A standalone greeting starts fresh, even after an earlier product discussion.
  const greeting = isGreetingOnly(cleanIncoming);
  const history = input.recentMessages ?? [];
  const latest = history.at(-1);
  const useHistory =
    !greeting && latest?.sender === 'customer' && latest.text === cleanIncoming;

  if (input.aiProvider?.available()) {
    try {
      const generated = await input.aiProvider.generateBusinessAutoReply({
        businessName: input.config.businessName,
        knowledgeBase,
        fallbackBody: input.config.body,
        workingHoursLabel,
        openNow: workingHoursLabel
          ? !isOutsideWorkingHours(startMinute, endMinute, timezoneOffset)
          : null,
        customerName:
          greeting || !input.customerName ? 'Khách hàng' : input.customerName,
        recentMessages: useHistory
          ? history
          : [{ sender: 'customer', text: cleanIncoming }],
      });
      if (generated.reply.trim()) {
        return { body: generated.reply.trim(), aiGenerated: true };
      }
    } catch {
      // Fall back to deterministic knowledge matcher below.
    }
  }

  const localMatch = buildKnowledgeFallbackReply({
    businessName: input.config.businessName,
    knowledgeBase,
    fallbackBody: input.config.body,
    workingHoursLabel,
    customerMessage: cleanIncoming,
  });
  return {
    body: localMatch.reply,
    aiGenerated: localMatch.matchedKnowledge,
  };
}
