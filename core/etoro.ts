// eToro Public API responses → plain account data. Pure, no I/O.
//
// The OpenAPI schema and its own examples disagree on casing (schema: positionID, instrumentID,
// mirrorID, nested unrealizedPnL.pnL; examples: positionId, instrumentId, mirrorId, flat pnL), so
// every field is read case-insensitively and both shapes are accepted.

export type Env = 'real' | 'demo';
export const ENVS: readonly Env[] = ['real', 'demo'];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Case-insensitive field lookup (exact name first). */
export function field(o: unknown, ...names: string[]): unknown {
  if (!isObj(o)) return undefined;
  for (const n of names) if (n in o) return o[n];
  const lower = names.map((n) => n.toLowerCase());
  for (const k of Object.keys(o)) if (lower.includes(k.toLowerCase())) return o[k];
  return undefined;
}

export function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const n0 = (v: unknown): number => num(v) ?? 0;

export interface Position {
  id: number;
  instrumentId: number;
  isBuy: boolean;
  /** Invested amount (account currency). */
  amount: number;
  /** Units of the instrument (exposure, leverage included). */
  units: number;
  openRate: number;
  /** Open time, ms since epoch, or null when missing. */
  openAt: number | null;
  /** Unrealized P/L in account currency, as eToro computes it. */
  pnl: number;
  /** Current close rate (the price the position would close at), or null. */
  closeRate: number | null;
  /** Asset currency → account currency at the close rate (1 for USD assets). */
  conv: number;
  mirrorId: number;
  /** Fees eToro reports on the position (account currency): see PositionFees. */
  fees: PositionFees;
}

/**
 * Fee fields on an open position (pnl endpoint). eToro: totalFees = "overnight fees and dividends
 * charged/paid … negative amount represents refund"; totalExternalFees = "fees … e.g. TicketFee", not
 * overnight; totalExternalTaxes = "taxes … e.g. SDRT". Spreads are in the prices, never reported.
 */
export interface PositionFees {
  overnight: number;
  ticket: number;
  taxes: number;
}
export const feeTotal = (f: PositionFees): number => f.overnight + f.ticket + f.taxes;

export interface Mirror {
  id: number;
  username: string;
  availableAmount: number;
  closedNetProfit: number;
  /** What you put into the copy: initialInvestment + depositSummary − withdrawalSummary. */
  funded: number;
  /** When you started copying (ms), or null. */
  startedAt: number | null;
  positions: Position[];
}

export interface PendingOpen {
  amount: number;
  mirrorId: number;
  externalCosts: number;
}

export interface Account {
  credit: number;
  positions: Position[];
  mirrors: Mirror[];
  /** Amounts of pending market-if-touched orders (`orders`). */
  orders: number[];
  /** Pending market orders (`ordersForOpen`). */
  ordersForOpen: PendingOpen[];
  currencyId: number | null;
}

export class BadResponse extends Error {
  constructor(what: string) {
    super(`unexpected eToro response: ${what}`);
    this.name = 'BadResponse';
  }
}

function parseTime(v: unknown): number | null {
  if (typeof v !== 'string' || !v) return null;
  const t = Date.parse(v.includes('T') ? v : v.replace(' ', 'T'));
  return Number.isFinite(t) ? t : null;
}

export function parsePosition(p: unknown): Position | null {
  if (!isObj(p)) return null;
  const instrumentId = num(field(p, 'instrumentID', 'instrumentId'));
  if (instrumentId === null) return null;
  const u = field(p, 'unrealizedPnL');
  const src = isObj(u) ? u : p; // nested (schema) or flat (examples)
  return {
    id: n0(field(p, 'positionID', 'positionId')),
    instrumentId,
    isBuy: field(p, 'isBuy') !== false,
    amount: n0(field(p, 'amount')),
    units: n0(field(p, 'units')),
    openRate: n0(field(p, 'openRate')),
    openAt: parseTime(field(p, 'openDateTime')),
    pnl: n0(field(src, 'pnL', 'pnl')),
    closeRate: num(field(src, 'closeRate')),
    conv: num(field(src, 'closeConversionRate')) ?? 1,
    mirrorId: n0(field(p, 'mirrorID', 'mirrorId')),
    fees: { overnight: n0(field(p, 'totalFees')), ticket: n0(field(p, 'totalExternalFees')), taxes: n0(field(p, 'totalExternalTaxes')) },
  };
}

const positions = (v: unknown): Position[] => arr(v).map(parsePosition).filter((p): p is Position => p !== null);

/** GET /api/v1/trading/info/{real|demo}/pnl → Account. */
export function parseAccount(json: unknown): Account {
  const root = field(json, 'clientPortfolio') ?? json;
  if (!isObj(root)) throw new BadResponse('no clientPortfolio');
  const credit = num(field(root, 'credit', 'credits'));
  if (credit === null) throw new BadResponse('no credit');
  return {
    credit,
    positions: positions(field(root, 'positions')),
    mirrors: arr(field(root, 'mirrors')).filter(isObj).map((m) => ({
      id: n0(field(m, 'mirrorID', 'mirrorId')),
      username: String(field(m, 'parentUsername') ?? ''),
      availableAmount: n0(field(m, 'availableAmount')),
      closedNetProfit: n0(field(m, 'closedPositionsNetProfit')),
      funded: n0(field(m, 'initialInvestment')) + n0(field(m, 'depositSummary')) - n0(field(m, 'withdrawalSummary')),
      startedAt: parseTime(field(m, 'startedCopyDate')),
      positions: positions(field(m, 'positions')),
    })),
    orders: arr(field(root, 'orders')).map((o) => n0(field(o, 'amount'))),
    ordersForOpen: arr(field(root, 'ordersForOpen')).map((o) => ({
      amount: n0(field(o, 'amount')),
      mirrorId: n0(field(o, 'mirrorID', 'mirrorId')),
      externalCosts: n0(field(o, 'totalExternalCosts')),
    })),
    currencyId: num(field(root, 'accountCurrencyId', 'accountCurrencyID')),
  };
}

export type Access = 'read' | 'write' | 'unknown';

export interface Me {
  name: string;
  /** The scopes /me lists for these credentials, or null when it lists none. */
  scopes: string[] | null;
  /**
   * read: scopes listed, none of them a write scope. write: at least one write scope. unknown: no
   * scopes listed. Folio uses only 'read' keys; it never tests a key by writing.
   */
  access: Access;
}

/** A write scope: "...:write" (trade, watchlists, transfers, …), a bare "Write", or money:transfer. */
const WRITE_SCOPE = /(^|[:.\s])write($|[:\s])|money:transfer$/i;

/** GET /api/v1/me → display name (username, else first name) and read/write access from its scopes. */
export function parseMe(json: unknown): Me {
  const username = field(json, 'username');
  const first = field(json, 'firstName');
  const name = typeof username === 'string' && username ? username : typeof first === 'string' && first ? first : 'your account';
  const raw = field(json, 'scopes', 'scope', 'permissions');
  const list = (Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,]+/) : []).filter((x): x is string => typeof x === 'string' && x.trim() !== '');
  const scopes = list.length ? list.map((x) => x.trim()) : null;
  const access: Access = !scopes ? 'unknown' : scopes.some((x) => WRITE_SCOPE.test(x)) ? 'write' : 'read';
  return { name, scopes, access };
}

export interface Quote {
  symbol: string;
  /** Daily price change in %, as eToro reports it (`dailyPriceChange`), or null. */
  dailyPct: number | null;
}

/** GET /api/v1/market-data/search?instrumentId=… → instrumentId → symbol + daily %. */
export function parseQuotes(json: unknown): Map<number, Quote> {
  const out = new Map<number, Quote>();
  for (const it of arr(field(json, 'items'))) {
    const id = num(field(it, 'instrumentId', 'internalInstrumentId', 'instrumentID'));
    if (id === null) continue;
    const sym = field(it, 'internalSymbolFull', 'symbolFull', 'symbol');
    out.set(id, {
      symbol: typeof sym === 'string' && sym ? sym : `#${id}`,
      dailyPct: num(field(it, 'dailyPriceChange')),
    });
  }
  return out;
}

/** Every instrument id the account holds (manual and copy positions). */
export function instrumentIds(a: Account): number[] {
  const ids = new Set<number>();
  for (const p of a.positions) ids.add(p.instrumentId);
  for (const m of a.mirrors) for (const p of m.positions) ids.add(p.instrumentId);
  return [...ids].sort((x, y) => x - y);
}

export function countPositions(a: Account): { manual: number; copy: number } {
  return { manual: a.positions.length, copy: a.mirrors.reduce((n, m) => n + m.positions.length, 0) };
}

/** A closed trade from trade history: its fees, and whether it was copied (eToro gives no copy id). */
export interface ClosedTrade {
  fees: number;
  copied: boolean;
}

/** GET …/trade/history → closed trades (fees and copied flag only). */
export function parseClosedTrades(json: unknown): ClosedTrade[] {
  const items = Array.isArray(json) ? json : arr(field(json, 'items', 'trades', 'positions'));
  return items.filter(isObj).map((t) => ({
    fees: n0(field(t, 'fees')),
    copied: n0(field(t, 'parentPositionId', 'parentPositionID')) > 0 || n0(field(t, 'socialTradeId', 'socialTradeID')) > 0,
  }));
}
