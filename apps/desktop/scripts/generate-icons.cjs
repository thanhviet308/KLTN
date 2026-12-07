const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

function buildAppSvg({ size = 512, withWordmark = true } = {}) {
  const emblemTransform = withWordmark
    ? 'translate(0, -42) scale(0.98)'
    : 'translate(-8, -20) scale(1.10)';

  const wordmarkMarkup = withWordmark
    ? `<g filter="url(#pp-tsh)" transform="translate(256, 424) scale(0.94) translate(-256, -413)">
        <g transform="translate(56, 0)" fill="none" stroke="#FFFFFF" stroke-width="15" stroke-linecap="round" stroke-linejoin="round">
          <path d="M 0 433 L 0 373 L 19 373 A 17 16.5 0 0 1 19 406 L 0 406" />
          <path d="M 57 393 L 57 433" />
          <circle cx="57" cy="371" r="8.5" fill="#FFFFFF" stroke="none" />
          <path d="M 81 393 L 81 433" />
          <path d="M 81 408 A 16.5 16 0 0 1 114 408 L 114 433" />
          <ellipse cx="153" cy="413" rx="16" ry="19.5" />
          <path d="M 169 393 L 169 435 C 169 449, 158 456, 145 456 C 139 456, 134 454, 130 451" />
          <path d="M 197 433 L 197 373 L 216 373 A 17 16.5 0 0 1 216 406 L 197 406" />
          <ellipse cx="272" cy="413" rx="17.5" ry="19.5" />
          <path d="M 312 393 L 312 433" />
          <path d="M 312 408 A 16.5 16 0 0 1 345 408 L 345 433" />
          <ellipse cx="384" cy="413" rx="16" ry="19.5" />
          <path d="M 400 393 L 400 435 C 400 449, 389 456, 376 456 C 370 456, 365 454, 361 451" />
        </g>
      </g>`
    : '';

  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
      <defs>
        <linearGradient id="pp-bg" x1="6%" y1="4%" x2="92%" y2="96%">
          <stop offset="0%" stop-color="#FCC58F" />
          <stop offset="34%" stop-color="#FA9870" />
          <stop offset="70%" stop-color="#F86B5B" />
          <stop offset="100%" stop-color="#F64D53" />
        </linearGradient>
        <radialGradient id="pp-glow" cx="18%" cy="14%" r="58%">
          <stop offset="0%" stop-color="#FFE6C2" stop-opacity="0.46" />
          <stop offset="100%" stop-color="#FFE6C2" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="pp-front" x1="22%" y1="12%" x2="82%" y2="94%">
          <stop offset="0%" stop-color="#FFFFFF" />
          <stop offset="66%" stop-color="#FFF9F8" />
          <stop offset="100%" stop-color="#FFE4DF" />
        </linearGradient>
        <linearGradient id="pp-back" x1="30%" y1="8%" x2="75%" y2="96%">
          <stop offset="0%" stop-color="#FFF0EC" stop-opacity="0.82" />
          <stop offset="55%" stop-color="#FFCFC7" stop-opacity="0.66" />
          <stop offset="100%" stop-color="#FFB7AD" stop-opacity="0.56" />
        </linearGradient>
        <linearGradient id="pp-dots" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#FA7963" />
          <stop offset="100%" stop-color="#F65555" />
        </linearGradient>
        <linearGradient id="pp-orbit" x1="0%" y1="85%" x2="100%" y2="15%">
          <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.94" />
          <stop offset="48%" stop-color="#FFFFFF" stop-opacity="0.70" />
          <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0.95" />
        </linearGradient>
        <filter id="pp-sh" x="-20%" y="-20%" width="140%" height="145%">
          <feDropShadow dx="0" dy="10" stdDeviation="11" flood-color="#C63132" flood-opacity="0.21" />
        </filter>
        <filter id="pp-tsh" x="-15%" y="-15%" width="130%" height="140%">
          <feDropShadow dx="0" dy="4" stdDeviation="5" flood-color="#C63132" flood-opacity="0.20" />
        </filter>
      </defs>
      <rect width="512" height="512" rx="116" fill="url(#pp-bg)" />
      <rect width="512" height="512" rx="116" fill="url(#pp-glow)" />
      <g transform="${emblemTransform}">
        <path d="M 258 192 C 294 171, 330 156, 362 147 C 332 162, 297 179, 264 201 Z" fill="#FFFFFF" fill-opacity="0.80" />
        <g filter="url(#pp-sh)">
          <path d="M 310 194 C 368 194, 412 232, 412 281 C 412 310, 396 335, 371 351 C 374 363, 381 373, 388 380 C 392 384, 389 391, 382 390 C 366 388, 350 381, 338 371 C 328 373, 318 374, 307 374 C 247 374, 200 335, 200 283 C 200 233, 248 194, 310 194 Z" fill="url(#pp-back)" />
        </g>
        <g filter="url(#pp-sh)">
          <path d="M 216 132 C 285 132, 339 175, 339 231 C 339 287, 285 330, 215 330 C 194 330, 174 326, 157 319 C 141 330, 124 336, 110 338 C 101 339, 97 332, 102 324 C 109 313, 115 301, 117 289 C 101 273, 92 253, 92 231 C 92 175, 147 132, 216 132 Z" fill="url(#pp-front)" />
          <circle cx="165" cy="232" r="17.5" fill="url(#pp-dots)" />
          <circle cx="215" cy="232" r="17.5" fill="url(#pp-dots)" />
          <circle cx="265" cy="232" r="17.5" fill="url(#pp-dots)" />
        </g>
        <path d="M 99 278 C 62 312, 57 347, 94 361 C 142 379, 248 353, 340 302 C 419 258, 454 209, 431 186 C 422 177, 405 175, 383 179 C 401 179, 414 183, 419 192 C 433 213, 394 257, 321 296 C 234 343, 140 364, 102 348 C 76 336, 78 308, 105 281 Z" fill="url(#pp-orbit)" />
        <path d="M 192 355 C 256 347, 328 319, 383 279 C 330 312, 260 340, 194 351 Z" fill="#FFFFFF" fill-opacity="0.62" />
        <g filter="url(#pp-sh)">
          <path d="M 442 100 C 448 98, 451 104, 448 110 L 415 174 C 412 180, 405 181, 400 177 L 389 156 L 377 175 C 374 178, 370 177, 370 173 L 372 146 L 339 134 C 333 132, 334 124, 340 122 L 442 100 Z" fill="#FFFFFF" />
          <path d="M 447 102 L 372 146 L 370 173 C 370 177, 374 178, 377 175 L 389 156 L 447 102 Z" fill="#F9C7BE" />
          <path d="M 370 173 L 389 156 L 377 175 C 374 178, 370 177, 370 173 Z" fill="#EE9D92" />
        </g>
      </g>
      ${wordmarkMarkup}
    </svg>`,
  );
}

function buildBadgeSvg(size) {
  const r = size / 2;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <circle cx="${r}" cy="${r}" r="${r - 1.5}" fill="#d63629" stroke="#ffffff" stroke-width="3"/>
    </svg>`,
  );
}

function encodeIco(pngBuffersWithSizes) {
  const count = pngBuffersWithSizes.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;

  for (const { size, buffer } of pngBuffersWithSizes) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4); // Color planes
    entry.writeUInt16LE(32, 6); // Bits per pixel
    entry.writeUInt32LE(buffer.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += buffer.length;
  }

  return Buffer.concat([
    header,
    ...dirEntries,
    ...pngBuffersWithSizes.map((item) => item.buffer),
  ]);
}

async function main() {
  const assetsDir = path.resolve(__dirname, '../assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  const fullWordmarkSvg = buildAppSvg({ size: 512, withWordmark: true });
  const compactMarkSvg = buildAppSvg({ size: 512, withWordmark: false });

  // Optical multi-size ICO:
  // - 48, 64, 128, 256 (Desktop shortcut, Start Menu, Taskbar, Explorer): full logo WITH "PingPong" wordmark
  // - 16, 32 (tiny titlebar / list view): compact mark without microscopic text
  const sizes = [16, 32, 48, 64, 128, 256];
  const icoFrames = [];
  for (const size of sizes) {
    const srcSvg = size >= 48 ? fullWordmarkSvg : compactMarkSvg;
    const buffer = await sharp(srcSvg).resize(size, size).png().toBuffer();
    icoFrames.push({ size, buffer });
  }

  const icon512 = await sharp(fullWordmarkSvg).png().toBuffer();
  const tray32 = await sharp(compactMarkSvg).resize(32, 32).png().toBuffer();
  const badge32 = await sharp(buildBadgeSvg(32)).png().toBuffer();

  fs.writeFileSync(path.join(assetsDir, 'icon.png'), icon512);
  fs.writeFileSync(path.join(assetsDir, 'icon.ico'), encodeIco(icoFrames));
  fs.writeFileSync(path.join(assetsDir, 'tray.png'), tray32);
  fs.writeFileSync(path.join(assetsDir, 'badge.png'), badge32);
  console.log(
    'Generated desktop icons (with contextual PingPong wordmark) in apps/desktop/assets',
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
