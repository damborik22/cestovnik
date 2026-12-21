// Copies the web app into www/, the folder Capacitor bundles into the iOS app.
// The PWA on GitHub Pages is served straight from the repo root and does not
// need this step.
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'www');

const FILES = ['index.html', 'manifest.webmanifest', 'css', 'js', 'vendor', 'icons'];

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const f of FILES) cpSync(join(root, f), join(out, f), { recursive: true });
console.log(`Copied ${FILES.join(', ')} to www/`);
