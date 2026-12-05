const fs = require('node:fs');
const path = require('node:path');

const srcSplash = path.resolve(__dirname, '../src/splash.html');
const distDir = path.resolve(__dirname, '../dist');
fs.mkdirSync(distDir, { recursive: true });
fs.copyFileSync(srcSplash, path.join(distDir, 'splash.html'));
