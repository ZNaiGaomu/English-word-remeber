import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcShell = path.join(rootDir, 'dist-single', 'index.html');
const destDistShell = path.join(rootDir, 'dist', 'offline-shell.txt');

if (!fs.existsSync(srcShell)) {
  console.error('[copy-shell] dist-single/index.html not found. Run `npm run build:single` first.');
  process.exit(1);
}

fs.mkdirSync(path.dirname(destDistShell), { recursive: true });
fs.copyFileSync(srcShell, destDistShell);
const kb = (fs.statSync(destDistShell).size / 1024).toFixed(1);
console.log(`[copy-shell] Copied clean offline shell -> dist/offline-shell.txt (${kb} KB)`);
