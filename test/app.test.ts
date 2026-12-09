// The HTTP handler end to end (a real http server, the fake eToro) and the privacy rules: the keys
// never appear in a response, a log line or an error, and nothing about a user is kept.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFolio } from '../server/app.ts';
import { fakeEtoro, FIXTURE_NOW } from '../server/fake-etoro.ts';
import { redact, EtoroError } from '../server/etoro-client.ts';
import { FIELDS } from '../core/layout.ts';

const APP_KEY = 'test-app-key-1234567890';
const PK = 'PKsecretValue_0123456789';
const UK = 'UKsecretValue_9876543210abcdef';

let base = '';
let server: http.Server;
let clock = FIXTURE_NOW;
const faults: unknown[] = [];
const fake = fakeEtoro();
const logs: string[] = [];

beforeAll(async () => {
  for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(' ')));
  const folio = createFolio({
    appKeySha256: createHash('sha256').update(APP_KEY).digest('hex'),
    fetch: fake.fetch,
    now: () => clock,
    onFault: (f) => faults.push(f),
  });
  server = http.createServer((req, res) => void folio.http(req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const seen: string[] = [];
async function post(path: string, body: unknown) {
  const res = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await res.text();
  seen.push(text, JSON.stringify([...res.headers]));
  return { status: res.status, json: JSON.parse(text) as Record<string, unknown>, headers: res.headers };
}
/** The Card's error line: the second line of its head. */
const cardError = (j: Record<string, unknown>) => String(j.head).split('\n')[1];
const body = (o: Record<string, unknown> = {}) => ({ pk: PK, uk: UK, env: 'real', tz: 'UTC', ak: APP_KEY, ...o });

describe('POST /widget', () => {
  it('returns display-ready strings for every container', async () => {
    const r = await post('/widget', body());
    expect(r.status).toBe(200);
    expect(Object.keys(r.json).sort()).toEqual([...FIELDS].sort());
    expect(r.json.head).toMatch(/^P\/L [+-][\d.]+% · Cash [\d.]+%\nCCash [\d.]+% · Fees [\d.]+%( · Real)? · 15:30$/);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(r.headers.get('cache-control')).toBe('no-store');
  });

  it('never an amount of money, in any field', async () => {
    const r = await post('/widget', body());
    for (const v of Object.values(r.json)) expect(String(v)).not.toContain('$');
  });

  it('every widget poll gets fresh numbers: never a 429 the Even app could show as not connected', async () => {
    for (const offset of [0, 30_000, 65_000, 90_000, 119_000]) {
      clock = FIXTURE_NOW + offset;
      const r = await post('/widget', body());
      expect(r.status, `+${offset} ms`).toBe(200);
      expect(String(r.json.cn)).toContain('Position');
    }
    clock = FIXTURE_NOW;
  });

  it('the app key works from either widget field (fixed value or local storage)', async () => {
    const { ak: _drop, ...noAk } = body();
    expect((await post('/widget', { ...noAk, ak2: APP_KEY })).status).toBe(200);
    expect(cardError((await post('/widget', { ...noAk, ak2: APP_KEY })).json)).not.toBe('Update Folio to reconnect');
    expect(cardError((await post('/widget', { ...noAk, ak: 'wrong', ak2: 'wrong' })).json)).toBe('Update Folio to reconnect');
  });

  it('a rejected key: 200 with the one-line error, no numbers', async () => {
    const r = await post('/widget', body({ uk: 'reject-key-0000000' }));
    expect(r.status).toBe(200);
    expect(cardError(r.json)).toBe('Key rejected: check Folio');
    expect(r.json.xhead).toContain('Key rejected: check it in Folio settings');
    expect(r.json.cp).toBe('');
  });

  it('eToro busy on a widget poll: 503 so the app keeps the last good numbers; the phone sees the line', async () => {
    const w = await post('/widget', body({ uk: 'busy-key-00000000' }));
    expect(w.status).toBe(503);
    expect(w.headers.get('retry-after')).toBe('60');
    const p = await post('/widget', body({ uk: 'limit-key-0000000', src: 'phone' }));
    expect(p.status).toBe(200);
    expect(cardError(p.json)).toBe('eToro busy, retrying');
  });

  it('wrong or missing app key, missing keys, junk bodies', async () => {
    expect(cardError((await post('/widget', body({ ak: 'nope' }))).json)).toBe('Update Folio to reconnect');
    expect(cardError((await post('/widget', body({ uk: '' }))).json)).toBe('Add your keys in Folio');
    expect((await post('/widget', `{"pk":"${PK}","uk":"${UK}",`)).status).toBe(200);
    const big = await fetch(`${base}/widget`, { method: 'POST', body: 'x'.repeat(20_000) });
    expect(big.status).toBe(200);
  });

  it('keeps nothing: every refresh asks eToro again', async () => {
    const pnl = () => fake.calls.filter((c) => c.url.endsWith('/real/pnl')).length;
    const n = pnl();
    await post('/widget', body());
    await post('/widget', body());
    expect(pnl()).toBe(n + 2);
  });
});

describe('read-only keys only', () => {
  const pnlCalls = () => fake.calls.filter((c) => c.url.includes('/pnl')).length;

  it('a key with a write scope is refused before the portfolio is read', async () => {
    const n = pnlCalls();
    const w = await post('/widget', body({ uk: 'write-key-00000000' }));
    expect(w.status).toBe(200);
    expect(cardError(w.json)).toBe('Key can trade: use a Read key');
    expect(w.json.cp).toBe('');
    expect((await post('/test', body({ uk: 'write-key-00000000' }))).json).toEqual({ ok: false, error: 'Key can trade: use a Read-only key' });
    expect(pnlCalls()).toBe(n);
  });

  it('a key whose scopes /me does not list is refused too (fail closed)', async () => {
    const n = pnlCalls();
    const w = await post('/widget', body({ uk: 'noscope-key-0000000' }));
    expect(cardError(w.json)).toBe("Can't confirm key is read-only");
    expect((await post('/test', body({ uk: 'noscope-key-0000000' }))).json).toEqual({ ok: false, error: "Can't confirm the key is read-only" });
    expect(pnlCalls()).toBe(n);
  });
});

describe('403s explained', () => {
  it('a Demo key with Account set to Real: detected, with the step and eToro code', async () => {
    expect((await post('/test', body({ uk: 'demo-key-000000000' }))).json).toEqual({
      ok: false,
      error: 'This is a Demo key: set Account to Demo in Folio (eToro 403 Forbidden, Real portfolio)',
    });
    expect(cardError((await post('/widget', body({ uk: 'demo-key-000000000' }))).json)).toBe('Demo key: set Account to Demo');
  });

  it('identity verification and IP allowlist refusals', async () => {
    expect((await post('/test', body({ uk: 'kyc-key-0000000000' }))).json.error).toBe('eToro needs identity verification for Real data (eToro 403 KycRequired, Real portfolio)');
    expect((await post('/test', body({ uk: 'ipblock-key-000000' }))).json.error).toBe("Key needs the User info (Read) permission, and no IP allowlist (eToro 403 Forbidden, account check)");
  });
});

describe('POST /fees (the phone page\'s fees check)', () => {
  it('per copy and own fees, closed trades in one copied total: percentages and counts only', async () => {
    const r = await post('/fees', body());
    const j = r.json as Record<string, any>;
    expect(j.ok).toBe(true);
    expect(JSON.stringify(j)).not.toMatch(/\$/);
    expect(j.period).toEqual({ from: '2026-09-08', to: '2026-12-07', rule: 'since your earliest copy started' });
    expect(j.copies).toHaveLength(1);
    const c = j.copies[0];
    expect(c.name).toBe('@InventedTrader');
    expect(c.openFeesPct).toBeCloseTo((2 / 1800) * 100, 3);
    expect(c.overnightPct).toBeCloseTo((1.2 / 1800) * 100, 3);
    expect(c.transactionPct).toBeCloseTo((0.9 / 1800) * 100, 3);
    expect(c.openPositions).toBe(2);
    // 250 closed trades over two pages: 200 copied (fees 40 of 1,800 put into copies), 50 your own.
    expect(j.closed).toEqual({ copiedTrades: 200, copiedFeesPct: expect.closeTo((40 / 1800) * 100, 3), ownTrades: 50, ownFeesPct: expect.closeTo((10 / 13200) * 100, 3), partial: false });
    expect(j.totalOpenFeesPct).toBeCloseTo((6.4 / 15456.5) * 100, 3);
  });

  it('a write key is refused here too', async () => {
    expect((await post('/fees', body({ uk: 'write-key-00000000' }))).json).toEqual({ ok: false, error: 'Key can trade: use a Read-only key' });
  });
});

describe('POST /test and GET /health', () => {
  it('Test connection: display name and positions, never the keys', async () => {
    const r = await post('/test', body());
    expect(r.json).toEqual({ ok: true, name: 'folio_sample', env: 'real', positions: 13, copyPositions: 2, access: 'read' });
    expect((await post('/test', body({ uk: 'reject-key-0000000' }))).json).toEqual({ ok: false, error: 'Key rejected: check it in Folio settings (eToro 401 Unauthorized, account check)' });
  });

  it('health says only that it is up and configured', async () => {
    const r = await fetch(`${base}/health`);
    expect(await r.json()).toEqual({ ok: true, configured: true, stores: 'nothing' });
  });

  it('unconfigured: refuses everything', async () => {
    const f = createFolio({ fetch: fake.fetch });
    expect(f.health().configured).toBe(false);
  });
});

describe('privacy', () => {
  it('the keys never appear in responses, headers, logs or faults', () => {
    const everything = [...seen, ...logs, JSON.stringify(faults)].join('\n');
    expect(everything.length).toBeGreaterThan(1000);
    for (const k of [PK, UK, APP_KEY]) expect(everything).not.toContain(k);
  });

  it('nothing logged per request', () => {
    expect(logs).toEqual([]);
    expect(faults).toEqual([]);
  });

  it('errors carry a kind and a status only', () => {
    const e = new EtoroError('auth', 401);
    expect(e.message).toBe('eToro 401');
    expect(redact(`x ${PK} y ${UK}`, { publicKey: PK, userKey: UK })).toBe('x [redacted] y [redacted]');
  });

  it('no storage, timers, logging or caches in the shipped server code', () => {
    const dir = new URL('../server/', import.meta.url);
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts') && !['main.ts', 'fake-etoro.ts', 'er-module-kit.ts'].includes(x))) {
      const src = readFileSync(new URL(f, dir), 'utf8');
      expect(src, f).not.toMatch(/\bconsole\.|writeFile|appendFile|createWriteStream|setInterval|setTimeout|localStorage|\bpg\b|sqlite/);
      expect(src, f).not.toMatch(/log\.(info|debug|trace)\(/);
    }
  });
});
