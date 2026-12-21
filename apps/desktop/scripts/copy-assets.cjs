const fs = require('node:fs');
const path = require('node:path');

const distDir = path.resolve(__dirname, '../dist');
fs.mkdirSync(distDir, { recursive: true });
for (const file of ['splash.html', 'incoming.html']) {
  fs.copyFileSync(
    path.resolve(__dirname, '../src', file),
    path.join(distDir, file),
  );
}
