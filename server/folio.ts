// One widget refresh or one connection test: eToro calls → numbers. Nothing here outlives the call.
import { feeTotal, field, instrumentIds, num, parseAccount, parseClosedTrades, parseMe, parseQuotes, countPositions, type Account, type ClosedTrade, type Env, type Me, type Position, type Quote } from '../core/etoro.ts';
import { buildSnapshot, totalInvested, type Snapshot } from '../core/portfolio.ts';
import type { ErrorKind } from '../core/errors.ts';
import { aggPath, EtoroClient, EtoroError, historyPath, PATHS, pnlPath } from './etoro-client.ts';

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
  let raw: unknown;
  try {
    raw = await client.get(PATHS.me);
  } catch (e) {
    // Any valid key may read /me: a 403 here means eToro refuses this caller (e.g. the key's IP allowlist).
    if (e instanceof EtoroError && e.status === 403) throw new EtoroError('meForbidden', 403, e.path, e.code);
    throw e;
  }
  const me = parseMe(raw);
  if (me.access === 'write') throw new KeyRefused('write');
  if (me.access !== 'read') throw new KeyRefused('unverified');
  return me;
}

/**
 * The portfolio for `env`. On a 403, say why when we can: identity verification (eToro's code), or
 * a key made for the other environment (its pnl reads fine: one more GET, only on this error).
 */
export async function readPortfolio(client: EtoroClient, env: Env): Promise<Account> {
  try {
    return await client.get(pnlPath(env), {}, parseAccount);
  } catch (e) {
    if (!(e instanceof EtoroError) || e.status !== 403) throw e;
    if (e.code && /kyc|verif/i.test(e.code)) throw new EtoroError('kyc', 403, e.path, e.code);
    const other: Env = env === 'real' ? 'demo' : 'real';
    try {
      await client.get(pnlPath(other), {}, () => null);
    } catch {
      throw e;
    }
    throw new EtoroError(other === 'demo' ? 'isDemo' : 'isReal', 403, e.path, e.code);
  }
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
  const account = await readPortfolio(client, env);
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
  /** Always 'read': any other key is refused. */
  access: 'read';
}

/** Test connection: /me (display name + the read-only check), then one portfolio (pnl) call. */
export async function testConnection(client: EtoroClient, env: Env): Promise<TestResult> {
  const me = await requireReadOnly(client);
  const a = await readPortfolio(client, env);
  const { manual, copy } = countPositions(a);
  return { ok: true, name: me.name, env, positions: manual + copy, copyPositions: copy, access: 'read' };
}

// ---------------------------------------------------------------------------------------------
// Fees check (phone page only): what eToro reports about fees, as percentages and counts. Read
// fresh on each tap, never stored. Not used by the widget poll.

const DAY = 86_400_000;
export const HISTORY_PAGE = 200;
export const HISTORY_MAX_PAGES = 15;

export interface CopyFees {
  name: string;
  /** Open positions' fees (overnight + ticket + taxes) in % of what you put into the copy. */
  openFeesPct: number | null;
  overnightPct: number | null;
  ticketPct: number | null;
  taxesPct: number | null;
  /** eToro's aggregate "transaction fees" for the copy's open positions, in % of what you put in. */
  transactionPct: number | null;
  openPositions: number;
}

export interface FeeCheck {
  ok: true;
  env: Env;
  period: { from: string; to: string; rule: string };
  copies: CopyFees[];
  own: { openFeesPct: number | null; openPositions: number };
  closed: {
    /** Copied trades closed in the period: one total (eToro's trade history has no copy id). */
    copiedTrades: number;
    copiedFeesPct: number | null;
    ownTrades: number;
    ownFeesPct: number | null;
    /** True when the history ran past the page cap or hit eToro's rate limit. */
    partial: boolean;
  };
  totalOpenFeesPct: number | null;
}

const pct = (x: number, base: number): number | null => (base > 0 ? Math.round((x / base) * 1e6) / 1e4 : null);
const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

function sums(positions: Position[]) {
  const s = { overnight: 0, ticket: 0, taxes: 0, amount: 0 };
  for (const p of positions) {
    s.overnight += p.fees.overnight;
    s.ticket += p.fees.ticket;
    s.taxes += p.fees.taxes;
    s.amount += p.amount;
  }
  return s;
}

/** aggregate-portfolio → mirrorId → transaction fees (account currency) of its open positions. */
function aggTransactionFees(json: unknown): Map<number, number> {
  const out = new Map<number, number>();
  const mirrors = field(json, 'mirrors');
  for (const m of Array.isArray(mirrors) ? mirrors : []) {
    const id = num(field(m, 'mirrorId', 'mirrorID'));
    if (id === null) continue;
    let tx = 0;
    const ias = field(m, 'instrumentAggregates');
    for (const ia of Array.isArray(ias) ? ias : []) tx += num(field(ia, 'totalFeesAcctCcy')) ?? 0;
    out.set(id, tx);
  }
  return out;
}

export async function feeCheck(client: EtoroClient, env: Env, now: () => number): Promise<FeeCheck> {
  await requireReadOnly(client);
  const a: Account = await readPortfolio(client, env);
  let tx: Map<number, number> | null = null;
  try {
    tx = await client.get(aggPath(env), { pnlLevel: 'None' }, aggTransactionFees);
  } catch (e) {
    if (e instanceof EtoroError && (e.kind === 'auth' || e.kind === 'meForbidden')) throw e;
  }

  // Closed trades: since the earliest current copy started, at most the last 12 months.
  const t = now();
  const yearAgo = t - 365 * DAY;
  const starts = a.mirrors.map((m) => m.startedAt).filter((x): x is number => x !== null);
  const earliest = starts.length ? Math.min(...starts) : null;
  const since = earliest !== null && earliest > yearAgo ? earliest : yearAgo;
  const rule = earliest !== null && earliest > yearAgo ? 'since your earliest copy started' : 'last 12 months';
  const trades: ClosedTrade[] = [];
  let partial = false;
  for (let page = 1; page <= HISTORY_MAX_PAGES; page++) {
    let batch: ClosedTrade[];
    try {
      batch = await client.get(historyPath(env), { minDate: day(since), page: String(page), pageSize: String(HISTORY_PAGE) }, parseClosedTrades);
    } catch (e) {
      if (e instanceof EtoroError && (e.kind === 'rate' || e.kind === 'down' || e.kind === 'network')) {
        partial = true;
        break;
      }
      throw e;
    }
    trades.push(...batch);
    if (batch.length < HISTORY_PAGE) break;
    if (page === HISTORY_MAX_PAGES) partial = true;
  }

  const copies: CopyFees[] = a.mirrors.map((m) => {
    const s = sums(m.positions);
    const base = m.funded > 0 ? m.funded : s.amount;
    const txFees = tx?.get(m.id);
    return {
      name: `@${m.username || m.id}`,
      openFeesPct: pct(feeTotal(s), base),
      overnightPct: pct(s.overnight, base),
      ticketPct: pct(s.ticket, base),
      taxesPct: pct(s.taxes, base),
      transactionPct: txFees === undefined ? null : pct(txFees, base),
      openPositions: m.positions.length,
    };
  });
  const own = sums(a.positions);
  const funded = a.mirrors.reduce((n, m) => n + (m.funded > 0 ? m.funded : 0), 0);
  const copied = trades.filter((x) => x.copied);
  const mine = trades.filter((x) => !x.copied);
  const allOpen = feeTotal(own) + a.mirrors.reduce((n, m) => n + feeTotal(sums(m.positions)), 0);
  const invested = totalInvested(a); // the widget's base for its Fees %
  return {
    ok: true,
    env,
    period: { from: day(since), to: day(t), rule },
    copies,
    own: { openFeesPct: pct(feeTotal(own), own.amount), openPositions: a.positions.length },
    closed: {
      copiedTrades: copied.length,
      copiedFeesPct: pct(copied.reduce((n, x) => n + x.fees, 0), funded),
      ownTrades: mine.length,
      ownFeesPct: pct(mine.reduce((n, x) => n + x.fees, 0), own.amount),
      partial,
    },
    totalOpenFeesPct: pct(allOpen, invested),
  };
}
