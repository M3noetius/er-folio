// Folio's HTTP handler: a zero-state pass-through to eToro.
//
//   POST /widget   the Even app's widget refresh (and the phone page's previews): keys in the JSON
//                  body → eToro → display-ready strings
//   POST /test     Test connection on the phone page: /me (read-only check) and one portfolio call
//   POST /fees     Fees check on the phone page: fees on open and closed trades, as percentages
//   GET  /health   up and configured, nothing else
//
// Privacy rules this file keeps (test/privacy.test.ts checks them):
// - The keys and the numbers exist only inside one request. No cache, no counters, no database,
//   no per-user timers or maps: nothing about a user survives the response.
// - Nothing is logged per request. Bodies, keys, eToro responses and error messages from parsing a
//   body (V8 quotes the input in them) are never logged or echoed.
// - Only public-api.etoro.com is ever called, GET only (etoro-client.ts).
// - Read-only keys only: /me must list the key's scopes and none may be a write scope, or the key
//   is refused before the portfolio is read (folio.ts requireReadOnly).
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ERROR_LINES, TRANSIENT, type ErrorKind } from '../core/errors.ts';
import { BadResponse, ENVS, type Env } from '../core/etoro.ts';
import { POLL_S } from '../core/manifest.ts';
import { errorPayload, widgetPayload } from '../core/widget.ts';
import { EtoroClient, EtoroError, PATHS, type FetchLike, type Keys } from './etoro-client.ts';
import { feeCheck, KeyRefused, loadSnapshot, testConnection } from './folio.ts';

export const MAX_BODY = 16 * 1024;
const KEY_RE = /^[A-Za-z0-9._~+/=-]{8,4096}$/;

export interface FolioOptions {
  /** SHA-256 (hex) of the app key baked into the build; requests without it are refused. */
  appKeySha256?: string;
  fetch?: FetchLike;
  now?: () => number;
  /** Unexpected failures only, as {route, error name}. Never a message, body or key. */
  onFault?: (fault: { route: string; error: string }) => void;
}

interface Body {
  keys: Keys;
  env: Env;
  tz: string | undefined;
  phone: boolean;
}

type Parsed = { ok: true; body: Body } | { ok: false; kind: ErrorKind; env: Env };

const STEP: Record<string, string> = {
  [PATHS.me]: 'account check',
  [PATHS.pnlReal]: 'Real portfolio',
  [PATHS.pnlDemo]: 'Demo portfolio',
  [PATHS.search]: 'market data',
  [PATHS.aggReal]: 'fee totals',
  [PATHS.aggDemo]: 'fee totals',
  [PATHS.historyReal]: 'trade history',
  [PATHS.historyDemo]: 'trade history',
};

/** For Test connection: which eToro call failed and eToro's own code, e.g. " (eToro 403 Forbidden, Real portfolio)". */
function detail(e: unknown): string {
  if (!(e instanceof EtoroError) || !e.status) return '';
  return ` (eToro ${e.status}${e.code ? ` ${e.code}` : ''}${STEP[e.path] ? `, ${STEP[e.path]}` : ''})`;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '600',
};

function send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  res
    .writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...CORS,
      ...extra,
    })
    .end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string | null> {
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > MAX_BODY) return null;
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    n += c.length;
    if (n > MAX_BODY) return null;
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createFolio(opts: FolioOptions) {
  const now = opts.now ?? Date.now;
  const want = /^[0-9a-f]{64}$/i.test(opts.appKeySha256 ?? '') ? Buffer.from(opts.appKeySha256!, 'hex') : null;
  const configured = want !== null;

  const appKeyOk = (ak: unknown): boolean => {
    if (!want || typeof ak !== 'string' || !ak) return false;
    return timingSafeEqual(createHash('sha256').update(ak).digest(), want);
  };

  function parse(raw: string | null): Parsed {
    let j: Record<string, unknown>;
    try {
      const v: unknown = raw ? JSON.parse(raw) : null;
      if (typeof v !== 'object' || v === null || Array.isArray(v)) return { ok: false, kind: 'setup', env: 'real' };
      j = v as Record<string, unknown>;
    } catch {
      return { ok: false, kind: 'setup', env: 'real' }; // the parse error is dropped: it quotes the body
    }
    const env: Env = ENVS.includes(j.env as Env) ? (j.env as Env) : 'real';
    // The widget sends the app key two ways (a fixed config value, and SDK local storage written by
    // the phone page), in case the Even app passes only one of them.
    if (!appKeyOk(j.ak) && !appKeyOk(j.ak2)) return { ok: false, kind: 'app', env };
    const pk = str(j.pk)?.trim() ?? '';
    const uk = str(j.uk)?.trim() ?? '';
    if (!KEY_RE.test(pk) || !KEY_RE.test(uk)) return { ok: false, kind: 'setup', env };
    const tz = str(j.tz);
    return {
      ok: true,
      body: {
        keys: { publicKey: pk, userKey: uk },
        env,
        tz: tz && tz.length <= 64 ? tz : undefined,
        phone: j.src === 'phone',
      },
    };
  }

  const kindOf = (e: unknown): ErrorKind =>
    e instanceof EtoroError || e instanceof KeyRefused ? e.kind : e instanceof BadResponse ? 'bad' : 'server';

  async function widget(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const p = parse(await readBody(req));
    if (!configured) return failWidget(res, 'server', 'real', false, undefined);
    if (!p.ok) return failWidget(res, p.kind, p.env, true, undefined);
    const b = p.body;
    try {
      const snap = await loadSnapshot(new EtoroClient(b.keys, { fetch: opts.fetch }), b.env, now);
      // Expanded pages turn once a minute, with the Even app's polls (clock-based: no per-user state).
      send(res, 200, widgetPayload(snap, { tz: b.tz, page: Math.floor(now() / (POLL_S * 1000)) }));
    } catch (e) {
      const kind = kindOf(e);
      if (kind === 'server') opts.onFault?.({ route: 'widget', error: e instanceof Error ? e.name : 'unknown' });
      failWidget(res, kind, b.env, b.phone, b.tz);
    }
  }

  /**
   * Transient failures on a widget poll answer 503: the Even app keeps the last good numbers with
   * their time. Everything else (and every phone preview) gets the error line to show.
   */
  function failWidget(res: ServerResponse, kind: ErrorKind, env: Env, phone: boolean, tz: string | undefined): void {
    if (TRANSIENT.has(kind) && !phone) return send(res, 503, { error: ERROR_LINES[kind] }, { 'retry-after': String(POLL_S) });
    send(res, 200, errorPayload(env, kind, now(), tz));
  }

  async function test(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const p = parse(await readBody(req));
    if (!configured) return send(res, 200, { ok: false, error: ERROR_LINES.server });
    if (!p.ok) return send(res, 200, { ok: false, error: ERROR_LINES[p.kind] });
    try {
      send(res, 200, await testConnection(new EtoroClient(p.body.keys, { fetch: opts.fetch }), p.body.env));
    } catch (e) {
      const kind = kindOf(e);
      if (kind === 'server') opts.onFault?.({ route: 'test', error: e instanceof Error ? e.name : 'unknown' });
      send(res, 200, { ok: false, error: `${ERROR_LINES[kind]}${detail(e)}` });
    }
  }

  /** Fees check on the phone page: percentages and counts only, read fresh, nothing kept. */
  async function fees(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const p = parse(await readBody(req));
    if (!configured) return send(res, 200, { ok: false, error: ERROR_LINES.server });
    if (!p.ok) return send(res, 200, { ok: false, error: ERROR_LINES[p.kind] });
    try {
      send(res, 200, await feeCheck(new EtoroClient(p.body.keys, { fetch: opts.fetch }), p.body.env, now));
    } catch (e) {
      const kind = kindOf(e);
      if (kind === 'server') opts.onFault?.({ route: 'fees', error: e instanceof Error ? e.name : 'unknown' });
      send(res, 200, { ok: false, error: `${ERROR_LINES[kind]}${detail(e)}` });
    }
  }

  const health = () => ({ ok: true, configured, stores: 'nothing' });

  async function http(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '/').split('?')[0] || '/';
    try {
      if (req.method === 'OPTIONS') return void res.writeHead(204, CORS).end();
      if (path === '/health' && req.method === 'GET') return send(res, 200, health());
      if (path === '/widget' && req.method === 'POST') return await widget(req, res);
      if (path === '/test' && req.method === 'POST') return await test(req, res);
      if (path === '/fees' && req.method === 'POST') return await fees(req, res);
      send(res, 404, { error: 'not found' });
    } catch (e) {
      opts.onFault?.({ route: ['/widget', '/test', '/fees'].includes(path) ? path.slice(1) : 'other', error: e instanceof Error ? e.name : 'unknown' });
      if (!res.headersSent) send(res, 500, { error: 'internal' });
      else res.destroy();
    }
  }

  return { http, health };
}
