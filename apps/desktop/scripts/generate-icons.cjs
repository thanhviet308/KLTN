const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

function buildAppSvg(size) {
  const rx = Math.round(size * 0.24);
  const fontSize = Math.round(size * 0.58);
  const textY = Math.round(size * 0.71);
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#ce612b"/>
          <stop offset="100%" stop-color="#9e3f14"/>
        </linearGradient>
      </defs>
      <rect width="${size}" height="${size}" rx="${rx}" fill="url(#bg)"/>
      <text x="50%" y="${textY}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="${fontSize}" font-weight="900" fill="#fffdf9">P</text>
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

  const sizes = [16, 32, 48, 64, 128, 256];
  const icoFrames = [];
  for (const size of sizes) {
    const buffer = await sharp(buildAppSvg(512))
      .resize(size, size)
      .png()
      .toBuffer();
    icoFrames.push({ size, buffer });
  }

  const icon512 = await sharp(buildAppSvg(512)).png().toBuffer();
  const tray32 = await sharp(buildAppSvg(512)).resize(32, 32).png().toBuffer();
  const badge32 = await sharp(buildBadgeSvg(32)).png().toBuffer();

  fs.writeFileSync(path.join(assetsDir, 'icon.png'), icon512);
  fs.writeFileSync(path.join(assetsDir, 'icon.ico'), encodeIco(icoFrames));
  fs.writeFileSync(path.join(assetsDir, 'tray.png'), tray32);
  fs.writeFileSync(path.join(assetsDir, 'badge.png'), badge32);
  console.log('Generated desktop icons in apps/desktop/assets');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
