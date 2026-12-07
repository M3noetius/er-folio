// One widget refresh or one connection test: eToro calls → numbers. Nothing here outlives the call.
import { instrumentIds, parseAccount, parseMe, parseQuotes, countPositions, type Env, type Me, type Quote } from '../core/etoro.ts';
import { currencyNote } from '../core/format.ts';
import { buildSnapshot, type Snapshot } from '../core/portfolio.ts';
import type { ErrorKind } from '../core/errors.ts';
import { EtoroClient, EtoroError, PATHS, pnlPath } from './etoro-client.ts';

/** The key failed Folio's own rules (not an eToro error): it can write, or /me can't show it can't. */
export class KeyRefused extends Error {
  readonly kind: ErrorKind;
  constructor(kind: 'write' | 'unverified') {
    super(`key refused: ${kind}`);
    this.name = 'KeyRefused';
    this.kind = kind;
  }
}

/**
 * Read-only keys only. Reads /me and refuses the key unless its scopes are listed and none is a
 * write scope. Nothing is ever written to find out: this is a GET of /me.
 */
export async function requireReadOnly(client: EtoroClient): Promise<Me> {
  const me = parseMe(await client.get(PATHS.me));
  if (me.access === 'write') throw new KeyRefused('write');
  if (me.access !== 'read') throw new KeyRefused('unverified');
  return me;
}

/** Only the fields Folio reads from market-data search (symbol and daily % change). */
export const SEARCH_FIELDS = 'instrumentId,internalSymbolFull,dailyPriceChange';
const CHUNK = 50;

/** Symbols and daily changes for the held instruments (public market data, fetched per request). */
export async function quotesFor(client: EtoroClient, ids: number[]): Promise<Map<number, Quote>> {
  const chunks: number[][] = [];
  for (let i = 0; i < ids.length; i += CHUNK) chunks.push(ids.slice(i, i + CHUNK));
  const parts = await Promise.all(
    chunks.map((c) => client.get(PATHS.search, { instrumentId: c.join(','), fields: SEARCH_FIELDS, pageSize: String(c.length) }).then(parseQuotes)),
  );
  return new Map(parts.flatMap((m) => [...m]));
}

/**
 * /me (read-only check) → pnl → search (names and today's change) → Snapshot. A key that can write is
 * refused before the portfolio is read. Search failures degrade; auth failures throw.
 */
export async function loadSnapshot(client: EtoroClient, env: Env, now: () => number): Promise<Snapshot> {
  await requireReadOnly(client);
  const account = parseAccount(await client.get(pnlPath(env)));
  let quotes = new Map<number, Quote>();
  const ids = instrumentIds(account);
  if (ids.length) {
    try {
      quotes = await quotesFor(client, ids);
    } catch (e) {
      if (e instanceof EtoroError && (e.kind === 'auth' || e.kind === 'forbidden')) throw e;
      // Without market data the widget still shows equity and P/L; names fall back to #id, today to "–".
    }
  }
  return buildSnapshot(account, env, quotes, now());
}

export interface TestResult {
  ok: true;
  name: string;
  env: Env;
  positions: number;
  copyPositions: number;
  currency: string;
  /** Always 'read': any other key is refused. */
  access: 'read';
}

/** Test connection: /me (display name + the read-only check), then one portfolio (pnl) call. */
export async function testConnection(client: EtoroClient, env: Env): Promise<TestResult> {
  const me = await requireReadOnly(client);
  const a = parseAccount(await client.get(pnlPath(env)));
  const { manual, copy } = countPositions(a);
  return { ok: true, name: me.name, env, positions: manual + copy, copyPositions: copy, currency: currencyNote(a.currencyId), access: 'read' };
}
