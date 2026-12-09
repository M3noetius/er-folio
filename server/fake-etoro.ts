// A stand-in for public-api.etoro.com built from fixtures/ (dev server and tests only; never
// packed). Special key values simulate failures: "reject-key…" → 401, "busy-key…" → 503,
// "limit-key…" → 429, "write-key…" → /me lists a write scope, "noscope-key…" → /me lists none, "demo-key…" → 403 on the Real portfolio, "kyc-key…" → 403 KycRequired, "ipblock-key…" → 403 on everything. It records each request's method and URL (never headers) for the tests.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FetchLike } from './etoro-client.ts';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const load = (f: string): unknown => JSON.parse(readFileSync(path.join(dir, f), 'utf8'));

export const FIXTURE_NOW = Date.parse(readFileSync(path.join(dir, 'NOW.txt'), 'utf8').trim());

export interface FakeEtoro {
  fetch: FetchLike;
  calls: { method: string; url: string }[];
}

export function fakeEtoro(opts: { searchFails?: boolean } = {}): FakeEtoro {
  const calls: { method: string; url: string }[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetch: FetchLike = async (url, init) => {
    calls.push({ method: init.method, url });
    const uk = init.headers['x-user-key'] ?? '';
    if (!init.headers['x-api-key'] || !uk || !init.headers['x-request-id']) return json(401, { errorCode: 'Unauthorized' });
    if (uk.startsWith('reject-key')) return json(401, { errorCode: 'Unauthorized' });
    if (uk.startsWith('busy-key')) return json(503, { error: 'unavailable' });
    if (uk.startsWith('limit-key')) return json(429, { error: 'rate' });
    if (uk.startsWith('ipblock-key')) return json(403, { errorCode: 'Forbidden', errorMessage: 'IP not allowed' });
    const u = new URL(url);
    switch (u.pathname) {
      case '/api/v1/me': {
        const me = load('me.json') as Record<string, unknown>;
        if (uk.startsWith('write-key')) return json(200, { ...me, scopes: ['etoro-public:real:read', 'etoro-public:trade.real:write'] });
        if (uk.startsWith('noscope-key')) return json(200, { ...me, scopes: undefined });
        return json(200, me);
      }
      case '/api/v1/trading/info/real/pnl':
        if (uk.startsWith('demo-key')) return json(403, { errorCode: 'Forbidden', errorMessage: 'demo key' });
        if (uk.startsWith('kyc-key')) return json(403, { errorCode: 'KycRequired', errorMessage: 'verify' });
        return json(200, load('pnl-real.json'));
      case '/api/v1/trading/info/demo/pnl':
        return json(200, load('pnl-demo.json'));
      case '/api/v1/trading/info/real/aggregate-portfolio':
        return json(200, { mirrors: [{ mirrorId: 7001, instrumentAggregates: [{ totalFeesAcctCcy: 0.5 }, { totalFeesAcctCcy: 0.4 }] }] });
      case '/api/v1/trading/info/trade/history': {
        if (!u.searchParams.get('minDate')) return json(400, { errorCode: 'MinDateRequired' });
        // 250 closed trades, every fifth your own, fees 0.2 each: two pages of 200.
        const all = Array.from({ length: 250 }, (_, i) => ({ positionId: 8000 + i, fees: 0.2, parentPositionId: i % 5 === 0 ? 0 : 9000 + i, socialTradeId: 0 }));
        const page = Number(u.searchParams.get('page'));
        const size = Number(u.searchParams.get('pageSize'));
        return json(200, all.slice((page - 1) * size, page * size));
      }
      case '/api/v1/market-data/search': {
        if (opts.searchFails) return json(500, {});
        const ids = new Set((u.searchParams.get('instrumentId') ?? '').split(',').map(Number));
        const all = load('search.json') as { items: { instrumentId: number }[] };
        return json(200, { ...all, items: all.items.filter((i) => ids.has(i.instrumentId)) });
      }
      default:
        return json(404, {});
    }
  };
  return { fetch, calls };
}
