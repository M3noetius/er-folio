// The only way Folio talks to eToro: GET requests to a fixed list of read endpoints.
//
// Read-only by construction:
// - `get()` is the only request method this class has, and every request passes `assertAllowed`
//   (method GET, origin public-api.etoro.com, a path on ALLOWED, only that path's query names),
//   checked again inside the fetch wrapper right before the network call.
// - There is no code path to a trading, transfer or other write endpoint, and Folio never probes
//   whether a key could write. test/client.test.ts fails on any other path or method.
//
// The keys live in this object for one request: never in a URL, a log line, an error or on disk.
import { randomUUID } from 'node:crypto';
import { kindForStatus, type ErrorKind } from '../core/errors.ts';
import type { Env } from '../core/etoro.ts';

export const ETORO_ORIGIN = 'https://public-api.etoro.com';

export const PATHS = {
  me: '/api/v1/me',
  pnlReal: '/api/v1/trading/info/real/pnl',
  pnlDemo: '/api/v1/trading/info/demo/pnl',
  search: '/api/v1/market-data/search',
  aggReal: '/api/v1/trading/info/real/aggregate-portfolio',
  aggDemo: '/api/v1/trading/info/demo/aggregate-portfolio',
  historyReal: '/api/v1/trading/info/trade/history',
  historyDemo: '/api/v1/trading/info/trade/demo/history',
} as const;

/** path → the query parameter names it may carry. Nothing else is ever requested. */
export const ALLOWED: ReadonlyMap<string, readonly string[]> = new Map([
  [PATHS.me, []],
  [PATHS.pnlReal, []],
  [PATHS.pnlDemo, []],
  [PATHS.search, ['instrumentId', 'fields', 'pageSize', 'pageNumber']],
  // Fees check only (phone page): per-copy fee totals, and closed trades' fees.
  [PATHS.aggReal, ['pnlLevel']],
  [PATHS.aggDemo, ['pnlLevel']],
  [PATHS.historyReal, ['minDate', 'page', 'pageSize']],
  [PATHS.historyDemo, ['minDate', 'page', 'pageSize']],
]);

export const pnlPath = (env: Env): string => (env === 'demo' ? PATHS.pnlDemo : PATHS.pnlReal);
export const aggPath = (env: Env): string => (env === 'demo' ? PATHS.aggDemo : PATHS.aggReal);
export const historyPath = (env: Env): string => (env === 'demo' ? PATHS.historyDemo : PATHS.historyReal);

export class ReadOnlyViolation extends Error {
  constructor(what: string) {
    super(`blocked: ${what}`);
    this.name = 'ReadOnlyViolation';
  }
}

/** Throws unless this is a GET to an allowlisted read endpoint with allowlisted query names. */
export function assertAllowed(method: string, url: string): void {
  if (method !== 'GET') throw new ReadOnlyViolation(`method ${method}`);
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new ReadOnlyViolation('malformed URL');
  }
  if (u.origin !== ETORO_ORIGIN) throw new ReadOnlyViolation(`origin ${u.origin}`);
  const names = ALLOWED.get(u.pathname);
  if (!names) throw new ReadOnlyViolation(`path ${u.pathname}`);
  if (u.username || u.password || u.hash) throw new ReadOnlyViolation('URL extras');
  for (const k of u.searchParams.keys()) if (!names.includes(k)) throw new ReadOnlyViolation(`query ${k} on ${u.pathname}`);
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; signal: AbortSignal; redirect: 'error' }) => Promise<Response>;

/** The fetch boundary: re-checks every request, so nothing unlisted can reach the network. */
export function guardedFetch(inner: FetchLike): FetchLike {
  return (url, init) => {
    assertAllowed(init.method, url);
    if ((init as { body?: unknown }).body !== undefined) throw new ReadOnlyViolation('request body');
    return inner(url, init);
  };
}

/**
 * A failed eToro call. Carries a kind, the HTTP status, which endpoint answered and eToro's own error
 * code (a short identifier such as "Forbidden", sanitized): never keys, URLs with data, or bodies.
 */
export class EtoroError extends Error {
  readonly kind: ErrorKind;
  readonly status: number;
  readonly path: string;
  readonly code: string | null;
  constructor(kind: ErrorKind, status: number, path = '', code: string | null = null) {
    super(`eToro ${status || kind}`);
    this.name = 'EtoroError';
    this.kind = kind;
    this.status = status;
    this.path = path;
    this.code = code;
  }
}

const CODE_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,40}$/;

/** At most `max` bytes of a response body (error bodies only), then the rest is discarded unread. */
async function readCapped(res: Response, max: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let n = 0;
  while (n < max) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    n += value.length;
  }
  await reader.cancel().catch(() => {});
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, max));
}

/** eToro's error identifier from an error body ({errorCode} or {error: {code}}), if it looks like one. */
export function errorCode(body: string): string | null {
  try {
    const j = JSON.parse(body) as Record<string, unknown>;
    const nested = j.error && typeof j.error === 'object' ? (j.error as Record<string, unknown>).code : undefined;
    for (const c of [j.errorCode, j.code, nested, typeof j.error === 'string' ? j.error : undefined]) {
      if (typeof c === 'string' && CODE_RE.test(c)) return c;
    }
  } catch {
    // not JSON
  }
  return null;
}

export interface Keys {
  publicKey: string;
  userKey: string;
}

// Copy portfolios can hold thousands of positions: the pnl reply can run to several MB.
const MAX_BYTES = 16 * 1024 * 1024;
/** Replies above this (or of unknown length) are read and parsed one at a time, host-wide. */
export const BIG_BYTES = 1024 * 1024;

let bigBusy = false;
const bigWaiting: (() => void)[] = [];

/**
 * Runs `fn` while holding the one slot for large replies. er-server is one 512 MB process shared by
 * every app: a 16 MB reply parses into a far larger object tree, so only one may be in memory at a
 * time. Process-wide, holds no user data.
 */
export async function withBigSlot<T>(fn: () => Promise<T>): Promise<T> {
  while (bigBusy) await new Promise<void>((r) => bigWaiting.push(r));
  bigBusy = true;
  try {
    return await fn();
  } finally {
    bigBusy = false;
    bigWaiting.shift()?.();
  }
}

export class EtoroClient {
  readonly #keys: Keys;
  readonly #fetch: FetchLike;
  readonly #timeoutMs: number;

  constructor(keys: Keys, opts: { fetch?: FetchLike; timeoutMs?: number } = {}) {
    this.#keys = keys;
    this.#fetch = guardedFetch(opts.fetch ?? (globalThis.fetch as unknown as FetchLike));
    this.#timeoutMs = opts.timeoutMs ?? 10_000;
  }

  /**
   * GET an allowlisted path → parsed JSON, or `reduce(json)` when given: a large reply is reduced
   * inside the one big-reply slot, so its raw object tree never outlives it. Throws EtoroError (or
   * ReadOnlyViolation).
   */
  async get<T = unknown>(path: string, query: Record<string, string> = {}, reduce?: (json: unknown) => T): Promise<T> {
    const u = new URL(path, ETORO_ORIGIN);
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
    const url = u.toString();
    assertAllowed('GET', url);
    let res: Response;
    try {
      res = await this.#fetch(url, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(this.#timeoutMs),
        headers: {
          accept: 'application/json',
          'user-agent': 'folio-widget/0.1',
          'x-request-id': randomUUID(),
          'x-api-key': this.#keys.publicKey,
          'x-user-key': this.#keys.userKey,
        },
      });
    } catch (e) {
      if (e instanceof ReadOnlyViolation) throw e;
      throw new EtoroError('network', 0, path); // the cause is dropped: it could echo request details
    }
    if (!res.ok) {
      let code: string | null = null;
      try {
        code = errorCode(await readCapped(res, 2048));
      } catch {
        // unreadable body: no code
      }
      throw new EtoroError(kindForStatus(res.status), res.status, path, code);
    }
    const declared = res.headers.get('content-length');
    const len = declared === null ? NaN : Number(declared);
    if (len > MAX_BYTES) {
      await res.body?.cancel().catch(() => {});
      throw new EtoroError('bad', res.status);
    }
    const read = async (): Promise<T> => {
      const text = await res.text();
      if (text.length > MAX_BYTES) throw new EtoroError('bad', res.status);
      let json: unknown;
      try {
        json = JSON.parse(text) as unknown;
      } catch {
        throw new EtoroError('bad', res.status);
      }
      return reduce ? reduce(json) : (json as T);
    };
    return Number.isFinite(len) && len <= BIG_BYTES ? read() : withBigSlot(read);
  }
}

/**
 * Replace any occurrence of the keys in a string. Belt and braces: nothing Folio writes is built
 * from the keys, but every error message that leaves a handler passes through this.
 */
export function redact(s: string, keys: Partial<Keys>): string {
  let out = s;
  for (const k of [keys.publicKey, keys.userKey]) if (k && k.length >= 4) out = out.split(k).join('[redacted]');
  return out;
}
