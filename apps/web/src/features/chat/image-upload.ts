export const MAX_CHAT_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_AVATAR_SOURCE_BYTES = 15 * 1024 * 1024;
const MAX_IMAGE_SOURCE_BYTES = 60 * 1024 * 1024;
const MAX_IMAGE_EDGE = 2048;
const AVATAR_OUTPUT_EDGE = 512;
const TARGET_IMAGE_UPLOAD_BYTES = 850 * 1024;
const TARGET_AVATAR_UPLOAD_BYTES = 380 * 1024;
const DECODE_TIMEOUT_MS = 10_000;

export type ChatUploadType = 'image' | 'file';

const SUPPORTED_IMAGE_MIME = /^image\/(png|jpe?g|webp|bmp|avif|heic|heif)$/;
const SUPPORTED_IMAGE_EXT = /\.(png|jpe?g|jfif|webp|bmp|avif|heic|heif)$/i;
const MUST_CONVERT_IMAGE_MIME = /^image\/(bmp|avif|heic|heif)$/;
const MUST_CONVERT_IMAGE_EXT = /\.(bmp|avif|heic|heif)$/i;
const GENERIC_CLIPBOARD_NAME =
  /^(image(\.(png|jpe?g|jfif|webp|bmp|gif|avif|heic|heif))?|blob)$/i;
const OUTPUT_QUALITIES = [0.85, 0.72, 0.58] as const;

type DecodedSource = {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
};

/**
 * Classifies whether a selected attachment should be uploaded as an image or generic file.
 * Handles non-standard `image/jpg` MIME types and extension fallbacks when browsers omit MIME.
 */
export function classifyChatUpload(
  file: Pick<File, 'name' | 'type'>,
): ChatUploadType {
  const mime = file.type.trim().toLowerCase().split(';')[0] ?? '';
  if (SUPPORTED_IMAGE_MIME.test(mime)) return 'image';
  if (mime === '' || mime === 'application/octet-stream') {
    if (SUPPORTED_IMAGE_EXT.test(file.name.trim())) return 'image';
  }
  return 'file';
}

/**
 * Scales dimensions proportionally so neither edge exceeds `maxEdge`.
 */
export function fitImageDimensions(
  width: number,
  height: number,
  maxEdge = MAX_IMAGE_EDGE,
): { width: number; height: number } {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    maxEdge <= 0
  ) {
    return { width: 0, height: 0 };
  }
  if (width <= maxEdge && height <= maxEdge) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxEdge / Math.max(width, height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function stripUnsafeNameChars(value: string): string {
  let out = '';
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code <= 0x1f || code === 0x7f || ch === '/' || ch === '\\') {
      out += '_';
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Sanitizes any upload filename so it always satisfies UploadMessageDto
 * (1..255 chars, no control bytes or path separators) while preserving extensions.
 */
export function sanitizeUploadFileName(
  originalName: string | null | undefined,
  fallback = 'file',
): string {
  const cleaned = stripUnsafeNameChars(originalName ?? '').trim();
  if (!cleaned) return fallback;
  if (cleaned.length <= 255) return cleaned;
  const extMatch = /(\.[a-z0-9]{1,16})$/i.exec(cleaned);
  const ext = extMatch?.[1] ?? '';
  const baseLimit = Math.max(1, 255 - ext.length);
  const base = cleaned
    .slice(0, ext ? cleaned.length - ext.length : cleaned.length)
    .slice(0, baseLimit)
    .trim();
  return `${base || fallback}${ext}`.slice(0, 255);
}

/**
 * Normalizes a client-reported MIME type to match UploadMessageDto (1..127 chars,
 * no parameters) and falls back to `application/octet-stream`.
 */
export function normalizeUploadMimeType(rawMime?: string | null): string {
  const base = (rawMime ?? '').trim().toLowerCase().split(';')[0]?.trim() ?? '';
  if (
    base.length >= 1 &&
    base.length <= 127 &&
    base.indexOf('/') > 0 &&
    base.indexOf('/') < base.length - 1
  ) {
    return base;
  }
  return 'application/octet-stream';
}

/**
 * Checks whether the raw file header matches a format directly decoded by backend Sharp
 * (PNG, JPEG, or WebP).
 */
export function hasServerSupportedImageHeader(bytes: Uint8Array): boolean {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return true;
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return true;
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return true;
  }
  return false;
}

async function readFileHeader(file: File): Promise<Uint8Array | null> {
  if (typeof file.slice !== 'function') return null;
  try {
    const buffer = await file.slice(0, 16).arrayBuffer();
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}

/**
 * Builds a sanitized upload filename matching the new image MIME extension and DTO length limits.
 */
export function buildOptimizedImageName(
  originalName: string,
  mimeType: string,
): string {
  const ext =
    mimeType === 'image/webp'
      ? '.webp'
      : mimeType === 'image/png'
        ? '.png'
        : '.jpg';
  const cleaned = stripUnsafeNameChars(originalName)
    .trim()
    .replace(/\.[a-z0-9]{1,8}$/i, '');
  const base = (cleaned || 'image').slice(0, 255 - ext.length);
  return `${base}${ext}`;
}

function extFromMime(mime: string): string {
  switch (mime) {
    case 'image/png':
      return '.png';
    case 'image/jpeg':
    case 'image/jpg':
      return '.jpg';
    case 'image/webp':
      return '.webp';
    case 'image/bmp':
      return '.bmp';
    case 'image/avif':
      return '.avif';
    case 'image/heic':
      return '.heic';
    case 'image/heif':
      return '.heif';
    case 'image/gif':
      return '.gif';
    default:
      return '';
  }
}

/**
 * Extracts image or generic file attachments from a clipboard/drag `DataTransfer`,
 * normalizing generic screenshot filenames (e.g. `image.png`) into distinct names.
 */
export function extractPastedFiles(
  dataTransfer:
    | {
        items?: ArrayLike<Pick<DataTransferItem, 'kind' | 'getAsFile'>> | null;
        files?: ArrayLike<File> | null;
      }
    | null
    | undefined,
  now = Date.now(),
): File[] {
  if (!dataTransfer) return [];
  const raw: File[] = [];
  if (dataTransfer.items) {
    for (let i = 0; i < dataTransfer.items.length; i++) {
      const item = dataTransfer.items[i];
      if (item?.kind === 'file') {
        const file = item.getAsFile();
        if (file) raw.push(file);
      }
    }
  }
  if (raw.length === 0 && dataTransfer.files) {
    for (let i = 0; i < dataTransfer.files.length; i++) {
      const file = dataTransfer.files[i];
      if (file) raw.push(file);
    }
  }
  return raw.map((file, index) => {
    const trimmed = file.name.trim();
    if (trimmed && !GENERIC_CLIPBOARD_NAME.test(trimmed)) {
      return file;
    }
    const mime = file.type.trim().toLowerCase().split(';')[0] ?? '';
    const ext =
      extFromMime(mime) ||
      (/\.[a-z0-9]{1,8}$/i.exec(trimmed)?.[0].toLowerCase() ?? '.bin');
    const prefix = mime.startsWith('image/') ? 'anh-dan' : 'tep-dan';
    const nextName = `${prefix}-${now}-${index + 1}${ext}`;
    return new File([file], nextName, {
      type: file.type,
      lastModified: file.lastModified || now,
    });
  });
}

async function decodeImage(file: File): Promise<DecodedSource | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // Fall back to HTMLImageElement when createImageBitmap rejects the file container.
    }
  }

  if (
    typeof Image === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return null;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      const timer = window.setTimeout(() => {
        el.onload = null;
        el.onerror = null;
        reject(new Error('Image decode timed out'));
      }, DECODE_TIMEOUT_MS);

      el.onload = () => {
        window.clearTimeout(timer);
        resolve(el);
      };
      el.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Image decode failed'));
      };
      el.src = objectUrl;
    });

    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      release: () => URL.revokeObjectURL(objectUrl),
    };
  } catch {
    URL.revokeObjectURL(objectUrl);
    return null;
  }
}

function encodeCanvas(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (!blob || blob.size === 0 || blob.type !== mimeType) {
          resolve(null);
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality,
    );
  });
}

/**
 * Downscales and compresses oversized chat images client-side so camera photos upload reliably
 * within server pixel, file-size, and reverse-proxy body limits.
 */
export async function prepareChatUploadFile(
  file: File,
): Promise<{ file: File; type: ChatUploadType }> {
  const type = classifyChatUpload(file);
  if (
    type !== 'image' ||
    file.size === 0 ||
    file.size > MAX_IMAGE_SOURCE_BYTES ||
    typeof document === 'undefined'
  ) {
    return { file, type };
  }

  const mime = file.type.trim().toLowerCase().split(';')[0] ?? '';
  const header = await readFileHeader(file);
  const serverSupportedHeader = header
    ? hasServerSupportedImageHeader(header)
    : true;
  const mustConvertFormat =
    !serverSupportedHeader ||
    MUST_CONVERT_IMAGE_MIME.test(mime) ||
    MUST_CONVERT_IMAGE_EXT.test(file.name);

  const decoded = await decodeImage(file);
  if (!decoded) {
    // If neither the browser nor backend Sharp supports the raw format (e.g. HEIC on
    // Windows Chrome or misnamed files), fall back to sending as a regular file.
    return { file, type: mustConvertFormat ? 'file' : type };
  }

  let target: { width: number; height: number };
  let canvas: HTMLCanvasElement;
  try {
    target = fitImageDimensions(decoded.width, decoded.height, MAX_IMAGE_EDGE);
    const needsResize =
      target.width < decoded.width || target.height < decoded.height;
    const needsCompress = file.size > TARGET_IMAGE_UPLOAD_BYTES;
    if (target.width === 0 || target.height === 0) {
      return { file, type: mustConvertFormat ? 'file' : type };
    }
    if (!needsResize && !needsCompress && !mustConvertFormat) {
      return { file, type };
    }

    canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { file, type: mustConvertFormat ? 'file' : type };
    ctx.drawImage(decoded.source, 0, 0, target.width, target.height);
  } catch {
    return { file, type: mustConvertFormat ? 'file' : type };
  } finally {
    decoded.release();
  }

  let bestBlob: Blob | null = null;
  for (const mimeType of ['image/webp', 'image/jpeg'] as const) {
    for (const quality of OUTPUT_QUALITIES) {
      const candidate = await encodeCanvas(canvas, mimeType, quality);
      if (!candidate) break;
      if (!bestBlob || candidate.size < bestBlob.size) {
        bestBlob = candidate;
      }
      if (candidate.size <= TARGET_IMAGE_UPLOAD_BYTES) {
        return {
          file: new File(
            [candidate],
            buildOptimizedImageName(file.name, candidate.type),
            {
              type: candidate.type,
              lastModified: file.lastModified,
            },
          ),
          type,
        };
      }
    }
  }

  if (!bestBlob) {
    return { file, type: mustConvertFormat ? 'file' : type };
  }

  const mustReplace =
    mustConvertFormat ||
    target.width < decoded.width ||
    target.height < decoded.height ||
    file.size > MAX_CHAT_FILE_BYTES;

  if (!mustReplace && bestBlob.size >= file.size) {
    return { file, type };
  }

  return {
    file: new File(
      [bestBlob],
      buildOptimizedImageName(file.name, bestBlob.type),
      {
        type: bestBlob.type,
        lastModified: file.lastModified,
      },
    ),
    type,
  };
}

/**
 * Computes a centered square crop region and target output edge for avatar thumbnails.
 */
export function centerSquareCrop(
  width: number,
  height: number,
  maxEdge = AVATAR_OUTPUT_EDGE,
): {
  sx: number;
  sy: number;
  sWidth: number;
  sHeight: number;
  outEdge: number;
} {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    maxEdge <= 0
  ) {
    return { sx: 0, sy: 0, sWidth: 0, sHeight: 0, outEdge: 0 };
  }
  const side = Math.min(width, height);
  const sx = Math.max(0, Math.floor((width - side) / 2));
  const sy = Math.max(0, Math.floor((height - side) / 2));
  const outEdge = Math.max(1, Math.min(Math.round(side), Math.round(maxEdge)));
  return { sx, sy, sWidth: side, sHeight: side, outEdge };
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('FILE_READ_FAILED'));
      reader.readAsDataURL(blob);
    });
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  const mime =
    blob.type === 'image/jpg'
      ? 'image/jpeg'
      : blob.type || 'application/octet-stream';
  return `data:${mime};base64,${btoa(binary)}`;
}

/**
 * Validates, center-crops to a crisp square, and compresses a user-selected photo
 * (up to 15 MB) into a base64 Data URL guaranteed to fit the API's avatar DTO & Sharp pipeline.
 */
export async function prepareAvatarDataUrl(file: File): Promise<string> {
  if (!file || file.size === 0) {
    throw new Error('AVATAR_EMPTY');
  }
  if (file.size > MAX_AVATAR_SOURCE_BYTES) {
    throw new Error('AVATAR_SOURCE_TOO_LARGE');
  }
  if (classifyChatUpload(file) !== 'image') {
    throw new Error('AVATAR_UNSUPPORTED_FORMAT');
  }

  const normalizedMime = (() => {
    const raw = file.type.trim().toLowerCase().split(';')[0] ?? '';
    if (raw === 'image/jpg') return 'image/jpeg';
    if (raw === 'image/png' || raw === 'image/jpeg' || raw === 'image/webp') {
      return raw;
    }
    if (/\.png$/i.test(file.name)) return 'image/png';
    if (/\.webp$/i.test(file.name)) return 'image/webp';
    if (/\.jpe?g$/i.test(file.name)) return 'image/jpeg';
    return '';
  })();

  if (typeof document !== 'undefined') {
    const decoded = await decodeImage(file);
    if (decoded) {
      try {
        const crop = centerSquareCrop(
          decoded.width,
          decoded.height,
          AVATAR_OUTPUT_EDGE,
        );
        if (crop.outEdge > 0) {
          const canvas = document.createElement('canvas');
          canvas.width = crop.outEdge;
          canvas.height = crop.outEdge;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(
              decoded.source,
              crop.sx,
              crop.sy,
              crop.sWidth,
              crop.sHeight,
              0,
              0,
              crop.outEdge,
              crop.outEdge,
            );
            for (const quality of [0.88, 0.76, 0.62, 0.48] as const) {
              const webpBlob = await encodeCanvas(
                canvas,
                'image/webp',
                quality,
              );
              if (!webpBlob) break;
              if (webpBlob.size <= TARGET_AVATAR_UPLOAD_BYTES) {
                return blobToDataUrl(webpBlob);
              }
            }
            // Fallback to JPEG on warm white surface if WebP encoding is unsupported.
            ctx.globalCompositeOperation = 'destination-over';
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, crop.outEdge, crop.outEdge);
            ctx.globalCompositeOperation = 'source-over';
            for (const quality of [0.86, 0.74, 0.6, 0.45] as const) {
              const jpegBlob = await encodeCanvas(
                canvas,
                'image/jpeg',
                quality,
              );
              if (!jpegBlob) break;
              if (jpegBlob.size <= TARGET_AVATAR_UPLOAD_BYTES) {
                return blobToDataUrl(jpegBlob);
              }
            }
          }
        }
      } finally {
        decoded.release();
      }
    }
  }

  if (file.size <= TARGET_AVATAR_UPLOAD_BYTES && normalizedMime) {
    const fallbackBlob =
      file.type === normalizedMime
        ? file
        : new Blob([file], { type: normalizedMime });
    return blobToDataUrl(fallbackBlob);
  }

  throw new Error('AVATAR_DECODE_FAILED');
}
