export interface Environment {
  SEPAY_BANK?: string;
  SEPAY_ACCOUNT?: string;
  SEPAY_WEBHOOK_KEY?: string;
  NODE_ENV: 'development' | 'test' | 'production';
  HOST: string;
  PORT: number;
  WEB_ORIGIN: string;
  REALTIME_NATIVE_ORIGIN?: string;
  TRUST_PROXY?: boolean;
  DATABASE_URL: string;
  JWT_ACCESS_SECRET: string;
  MESSAGE_ENCRYPTION_KEYS?: string;
  DEPLOYMENT_REVISION?: string;
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_USER?: string;
  SMTP_PASSWORD?: string;
  SMTP_FROM?: string;
  WEBRTC_STUN_URLS?: string;
  WEBRTC_TURN_URLS?: string;
  WEBRTC_TURN_USERNAME?: string;
  WEBRTC_TURN_CREDENTIAL?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_VERTEX_PROJECT?: string;
  GEMINI_VERTEX_LOCATION?: string;
  GEMINI_CHAT_TUNED_MODEL?: string;
  GEMINI_CHAT_RAG_TOP_K?: string;
  SPAM_DETECTION_URL?: string;
  R2_ENDPOINT?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET_NAME?: string;
  R2_REGION?: string;
}

export function parseWebOrigins(raw: string): string[] {
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export type HttpEnvironment = Pick<
  Environment,
  'NODE_ENV' | 'HOST' | 'PORT' | 'WEB_ORIGIN' | 'TRUST_PROXY'
>;

export function validateEnvironment(
  input: Record<string, unknown>,
): Environment {
  const mode = input.NODE_ENV ?? 'development';
  if (mode !== 'development' && mode !== 'test' && mode !== 'production') {
    throw new Error('NODE_ENV must be development, test or production');
  }

  const rawPort = input.PORT ?? '3000';
  if (!/^\d+$/.test(String(rawPort))) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }

  const host = input.HOST ?? '127.0.0.1';
  if (typeof host !== 'string' || !host.trim() || host !== host.trim()) {
    throw new Error('HOST must be a non-empty hostname or IP address');
  }

  const rawOrigin =
    input.WEB_ORIGIN ??
    (mode === 'production' ? undefined : 'http://localhost:5173');
  if (typeof rawOrigin !== 'string') {
    throw new Error('WEB_ORIGIN is required in production');
  }
  const parsedOrigins = parseWebOrigins(rawOrigin);
  if (!parsedOrigins.length) {
    throw new Error('WEB_ORIGIN must be a valid HTTP(S) origin');
  }
  const uniqueOrigins: string[] = [];
  const seenOrigins = new Set<string>();
  for (const entry of parsedOrigins) {
    let url: URL;
    try {
      url = new URL(entry);
    } catch {
      throw new Error('WEB_ORIGIN must be a valid HTTP(S) origin');
    }
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.origin !== entry ||
      url.username ||
      url.password ||
      (mode === 'production' && url.protocol !== 'https:')
    ) {
      throw new Error(
        'WEB_ORIGIN must be an exact origin; production requires HTTPS',
      );
    }
    if (!seenOrigins.has(entry)) {
      seenOrigins.add(entry);
      uniqueOrigins.push(entry);
    }
  }
  const origin = uniqueOrigins.join(',');

  const rawNativeOrigin = input.REALTIME_NATIVE_ORIGIN;
  let realtimeNativeOrigin: string | undefined;
  if (rawNativeOrigin !== undefined && rawNativeOrigin !== '') {
    const nativeUrl =
      typeof rawNativeOrigin === 'string' && URL.canParse(rawNativeOrigin)
        ? new URL(rawNativeOrigin)
        : undefined;
    if (
      !nativeUrl ||
      nativeUrl.origin !== rawNativeOrigin ||
      nativeUrl.protocol !== 'https:'
    ) {
      throw new Error('REALTIME_NATIVE_ORIGIN must be an exact HTTPS origin');
    }
    realtimeNativeOrigin = rawNativeOrigin;
  }

  const databaseUrl = validateDatabaseUrl(input.DATABASE_URL);
  const trustProxy = input.TRUST_PROXY ?? 'false';
  if (
    !['true', 'false', true, false].includes(trustProxy as string | boolean)
  ) {
    throw new Error('TRUST_PROXY must be true or false');
  }

  const jwtSecret = input.JWT_ACCESS_SECRET;
  if (typeof jwtSecret !== 'string' || !/^[a-f0-9]{64}$/.test(jwtSecret)) {
    throw new Error(
      'JWT_ACCESS_SECRET must be 32 random bytes encoded as 64 lowercase hex characters',
    );
  }

  const messageEncryptionKeys = input.MESSAGE_ENCRYPTION_KEYS;
  if (
    mode !== 'test' ||
    (messageEncryptionKeys !== undefined && messageEncryptionKeys !== '')
  ) {
    if (
      typeof messageEncryptionKeys !== 'string' ||
      !/^\d+:[a-f0-9]{64}(,\d+:[a-f0-9]{64})*$/.test(messageEncryptionKeys)
    ) {
      throw new Error(
        'MESSAGE_ENCRYPTION_KEYS must contain versioned 32-byte hex keys, for example 1:<64 lowercase hex characters>',
      );
    }
    const versions = new Set<number>();
    for (const entry of messageEncryptionKeys.split(',')) {
      const version = Number(entry.split(':')[0]);
      if (
        !Number.isSafeInteger(version) ||
        version < 1 ||
        versions.has(version)
      ) {
        throw new Error(
          'MESSAGE_ENCRYPTION_KEYS versions must be unique positive integers',
        );
      }
      versions.add(version);
    }
  }

  const revision = input.DEPLOYMENT_REVISION;
  if (
    revision !== undefined &&
    revision !== '' &&
    (typeof revision !== 'string' || !/^[a-f0-9]{40}$/.test(revision))
  ) {
    throw new Error('DEPLOYMENT_REVISION must be a full Git commit SHA');
  }

  const spamDetectionInput =
    input.SPAM_DETECTION_URL ??
    (mode === 'production' ? undefined : 'http://127.0.0.1:8501');
  let spamDetectionUrl: string | undefined;
  if (spamDetectionInput !== undefined && spamDetectionInput !== '') {
    try {
      const candidate = new URL(String(spamDetectionInput));
      if (candidate.protocol !== 'http:' && candidate.protocol !== 'https:')
        throw new Error();
      if (
        candidate.username ||
        candidate.password ||
        candidate.pathname !== '/' ||
        candidate.search ||
        candidate.hash ||
        (mode === 'production' && candidate.protocol !== 'https:')
      )
        throw new Error();
      spamDetectionUrl = candidate.href.replace(/\/$/, '');
    } catch {
      throw new Error(
        'SPAM_DETECTION_URL must be an HTTP origin; production requires HTTPS',
      );
    }
  }

  const webrtcStunUrls = validateIceUrlList(
    input.WEBRTC_STUN_URLS,
    ['stun:', 'stuns:'],
    'WEBRTC_STUN_URLS',
  );
  const webrtcTurnUrls = validateIceUrlList(
    input.WEBRTC_TURN_URLS,
    ['turn:', 'turns:'],
    'WEBRTC_TURN_URLS',
  );
  const webrtcTurnUsername =
    typeof input.WEBRTC_TURN_USERNAME === 'string' &&
    input.WEBRTC_TURN_USERNAME.trim()
      ? input.WEBRTC_TURN_USERNAME.trim()
      : undefined;
  const webrtcTurnCredential =
    typeof input.WEBRTC_TURN_CREDENTIAL === 'string' &&
    input.WEBRTC_TURN_CREDENTIAL.trim()
      ? input.WEBRTC_TURN_CREDENTIAL.trim()
      : undefined;
  if (
    (webrtcTurnUsername && !webrtcTurnCredential) ||
    (!webrtcTurnUsername && webrtcTurnCredential)
  ) {
    throw new Error(
      'WEBRTC_TURN_USERNAME and WEBRTC_TURN_CREDENTIAL must be configured together',
    );
  }

  let r2Endpoint: string | undefined;
  if (input.R2_ENDPOINT !== undefined && input.R2_ENDPOINT !== '') {
    if (typeof input.R2_ENDPOINT !== 'string') {
      throw new Error('R2_ENDPOINT must be a valid HTTP(S) URL');
    }
    const trimmed = input.R2_ENDPOINT.trim();
    if (trimmed) {
      let candidate: URL;
      try {
        candidate = new URL(trimmed);
      } catch {
        throw new Error('R2_ENDPOINT must be a valid HTTP(S) URL');
      }
      if (
        !['http:', 'https:'].includes(candidate.protocol) ||
        candidate.username ||
        candidate.password ||
        (mode === 'production' && candidate.protocol !== 'https:')
      ) {
        throw new Error(
          'R2_ENDPOINT must be a valid HTTP(S) URL; production requires HTTPS',
        );
      }
      r2Endpoint = trimmed.replace(/\/+$/, '');
    }
  }

  return {
    NODE_ENV: mode,
    HOST: host,
    PORT: port,
    WEB_ORIGIN: origin,
    SEPAY_BANK:
      typeof input.SEPAY_BANK === 'string'
        ? input.SEPAY_BANK.trim()
        : undefined,
    SEPAY_ACCOUNT:
      typeof input.SEPAY_ACCOUNT === 'string'
        ? input.SEPAY_ACCOUNT.trim()
        : undefined,
    SEPAY_WEBHOOK_KEY:
      typeof input.SEPAY_WEBHOOK_KEY === 'string'
        ? input.SEPAY_WEBHOOK_KEY.trim()
        : undefined,
    REALTIME_NATIVE_ORIGIN: realtimeNativeOrigin,
    TRUST_PROXY: trustProxy === 'true' || trustProxy === true,
    DATABASE_URL: databaseUrl,
    JWT_ACCESS_SECRET: jwtSecret,
    MESSAGE_ENCRYPTION_KEYS:
      typeof messageEncryptionKeys === 'string' && messageEncryptionKeys
        ? messageEncryptionKeys
        : undefined,
    DEPLOYMENT_REVISION:
      typeof revision === 'string' && revision ? revision : undefined,
    SMTP_HOST:
      typeof input.SMTP_HOST === 'string' ? input.SMTP_HOST : undefined,
    GEMINI_API_KEY:
      typeof input.GEMINI_API_KEY === 'string'
        ? input.GEMINI_API_KEY.trim() || undefined
        : undefined,
    GEMINI_MODEL:
      typeof input.GEMINI_MODEL === 'string'
        ? input.GEMINI_MODEL.trim() || undefined
        : undefined,
    GEMINI_VERTEX_PROJECT:
      typeof input.GEMINI_VERTEX_PROJECT === 'string'
        ? input.GEMINI_VERTEX_PROJECT.trim() || undefined
        : undefined,
    GEMINI_VERTEX_LOCATION:
      typeof input.GEMINI_VERTEX_LOCATION === 'string'
        ? input.GEMINI_VERTEX_LOCATION.trim() || undefined
        : undefined,
    GEMINI_CHAT_TUNED_MODEL:
      typeof input.GEMINI_CHAT_TUNED_MODEL === 'string'
        ? input.GEMINI_CHAT_TUNED_MODEL.trim() || undefined
        : undefined,
    GEMINI_CHAT_RAG_TOP_K:
      typeof input.GEMINI_CHAT_RAG_TOP_K === 'string'
        ? input.GEMINI_CHAT_RAG_TOP_K.trim() || undefined
        : undefined,
    SPAM_DETECTION_URL: spamDetectionUrl,
    SMTP_PORT:
      typeof input.SMTP_PORT === 'string' ? input.SMTP_PORT : undefined,
    SMTP_USER:
      typeof input.SMTP_USER === 'string' ? input.SMTP_USER : undefined,
    SMTP_PASSWORD:
      typeof input.SMTP_PASSWORD === 'string' ? input.SMTP_PASSWORD : undefined,
    SMTP_FROM:
      typeof input.SMTP_FROM === 'string' ? input.SMTP_FROM : undefined,
    WEBRTC_STUN_URLS: webrtcStunUrls,
    WEBRTC_TURN_URLS: webrtcTurnUrls,
    WEBRTC_TURN_USERNAME: webrtcTurnUsername,
    WEBRTC_TURN_CREDENTIAL: webrtcTurnCredential,
    R2_ENDPOINT: r2Endpoint,
    R2_ACCESS_KEY_ID:
      typeof input.R2_ACCESS_KEY_ID === 'string'
        ? input.R2_ACCESS_KEY_ID.trim() || undefined
        : undefined,
    R2_SECRET_ACCESS_KEY:
      typeof input.R2_SECRET_ACCESS_KEY === 'string'
        ? input.R2_SECRET_ACCESS_KEY.trim() || undefined
        : undefined,
    R2_BUCKET_NAME:
      typeof input.R2_BUCKET_NAME === 'string'
        ? input.R2_BUCKET_NAME.trim() || undefined
        : undefined,
    R2_REGION:
      typeof input.R2_REGION === 'string'
        ? input.R2_REGION.trim() || undefined
        : undefined,
  };
}

function validateIceUrlList(
  value: unknown,
  allowedProtocols: string[],
  envName: string,
): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') {
    throw new Error(
      `${envName} must be a comma-separated list of ICE server URLs`,
    );
  }
  const items = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (!items.length) return undefined;
  for (const item of items) {
    if (/\s/.test(item)) {
      throw new Error(`${envName} entries must not contain whitespace`);
    }
    const lower = item.toLowerCase();
    if (!allowedProtocols.some((protocol) => lower.startsWith(protocol))) {
      throw new Error(
        `${envName} must only contain ${allowedProtocols.join(' or ')} URLs`,
      );
    }
  }
  return items.join(',');
}

export function validateDatabaseUrl(databaseUrl: unknown): string {
  if (typeof databaseUrl !== 'string' || !databaseUrl.trim()) {
    throw new Error('DATABASE_URL is required');
  }
  try {
    const database = new URL(databaseUrl);
    if (
      database.protocol !== 'mssql:' ||
      !database.hostname ||
      !database.username ||
      !database.password ||
      database.pathname.length <= 1 ||
      database.hash ||
      databaseUrl !== databaseUrl.trim()
    ) {
      throw new Error();
    }
  } catch {
    throw new Error(
      'DATABASE_URL must be an mssql:// URL with credentials and a database name',
    );
  }

  return databaseUrl;
}
