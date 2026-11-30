import { createHash, createHmac } from 'node:crypto';

export type R2Config = {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  region: string;
};

export function getR2Config(): R2Config | null {
  if (process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT) {
    return null;
  }
  const endpoint = process.env.R2_ENDPOINT?.trim().replace(/\/+$/, '');
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.R2_BUCKET_NAME?.trim();
  const region = process.env.R2_REGION?.trim() || 'auto';
  if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) {
    return null;
  }
  return { endpoint, accessKeyId, secretAccessKey, bucket, region };
}

function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

function encodeS3Path(path: string): string {
  return path
    .split('/')
    .map((segment) =>
      encodeURIComponent(segment).replace(
        /[!'()*]/g,
        (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
      ),
    )
    .join('/');
}

function signR2Request(
  config: R2Config,
  method: 'GET' | 'HEAD' | 'PUT' | 'DELETE',
  objectKey: string,
  payloadHash: string,
  extraHeaders: Record<string, string> = {},
): { url: string; headers: Record<string, string> } {
  const baseUrl = new URL(config.endpoint);
  const canonicalUri = `/${encodeS3Path(config.bucket)}/${encodeS3Path(objectKey)}`;
  const url = `${baseUrl.origin}${canonicalUri}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const service = 's3';

  const headerMap: Record<string, string> = {
    host: baseUrl.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  for (const [k, v] of Object.entries(extraHeaders)) {
    headerMap[k.toLowerCase()] = v.trim();
  }

  const sortedKeys = Object.keys(headerMap).sort();
  const canonicalHeaders = sortedKeys
    .map((k) => `${k}:${headerMap[k]}\n`)
    .join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${config.region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmac(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, config.region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning)
    .update(stringToSign)
    .digest('hex');

  const headers: Record<string, string> = {
    ...extraHeaders,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };

  return { url, headers };
}

export async function putR2Object(
  config: R2Config,
  objectKey: string,
  body: Buffer,
  contentType = 'application/octet-stream',
): Promise<void> {
  const payloadHash = sha256Hex(body);
  const { url, headers } = signR2Request(
    config,
    'PUT',
    objectKey,
    payloadHash,
    {
      'content-type': contentType,
    },
  );
  const response = await fetch(url, {
    method: 'PUT',
    headers,
    body: new Uint8Array(body),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    throw new Error(`R2 PUT ${objectKey} failed with HTTP ${response.status}`);
  }
}

export async function getR2Object(
  config: R2Config,
  objectKey: string,
): Promise<Buffer | null> {
  const payloadHash = sha256Hex('');
  const { url, headers } = signR2Request(config, 'GET', objectKey, payloadHash);
  const response = await fetch(url, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`R2 GET ${objectKey} failed with HTTP ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

export async function headR2Object(
  config: R2Config,
  objectKey: string,
): Promise<boolean> {
  const payloadHash = sha256Hex('');
  const { url, headers } = signR2Request(
    config,
    'HEAD',
    objectKey,
    payloadHash,
  );
  const response = await fetch(url, {
    method: 'HEAD',
    headers,
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 404) return false;
  if (!response.ok) {
    throw new Error(`R2 HEAD ${objectKey} failed with HTTP ${response.status}`);
  }
  return true;
}

export async function deleteR2Object(
  config: R2Config,
  objectKey: string,
): Promise<void> {
  const payloadHash = sha256Hex('');
  const { url, headers } = signR2Request(
    config,
    'DELETE',
    objectKey,
    payloadHash,
  );
  const response = await fetch(url, {
    method: 'DELETE',
    headers,
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok && response.status !== 404) {
    throw new Error(
      `R2 DELETE ${objectKey} failed with HTTP ${response.status}`,
    );
  }
}
