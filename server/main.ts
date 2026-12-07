// Local server for development and the simulator (never shipped): the same handler under /folio on
// :8804. FOLIO_FAKE_ETORO=1 answers from fixtures/ instead of public-api.etoro.com, so nothing
// leaves the machine. The app key comes from .env (npm run app-key).
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import http from 'node:http';
import { createFolio } from './app.ts';
import { fakeEtoro } from './fake-etoro.ts';

if (existsSync(new URL('../.env', import.meta.url))) process.loadEnvFile(new URL('../.env', import.meta.url));
const PORT = Number(process.env.FOLIO_PORT ?? 8804);
const fake = process.env.FOLIO_FAKE_ETORO === '1';
const appKey = process.env.FOLIO_APP_KEY;
if (!appKey) console.warn('[folio] FOLIO_APP_KEY missing from .env: run npm run app-key; every request will be refused');

const folio = createFolio({
  appKeySha256: appKey ? createHash('sha256').update(appKey).digest('hex') : undefined,
  fetch: fake ? fakeEtoro().fetch : undefined,
  onFault: (f) => console.warn('[folio] fault', f.route, f.error),
});

http
  .createServer((req, res) => {
    const url = req.url ?? '/';
    if (url !== '/folio' && !url.startsWith('/folio/') && !url.startsWith('/folio?')) {
      res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not found"}');
      return;
    }
    req.url = url.slice('/folio'.length) || '/';
    void folio.http(req, res);
  })
  .listen(PORT, () => console.log(`[folio] http://127.0.0.1:${PORT}/folio (${fake ? 'fake eToro from fixtures/' : 'public-api.etoro.com'})`));
