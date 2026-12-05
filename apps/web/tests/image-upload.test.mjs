import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildOptimizedImageName,
  centerSquareCrop,
  classifyChatUpload,
  extractPastedFiles,
  fitImageDimensions,
  MAX_AVATAR_SOURCE_BYTES,
  prepareAvatarDataUrl,
  prepareChatUploadFile,
} from '../src/features/chat/image-upload.ts';

test('classifyChatUpload accepts standard, jpg-alias, and extension-fallback images', () => {
  assert.equal(
    classifyChatUpload({ name: 'photo.jpg', type: 'image/jpeg' }),
    'image',
  );
  assert.equal(
    classifyChatUpload({ name: 'photo.jpg', type: 'image/jpg' }),
    'image',
  );
  assert.equal(
    classifyChatUpload({ name: 'PHOTO.PNG', type: ' IMAGE/PNG ' }),
    'image',
  );
  assert.equal(
    classifyChatUpload({
      name: 'shot.webp',
      type: 'image/webp; charset=binary',
    }),
    'image',
  );
  assert.equal(
    classifyChatUpload({ name: 'inbound123.jpg', type: '' }),
    'image',
  );
  assert.equal(
    classifyChatUpload({
      name: 'camera.jpeg',
      type: 'application/octet-stream',
    }),
    'image',
  );
  assert.equal(
    classifyChatUpload({ name: 'anim.gif', type: 'image/gif' }),
    'file',
  );
  assert.equal(
    classifyChatUpload({ name: 'notes.pdf', type: 'application/pdf' }),
    'file',
  );
  assert.equal(classifyChatUpload({ name: 'archive.zip', type: '' }), 'file');
});

test('fitImageDimensions preserves aspect ratio within 2048px bounds', () => {
  assert.deepEqual(fitImageDimensions(1280, 720), { width: 1280, height: 720 });
  assert.deepEqual(fitImageDimensions(4096, 3072), {
    width: 2048,
    height: 1536,
  });
  assert.deepEqual(fitImageDimensions(3024, 4032), {
    width: 1536,
    height: 2048,
  });
  assert.deepEqual(fitImageDimensions(6000, 100), { width: 2048, height: 34 });
  assert.deepEqual(fitImageDimensions(0, 100), { width: 0, height: 0 });
  assert.deepEqual(fitImageDimensions(-10, 100), { width: 0, height: 0 });
});

test('buildOptimizedImageName replaces extensions and stays DTO-safe within 255 chars', () => {
  assert.equal(
    buildOptimizedImageName('inbound4723976052364938124.jpg', 'image/webp'),
    'inbound4723976052364938124.webp',
  );
  assert.equal(
    buildOptimizedImageName('dir/sub\\shot.png', 'image/jpeg'),
    'dir_sub_shot.jpg',
  );
  assert.equal(buildOptimizedImageName('', 'image/webp'), 'image.webp');

  const veryLong = `${'a'.repeat(300)}.jpeg`;
  const truncated = buildOptimizedImageName(veryLong, 'image/webp');
  assert.equal(truncated.length, 255);
  assert.ok(truncated.endsWith('.webp'));
  assert.match(truncated, /^[^\x00-\x1f\x7f/\\]+$/);
});

test('prepareChatUploadFile falls back safely when canvas APIs are unavailable', async () => {
  const file = new File([new Uint8Array([1, 2, 3])], 'inbound123.jpg', {
    type: 'image/jpg',
  });
  const result = await prepareChatUploadFile(file);
  assert.equal(result.type, 'image');
  assert.equal(result.file, file);
});

test('extractPastedFiles reads clipboard items, renames generic screenshots, and preserves real filenames', () => {
  const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'image.png', {
    type: 'image/png',
  });
  const docFile = new File([new Uint8Array([37, 80, 68, 70])], 'report.pdf', {
    type: 'application/pdf',
  });
  const pasted = extractPastedFiles(
    {
      items: [
        { kind: 'string', getAsFile: () => null },
        { kind: 'file', getAsFile: () => pngFile },
        { kind: 'file', getAsFile: () => docFile },
      ],
    },
    1700000000000,
  );
  assert.equal(pasted.length, 2);
  assert.equal(pasted[0].name, 'anh-dan-1700000000000-1.png');
  assert.equal(pasted[0].type, 'image/png');
  assert.equal(pasted[1].name, 'report.pdf');
  assert.equal(
    classifyChatUpload({ name: 'clip.bmp', type: 'image/bmp' }),
    'image',
  );
});

test('centerSquareCrop computes centered square source bounds and caps output edge at 512px', () => {
  assert.deepEqual(centerSquareCrop(4032, 3024), {
    sx: 504,
    sy: 0,
    sWidth: 3024,
    sHeight: 3024,
    outEdge: 512,
  });
  assert.deepEqual(centerSquareCrop(1080, 1920), {
    sx: 0,
    sy: 420,
    sWidth: 1080,
    sHeight: 1080,
    outEdge: 512,
  });
  assert.deepEqual(centerSquareCrop(200, 200), {
    sx: 0,
    sy: 0,
    sWidth: 200,
    sHeight: 200,
    outEdge: 200,
  });
  assert.deepEqual(centerSquareCrop(0, 400), {
    sx: 0,
    sy: 0,
    sWidth: 0,
    sHeight: 0,
    outEdge: 0,
  });
});

test('prepareAvatarDataUrl normalizes jpg MIME, enforces 15MB source limit, and rejects non-images', async () => {
  const smallJpg = new File([new Uint8Array([255, 216, 255, 224])], 'me.jpg', {
    type: 'image/jpg',
  });
  const dataUrl = await prepareAvatarDataUrl(smallJpg);
  assert.match(
    dataUrl,
    /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/,
  );

  await assert.rejects(
    prepareAvatarDataUrl(new File([new Uint8Array(0)], 'empty.png')),
    /AVATAR_EMPTY/,
  );
  await assert.rejects(
    prepareAvatarDataUrl(
      new File([new Uint8Array([1, 2, 3])], 'doc.pdf', {
        type: 'application/pdf',
      }),
    ),
    /AVATAR_UNSUPPORTED_FORMAT/,
  );

  const oversized = {
    name: 'huge.jpg',
    type: 'image/jpeg',
    size: MAX_AVATAR_SOURCE_BYTES + 1,
  };
  await assert.rejects(
    prepareAvatarDataUrl(oversized),
    /AVATAR_SOURCE_TOO_LARGE/,
  );
});
