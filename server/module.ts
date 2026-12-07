// Folio as a module of the shared er-server host, contract v1 (M3noetius/er-server
// docs/module-contract.md). Mounted at /folio: POST /folio/widget, POST /folio/test,
// GET /folio/health. No database, no jobs, no state between requests, nothing logged per request.
//
// Importing this file has no side effects: no listen, timers, process.exit, loadEnvFile or signal
// handlers. Everything starts in createHandler.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFolio, MAX_BODY } from './app.ts';
import { defineModule, type ModuleContext } from './er-module-kit.ts';

const here = path.dirname(fileURLToPath(import.meta.url));

/** package.json one level up: the repo root in the repo, er-pack/ in the pack. */
function readVersion(): string {
  const file = path.resolve(here, '..', 'package.json');
  if (!existsSync(file)) return '0.0.0-dev';
  const v = (JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown }).version;
  return typeof v === 'string' ? v : '0.0.0-dev';
}
const VERSION = readVersion();

let configured = false;

export default defineModule({
  contract: 1,
  id: 'folio',
  version: VERSION,
  env: {
    // Not secret: the SHA-256 of the app key baked into the private build (npm run app-key).
    optional: ['ER_FOLIO_APP_KEY_SHA256'],
  },
  limits: { maxBodyBytes: MAX_BODY, requestsPerMinute: 120 },
  createHandler(ctx: ModuleContext) {
    const folio = createFolio({
      appKeySha256: ctx.env.ER_FOLIO_APP_KEY_SHA256,
      onFault: (f) => ctx.log.warn(f, 'folio fault'),
    });
    configured = folio.health().configured;
    if (!configured) ctx.log.warn('ER_FOLIO_APP_KEY_SHA256 is not set: every request is refused');
    return { http: folio.http };
  },
  health: () => ({ ok: true, version: VERSION, configured, stores: 'nothing' }),
});
