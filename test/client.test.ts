// Read-only by construction: any non-allowlisted path or non-GET method fails here.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ALLOWED, assertAllowed, EtoroClient, ETORO_ORIGIN, guardedFetch, ReadOnlyViolation, type FetchLike } from '../server/etoro-client.ts';
import { fakeEtoro } from '../server/fake-etoro.ts';
import { loadSnapshot, testConnection } from '../server/folio.ts';

const keys = { publicKey: 'pk-test-0000', userKey: 'uk-test-0000' };

describe('endpoint allowlist', () => {
  it('allows exactly the read endpoints Folio uses', () => {
    expect([...ALLOWED.keys()].sort()).toEqual(['/api/v1/market-data/search', '/api/v1/me', '/api/v1/trading/info/demo/pnl', '/api/v1/trading/info/real/pnl']);
    for (const p of ALLOWED.keys()) expect(() => assertAllowed('GET', `${ETORO_ORIGIN}${p}`)).not.toThrow();
    expect(() => assertAllowed('GET', `${ETORO_ORIGIN}/api/v1/market-data/search?instrumentId=1,2&fields=a&pageSize=2`)).not.toThrow();
  });

  it('refuses every other method, path, origin and query', () => {
    const bad: [string, string][] = [
      ['POST', `${ETORO_ORIGIN}/api/v1/me`],
      ['PUT', `${ETORO_ORIGIN}/api/v1/trading/info/real/pnl`],
      ['DELETE', `${ETORO_ORIGIN}/api/v1/me`],
      ['PATCH', `${ETORO_ORIGIN}/api/v1/me`],
      ['get', `${ETORO_ORIGIN}/api/v1/me`],
      ['GET', `${ETORO_ORIGIN}/api/v1/trading/execution/market-open-orders/by-amount`],
      ['GET', `${ETORO_ORIGIN}/api/v1/trading/execution/market-close-orders/positions/1`],
      ['GET', `${ETORO_ORIGIN}/api/v1/trading/info/portfolio`],
      ['GET', `${ETORO_ORIGIN}/api/v1/watchlists`],
      ['GET', `${ETORO_ORIGIN}/api/v1/me/../trading/execution/x`],
      ['GET', `${ETORO_ORIGIN}/api/v1/me/`],
      ['GET', `${ETORO_ORIGIN}/api/v1/trading/info/real/pnl?userKey=x`],
      ['GET', 'https://evil.example/api/v1/me'],
      ['GET', 'http://public-api.etoro.com/api/v1/me'],
      ['GET', 'https://user:pw@public-api.etoro.com/api/v1/me'],
      ['GET', 'not a url'],
    ];
    for (const [m, u] of bad) expect(() => assertAllowed(m, u), `${m} ${u}`).toThrow(ReadOnlyViolation);
  });

  it('the fetch boundary re-checks: a non-GET or a body never reaches the network', async () => {
    const inner = vi.fn<FetchLike>();
    const f = guardedFetch(inner);
    const init = { headers: {}, signal: AbortSignal.timeout(1000), redirect: 'error' as const };
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']) {
      expect(() => f(`${ETORO_ORIGIN}/api/v1/me`, { ...init, method })).toThrow(ReadOnlyViolation);
    }
    expect(() => f(`${ETORO_ORIGIN}/api/v1/me`, { ...init, method: 'GET', body: '{}' } as never)).toThrow(ReadOnlyViolation);
    expect(inner).not.toHaveBeenCalled();
  });

  it('the client refuses unlisted paths before any request', async () => {
    const inner = vi.fn<FetchLike>();
    const c = new EtoroClient(keys, { fetch: inner });
    await expect(c.get('/api/v1/trading/execution/market-open-orders/by-amount')).rejects.toThrow(ReadOnlyViolation);
    await expect(c.get('/api/v1/me', { extra: '1' })).rejects.toThrow(ReadOnlyViolation);
    expect(inner).not.toHaveBeenCalled();
  });

  it('a full refresh and a connection test make only allowlisted GETs to eToro', async () => {
    const fake = fakeEtoro();
    const c = new EtoroClient(keys, { fetch: fake.fetch });
    await loadSnapshot(c, 'real', () => Date.now());
    await loadSnapshot(c, 'demo', () => Date.now());
    await testConnection(c, 'real');
    expect(fake.calls.length).toBeGreaterThanOrEqual(5);
    for (const call of fake.calls) {
      expect(call.method).toBe('GET');
      expect(() => assertAllowed(call.method, call.url)).not.toThrow();
      expect(call.url).not.toContain(keys.userKey);
      expect(call.url).not.toContain(keys.publicKey);
    }
  });
});

describe('no write paths anywhere in the shipped code', () => {
  const files = ['server', 'core'].flatMap((d) =>
    readdirSync(new URL(`../${d}/`, import.meta.url))
      .filter((f) => f.endsWith('.ts') && f !== 'fake-etoro.ts' && f !== 'main.ts')
      .map((f) => [`${d}/${f}`, readFileSync(new URL(`../${d}/${f}`, import.meta.url), 'utf8')] as const),
  );

  it('no trading, transfer or watchlist endpoints, and no other HTTP methods', () => {
    for (const [name, src] of files) {
      expect(src, name).not.toMatch(/trading\/execution|market-open-orders|market-close-orders|\/transfer|\/watchlists|by-amount|by-units/);
      // core/manifest.ts holds the widget's POST to Folio's own endpoint, not an eToro call.
      if (name.startsWith('server/')) expect(src, name).not.toMatch(/method:\s*['"](POST|PUT|DELETE|PATCH)['"]/);
    }
  });

  it('only etoro-client.ts calls fetch', () => {
    for (const [name, src] of files) if (name !== 'server/etoro-client.ts') expect(src, name).not.toMatch(/\bfetch\s*\(/);
  });
});
