import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  encryptMessageBytes,
  isEncryptedMessageBytes,
} from '../database/message-encryption';
import { getR2Config, headR2Object, putR2Object } from './r2-storage';

async function main() {
  const r2 = getR2Config();
  if (!r2) {
    throw new Error(
      'R2 is not configured. Set R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_BUCKET_NAME.',
    );
  }
  const roots = process.env.CHAT_FILES_DIR
    ? [resolve(process.env.CHAT_FILES_DIR)]
    : [
        ...new Set([
          resolve('storage/chat'),
          resolve(__dirname, '../../../storage/chat'),
        ]),
      ].filter((dir) => existsSync(dir));

  let uploaded = 0;
  let skipped = 0;
  let total = 0;

  for (const root of roots) {
    const entries = await readdir(root, { withFileTypes: true }).catch(
      (err) => {
        if (
          err &&
          typeof err === 'object' &&
          'code' in err &&
          err.code === 'ENOENT'
        )
          return [];
        throw err;
      },
    );

    const files = entries
      .filter((entry) => entry.isFile() && /^[0-9a-f-]{36}$/i.test(entry.name))
      .map((entry) => entry.name)
      .sort();

    total += files.length;
    for (const name of files) {
      const key = `chat/${name.toLowerCase()}`;
      if (await headR2Object(r2, key)) {
        skipped++;
        continue;
      }
      const raw = await readFile(resolve(root, name));
      const payload = isEncryptedMessageBytes(raw)
        ? raw
        : encryptMessageBytes(raw);
      await putR2Object(r2, key, payload);
      uploaded++;
    }
  }

  console.log(
    `R2 migration complete (${r2.bucket}): uploaded=${uploaded}, skipped=${skipped}, total=${total}`,
  );
}

void main().catch((error: unknown) => {
  console.error(
    'R2 migration failed:',
    error instanceof Error ? error.message : error,
  );
  process.exitCode = 1;
});
