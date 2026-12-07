#!/usr/bin/env node
// `npm run er:host`: loads er-pack/ the way er-server does (Node 24 type stripping, default export,
// createHandler with a host-like ctx, /folio stripped) and checks the routes that need no eToro call:
// health, CORS preflight, the app-key gate and missing keys. Run `npm run er:pack` first.
import { createHash } from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const entry = pathToFileURL(path.resolve('er-pack/server/module.ts')).href;
const mod = (await import(entry)).default;
const APP_KEY = 'host-test-app-key-000';
const logs = [];
const log = Object.assign((...a) => logs.push(a), { info: (...a) => logs.push(a), warn: (...a) => logs.push(a), error: (...a) => logs.push(a), debug: () => {}, fatal: () => {}, trace: () => {}, silent: () => {}, child: () => log });
const h = await mod.createHandler({ id: 'folio', env: { ER_FOLIO_APP_KEY_SHA256: createHash('sha256').update(APP_KEY).digest('hex') }, log, basePath: '/folio', origin: 'http://x', publicUrl: 'http://x/folio', pg: null, dbPath: null, dataDir: '/tmp', signal: new AbortController().signal });
const srv = http.createServer((req, res) => {
  req.url = req.url.slice('/folio'.length) || '/';
  h.http(req, res);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}/folio`;
const check = (cond, what) => {
  if (!cond) {
    console.error(`✗ ${what}`);
    process.exitCode = 1;
  } else console.log(`✓ ${what}`);
};
const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, json: await r.json() }));

check(mod.id === 'folio' && mod.contract === 1, `module folio ${mod.version}, contract 1`);
const health = await (await fetch(`${base}/health`)).json();
check(health.ok && health.configured && health.stores === 'nothing', `GET /folio/health → ${JSON.stringify(health)}`);
check((await mod.health()).configured === true, 'registry health() reports configured');
const pre = await fetch(`${base}/widget`, { method: 'OPTIONS' });
check(pre.status === 204 && pre.headers.get('access-control-allow-origin') === '*', 'OPTIONS preflight 204 with CORS');
const noApp = await post('/widget', { pk: 'aaaaaaaaaa', uk: 'bbbbbbbbbb', env: 'real', ak: 'wrong' });
check(noApp.status === 200 && noApp.json.status.replace(/\n/g, ' ') === 'Update Folio to reconnect', 'wrong app key refused before any eToro call');
const noKeys = await post('/widget', { env: 'real', ak: APP_KEY });
check(noKeys.json.status.replace(/\n/g, ' ') === 'Add your eToro keys in Folio settings', 'missing keys → setup line');
const t = await post('/test', { env: 'real', ak: APP_KEY });
check(t.json.ok === false, 'POST /folio/test without keys → ok:false');
check(logs.length === 0, `nothing logged (${logs.length} lines)`);
srv.close();
