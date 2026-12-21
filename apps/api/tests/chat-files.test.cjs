const assert = require('node:assert/strict');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const { mkdtemp, rm, readdir, readFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { PassThrough, Readable } = require('node:stream');
const test = require('node:test');
const sharp = require('sharp');
const {
  ChatFilesService,
} = require('../dist/modules/messages/chat-files.service');

function makeRequest(bytes, contentType = 'application/octet-stream') {
  const stream = Readable.from([bytes]);
  stream.headers = {
    'content-type': contentType,
    'content-length': String(bytes.length),
  };
  return stream;
}

test('ChatFilesService.receive handles charset params, tolerant JPEG decoding, animated WebP, and rejects invalid images/content-type', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pingpong-chat-files-'));
  const previousDir = process.env.CHAT_FILES_DIR;
  process.env.CHAT_FILES_DIR = dir;
  try {
    const service = new ChatFilesService();

    // Rejects non-octet-stream content-type
    await assert.rejects(
      service.receive(makeRequest(Buffer.from('hello'), 'image/jpeg'), {
        clientMessageId: randomUUID(),
        fileName: 'photo.jpg',
        type: 'image',
      }),
      (err) =>
        err.getStatus?.() === 415 &&
        err.getResponse?.().code === 'INVALID_CONTENT_TYPE',
    );

    // Accepts application/octet-stream with parameters & mixed case
    const plain = await service.receive(
      makeRequest(
        Buffer.from('hello attachment'),
        'Application/Octet-Stream; charset=binary',
      ),
      {
        clientMessageId: randomUUID(),
        fileName: 'notes.txt',
        type: 'file',
      },
    );
    assert.equal(plain.mimeType, 'application/octet-stream');
    assert.equal(plain.size, 16);

    // Rejects empty files
    await assert.rejects(
      service.receive(makeRequest(Buffer.alloc(0)), {
        clientMessageId: randomUUID(),
        fileName: 'empty.txt',
        type: 'file',
      }),
      (err) =>
        err.getStatus?.() === 400 && err.getResponse?.().code === 'EMPTY_FILE',
    );

    // Tolerates minor trailing bytes in JPEG (would fail under failOn: 'warning')
    const validJpeg = await sharp({
      create: { width: 32, height: 32, channels: 3, background: '#336699' },
    })
      .jpeg()
      .toBuffer();
    const trailingBytesJpeg = Buffer.concat([
      validJpeg.subarray(0, validJpeg.length - 4),
    ]);
    const jpegResult = await service.receive(makeRequest(trailingBytesJpeg), {
      clientMessageId: randomUUID(),
      fileName: 'truncated-tail.jpg',
      type: 'image',
    });
    assert.equal(jpegResult.mimeType, 'image/webp');
    assert.equal(jpegResult.fileName, 'truncated-tail.webp');

    // Normalizes animated multi-frame WebP to static WebP instead of rejecting
    const animRaw = Buffer.alloc(16 * 32 * 4);
    animRaw.fill(200, 0, 16 * 16 * 4);
    animRaw.fill(50, 16 * 16 * 4);
    const animatedWebp = await sharp(animRaw, {
      raw: { width: 16, height: 32, channels: 4, pageHeight: 16 },
    })
      .webp({ delay: [100, 100] })
      .toBuffer();
    const animMeta = await sharp(animatedWebp).metadata();
    assert.ok((animMeta.pages ?? 1) > 1, 'fixture must be multi-page WebP');
    const webpResult = await service.receive(makeRequest(animatedWebp), {
      clientMessageId: randomUUID(),
      fileName: 'sticker.webp',
      type: 'image',
    });
    assert.equal(webpResult.mimeType, 'image/webp');
    const savedWebp = await service.readBuffer(webpResult.objectKey);
    const savedMeta = await sharp(savedWebp).metadata();
    assert.equal(savedMeta.format, 'webp');
    assert.equal(savedMeta.pages ?? 1, 1);

    // Still rejects fake non-image files uploaded as image
    await assert.rejects(
      service.receive(makeRequest(Buffer.from('not an image at all')), {
        clientMessageId: randomUUID(),
        fileName: 'fake.png',
        type: 'image',
      }),
      (err) =>
        err.getStatus?.() === 400 &&
        err.getResponse?.().code === 'INVALID_IMAGE',
    );
  } finally {
    if (previousDir === undefined) delete process.env.CHAT_FILES_DIR;
    else process.env.CHAT_FILES_DIR = previousDir;
    await rm(dir, { recursive: true, force: true });
  }
});

test('Cloud+ preserves original photos, streams independent encrypted copies and cleans incomplete uploads', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'pingpong-cloud-parts-'));
  for (const [name, value] of Object.entries({
    CHAT_FILES_DIR: dir,
    MESSAGE_ENCRYPTION_KEYS: '1:' + randomBytes(32).toString('hex'),
  })) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  t.after(() => rm(dir, { recursive: true, force: true }));
  const service = new ChatFilesService();
  const max = 200 * 1048576;
  const photo = await sharp({
    create: { width: 32, height: 32, channels: 3, background: '#a85d36' },
  })
    .jpeg()
    .toBuffer();
  const image = await service.receive(
    makeRequest(photo),
    { clientMessageId: randomUUID(), type: 'image', fileName: 'original.jpg' },
    max,
    true,
  );
  assert.equal(image.mimeType, 'image/jpeg');
  assert.equal(image.fileName, 'original.jpg');
  assert.deepEqual(await service.readBuffer(image.objectKey), photo);
  await service.remove(image.objectKey);

  const input = {
    clientMessageId: randomUUID(),
    type: 'file',
    fileName: 'large.bin',
  };
  const part = randomBytes(8 * 1048576);
  const bytes = Buffer.concat([part, randomBytes(279)]);
  const file = await service.receive(makeRequest(bytes), input, max, true);
  assert.match(file.objectKey, /^parts:/);
  assert.equal(file.sha256, createHash('sha256').update(bytes).digest('hex'));
  const keys = await readdir(dir);
  assert.equal(keys.length, 3);
  for (const key of keys)
    assert.ok(
      (await readFile(join(dir, key)))
        .subarray(0, 5)
        .equals(Buffer.from('PPENC')),
    );
  const copy = await service.copy(file.objectKey);
  await service.remove(file.objectKey);
  const chunks = [];
  for await (const chunk of await service.stream(copy)) chunks.push(chunk);
  assert.ok(Buffer.concat(chunks).equals(bytes));
  await service.remove(copy);
  assert.deepEqual(await readdir(dir), []);

  const stream = Readable.from([part, Buffer.from('overflow')]);
  stream.headers = { 'content-type': 'application/octet-stream' };
  await assert.rejects(
    service.receive(stream, input, part.length, true),
    (e) => e.getResponse?.().code === 'FILE_TOO_LARGE',
  );
  assert.deepEqual(await readdir(dir), []);
});

test('ChatFilesService.receive allows up to 6 concurrent uploads before returning UPLOAD_BUSY', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pingpong-chat-concurrency-'));
  const previousDir = process.env.CHAT_FILES_DIR;
  process.env.CHAT_FILES_DIR = dir;
  const streams = [];
  const uploads = [];
  try {
    const service = new ChatFilesService();
    for (let i = 0; i < 6; i++) {
      const stream = new PassThrough();
      stream.headers = { 'content-type': 'application/octet-stream' };
      streams.push(stream);
      uploads.push(
        service.receive(stream, {
          clientMessageId: randomUUID(),
          fileName: `f-${i}.bin`,
          type: 'file',
        }),
      );
    }

    // 7th concurrent upload hits UPLOAD_BUSY
    await assert.rejects(
      service.receive(makeRequest(Buffer.from('seventh')), {
        clientMessageId: randomUUID(),
        fileName: 'f-7.bin',
        type: 'file',
      }),
      (err) =>
        err.getStatus?.() === 503 && err.getResponse?.().code === 'UPLOAD_BUSY',
    );

    for (const stream of streams) {
      stream.end(Buffer.from('ok'));
    }
    const results = await Promise.all(uploads);
    assert.equal(results.length, 6);
  } finally {
    for (const stream of streams) stream.destroy();
    if (previousDir === undefined) delete process.env.CHAT_FILES_DIR;
    else process.env.CHAT_FILES_DIR = previousDir;
    await rm(dir, { recursive: true, force: true });
  }
});
