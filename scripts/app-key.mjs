#!/usr/bin/env node
// `npm run app-key`: makes sure .env holds FOLIO_APP_KEY (a random value baked into private builds so
// strangers can't use the /folio relay) and prints only its SHA-256, the value er-server checks
// (ER_FOLIO_APP_KEY_SHA256, not secret). The key itself is never printed.
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const env = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env');
const read = () => (existsSync(env) ? readFileSync(env, 'utf8') : '');
let key = /^FOLIO_APP_KEY=(.+)$/m.exec(read())?.[1]?.trim();
if (!key) {
  key = randomBytes(24).toString('base64url');
  const cur = read();
  appendFileSync(env, `${cur && !cur.endsWith('\n') ? '\n' : ''}FOLIO_APP_KEY=${key}\n`, { mode: 0o600 });
  console.log('[app-key] new FOLIO_APP_KEY written to .env (gitignored)');
}
console.log(`ER_FOLIO_APP_KEY_SHA256=${createHash('sha256').update(key).digest('hex')}`);
