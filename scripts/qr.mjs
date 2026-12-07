#!/usr/bin/env node
// `npm run qr`: the Widget preview QR. Starts the dev server on :5218 (the widget's requests go to
// the deployed relay, https://er-server.onrender.com/folio, unless FOLIO_SERVER says otherwise) and
// prints `evenhub qr` for http://<this Mac's LAN IP>:5218/. Scan it in the Even app: Even Hub →
// profile → Developer hub → Widget preview. Ctrl+C stops the dev server.
import { spawn, execFileSync } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 5218;
const lan = Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal && /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(i.address))?.address;
if (!lan) {
  console.error('[qr] no LAN IPv4 address found');
  process.exit(1);
}
const vite = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort', '--host'], { cwd: root, stdio: 'inherit' });
process.on('SIGINT', () => vite.kill('SIGTERM'));
await new Promise((r) => setTimeout(r, 2500));
const url = `http://${lan}:${PORT}/`;
console.log(`[qr] Widget preview for ${url} (manifest ${url}widget/manifest.json)`);
execFileSync('npx', ['evenhub', 'qr', '--url', url], { cwd: root, stdio: 'inherit' });
