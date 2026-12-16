import { HttpException, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Readable, Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Request } from 'express';
import sharp from 'sharp';
import {
  decryptMessageBytes,
  encryptMessageBytes,
} from '../database/message-encryption';
import {
  deleteR2Object,
  getR2Config,
  getR2Object,
  putR2Object,
} from './r2-storage';
import type { UploadMessageDto } from './messages.dto';

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_CONCURRENT_UPLOADS = 6;
const MAX_CONCURRENT_DOWNLOADS = 8;
const UPLOAD_TIMEOUT_MS = 120_000;
const MAX_IMAGE_INPUT_PIXELS = 36_000_000;
function invalid(code: string, status = 400): never {
  throw new HttpException({ code, message: code }, status);
}

@Injectable()
export class ChatFilesService {
  private readonly root = resolve(process.env.CHAT_FILES_DIR ?? 'storage/chat');
  private active = 0;
  private activeDownloads = 0;

  private normalizeKey(key: string) {
    const normalized = key.trim().toLowerCase();
    if (!/^[0-9a-f-]{36}$/.test(normalized))
      invalid('ATTACHMENT_NOT_FOUND', 404);
    return normalized;
  }

  private r2Key(key: string) {
    return `chat/${this.normalizeKey(key)}`;
  }

  path(key: string) {
    return resolve(this.root, this.normalizeKey(key));
  }

  async remove(key: string) {
    const normalized = this.normalizeKey(key);
    const r2 = getR2Config();
    if (r2) {
      await Promise.all([
        deleteR2Object(r2, `chat/${normalized}`),
        rm(resolve(this.root, normalized), { force: true }),
      ]);
      return;
    }
    await rm(resolve(this.root, normalized), { force: true });
  }

  async copy(key: string) {
    const normalized = this.normalizeKey(key);
    if (this.activeDownloads >= MAX_CONCURRENT_DOWNLOADS)
      invalid('DOWNLOAD_BUSY', 503);
    this.activeDownloads++;
    try {
      return await this.saveBuffer(await this.readBufferUnchecked(normalized));
    } finally {
      this.activeDownloads--;
    }
  }

  async saveBuffer(bytes: Buffer) {
    const id = randomUUID();
    const stored = encryptMessageBytes(bytes);
    const r2 = getR2Config();
    if (r2) {
      await putR2Object(r2, `chat/${id}`, stored);
      return id;
    }
    const path = this.path(id);
    const temporary = `${path}.tmp`;
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    try {
      await writeFile(temporary, stored, { flag: 'wx', mode: 0o600 });
      await rename(temporary, path);
      return id;
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async receive(
    request: Request,
    input: UploadMessageDto,
    maxBytes = MAX_BYTES,
  ) {
    const rawContentType = request.headers['content-type'];
    const mediaType =
      typeof rawContentType === 'string'
        ? rawContentType.split(';')[0]?.trim().toLowerCase()
        : '';
    if (mediaType !== 'application/octet-stream')
      invalid('INVALID_CONTENT_TYPE', 415);
    if (Number(request.headers['content-length'] ?? 0) > maxBytes)
      invalid('FILE_TOO_LARGE', 413);
    if (this.active >= MAX_CONCURRENT_UPLOADS) invalid('UPLOAD_BUSY', 503);
    this.active++;
    const id = randomUUID();
    const path = this.path(id);
    const temporary = `${path}.tmp`;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), UPLOAD_TIMEOUT_MS);
    let size = 0;
    try {
      const chunks: Buffer[] = [];
      const maxMb = Math.round(maxBytes / (1024 * 1024));
      const limit = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          size += chunk.length;
          callback(
            size > maxBytes
              ? new HttpException(
                  {
                    code: 'FILE_TOO_LARGE',
                    message: `File exceeds ${maxMb} MB`,
                  },
                  413,
                )
              : null,
            chunk,
          );
        },
      });
      const collector = new Writable({
        write(chunk: Buffer, _encoding, callback) {
          chunks.push(chunk);
          callback();
        },
      });
      await pipeline(request, limit, collector, { signal: abort.signal });
      if (!size) invalid('EMPTY_FILE');
      let bytes = Buffer.concat(chunks);
      chunks.length = 0;
      let mimeType = 'application/octet-stream';
      let fileName = input.fileName;
      if (input.type === 'image') {
        try {
          // Buffer IO works with both the native and WebAssembly image runtime.
          // failOn: 'none' tolerates minor EXIF/ICC/trailing-byte warnings found in
          // real phone/social-media JPEGs and PNGs while still rejecting corrupt/fake files.
          const image = sharp(bytes, {
            limitInputPixels: MAX_IMAGE_INPUT_PIXELS,
            animated: false,
            failOn: 'none',
          });
          const metadata = await image.metadata();
          if (
            !['png', 'jpeg', 'webp'].includes(metadata.format ?? '') ||
            !metadata.width ||
            !metadata.height
          )
            invalid('INVALID_IMAGE');
          bytes = await image
            .rotate()
            .resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 85 })
            .toBuffer();
          mimeType = 'image/webp';
          fileName = `${input.fileName.replace(/\.[^.]*$/, '').slice(0, 250)}.webp`;
        } catch {
          invalid('INVALID_IMAGE');
        }
      } else if (input.type === 'voice') {
        // Browser MediaRecorder containers; never trust a supplied MIME alone.
        if (
          bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) &&
          bytes.subarray(0, 4096).includes(Buffer.from('webm')) &&
          input.mimeType?.startsWith('audio/webm')
        )
          mimeType = 'audio/webm';
        else if (
          bytes.subarray(0, 4).toString() === 'OggS' &&
          bytes.subarray(0, 4096).includes(Buffer.from('OpusHead')) &&
          input.mimeType?.startsWith('audio/ogg')
        )
          mimeType = 'audio/ogg';
        else if (
          bytes.subarray(4, 8).toString() === 'ftyp' &&
          input.mimeType?.startsWith('audio/mp4')
        )
          mimeType = 'audio/mp4';
        else invalid('INVALID_AUDIO');
      }
      size = bytes.length;
      if (size > maxBytes) invalid('FILE_TOO_LARGE', 413);
      // Compare the plaintext bytes and metadata for retries of the same message,
      // while writing only authenticated ciphertext to R2 (or local disk fallback).
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const stored = encryptMessageBytes(bytes);
      // Release plaintext buffer early to reduce peak memory inside the 512 MB container.
      bytes = Buffer.alloc(0);
      const r2 = getR2Config();
      if (r2) {
        await putR2Object(r2, `chat/${id}`, stored);
      } else {
        await mkdir(this.root, { recursive: true, mode: 0o700 });
        await writeFile(temporary, stored, { flag: 'wx', mode: 0o600 });
        await rename(temporary, path);
      }
      return {
        id,
        objectKey: id,
        fileName,
        mimeType,
        size,
        sha256,
        type: input.type,
      };
    } catch (error) {
      const r2 = getR2Config();
      await Promise.all([
        rm(temporary, { force: true }),
        rm(path, { force: true }),
        r2
          ? deleteR2Object(r2, `chat/${id}`).catch(() => undefined)
          : Promise.resolve(),
      ]);
      if (error instanceof HttpException) throw error;
      if (abort.signal.aborted) invalid('UPLOAD_TIMEOUT', 408);
      throw error;
    } finally {
      clearTimeout(timer);
      this.active--;
    }
  }

  private async readBufferUnchecked(normalized: string): Promise<Buffer> {
    const r2 = getR2Config();
    if (r2) {
      const remote = await getR2Object(r2, this.r2Key(normalized));
      if (remote) return decryptMessageBytes(remote);
    }
    let raw: Buffer;
    try {
      raw = await readFile(resolve(this.root, normalized));
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'ENOENT'
      )
        invalid('ATTACHMENT_NOT_FOUND', 404);
      throw error;
    }
    return decryptMessageBytes(raw);
  }

  async readBuffer(key: string): Promise<Buffer> {
    const normalized = this.normalizeKey(key);
    if (this.activeDownloads >= MAX_CONCURRENT_DOWNLOADS)
      invalid('DOWNLOAD_BUSY', 503);
    this.activeDownloads++;
    try {
      return await this.readBufferUnchecked(normalized);
    } finally {
      this.activeDownloads--;
    }
  }

  async stream(key: string) {
    const normalized = this.normalizeKey(key);
    if (this.activeDownloads >= MAX_CONCURRENT_DOWNLOADS)
      invalid('DOWNLOAD_BUSY', 503);
    this.activeDownloads++;
    let buffer: Buffer;
    try {
      buffer = await this.readBufferUnchecked(normalized);
    } catch (error) {
      this.activeDownloads--;
      throw error;
    }
    const readable = Readable.from(buffer);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      this.activeDownloads--;
    };
    readable.once('close', release);
    readable.once('end', release);
    readable.once('error', release);
    return readable;
  }
}
