// Portfolio math. Pure, no I/O. Formulas from eToro's guides (api-portal.etoro.com, "Calculate
// Available Cash", "Calculate Total Invested", "Calculate Profit/Loss", "Calculate Equity");
// test/portfolio.test.ts checks them against the guides' worked examples.
//
// Today's P/L (no eToro endpoint gives it for an account): per position,
//   P1  = the position's current close rate (from the pnl endpoint)
//   d   = the instrument's daily price change in % (market-data search, `dailyPriceChange`)
//   P0  = P1 / (1 + d/100)                 the previous close implied by that change
//   ref = P0, or the open rate when the position was opened in the last 24 h (all of its P/L is today's)
//   day = (P1 − ref) × units × (long ? 1 : −1) × closeConversionRate
// If units don't reproduce eToro's own P/L (a units/leverage convention we didn't expect), `day` is
// scaled by eToro's P/L over the units-based P/L. Today % = today / (equity − today).
// The FX move of non-USD assets during the day is not included.
import { countPositions, feeTotal, type Account, type Env, type Position, type Quote } from './etoro.ts';

export const DAY_MS = 24 * 60 * 60 * 1000;

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

/** credit − (manual pending market orders + pending market-if-touched orders). */
export function availableCash(a: Account): number {
  return a.credit - (sum(a.ordersForOpen.filter((o) => o.mirrorId === 0).map((o) => o.amount)) + sum(a.orders));
}

export function totalInvested(a: Account): number {
  const manualOpen = a.ordersForOpen.filter((o) => o.mirrorId === 0);
  return (
    sum(a.positions.map((p) => p.amount)) +
    sum(a.mirrors.flatMap((m) => m.positions.map((p) => p.amount))) +
    sum(a.mirrors.map((m) => m.availableAmount - m.closedNetProfit)) +
    sum(manualOpen.map((o) => o.amount)) +
    sum(a.orders) +
    sum(manualOpen.map((o) => o.externalCosts))
  );
}

/** "Profit/Loss" in the eToro app: open positions plus copy portfolios' closed-position profit. */
export function unrealizedPnl(a: Account): number {
  return (
    sum(a.positions.map((p) => p.pnl)) +
    sum(a.mirrors.flatMap((m) => m.positions.map((p) => p.pnl))) +
    sum(a.mirrors.map((m) => m.closedNetProfit))
  );
}

export function equity(a: Account): number {
  return availableCash(a) + totalInvested(a) + unrealizedPnl(a);
}

export interface PositionDay {
  /** Today's P/L in account currency. */
  day: number;
  /** Exposure at the reference price (account currency): today % = day / exposure. */
  exposure: number;
}

export function positionDay(p: Position, q: Quote | undefined, now: number): PositionDay | null {
  if (p.closeRate === null || p.closeRate <= 0 || !q || q.dailyPct === null || q.dailyPct <= -100) return null;
  const p1 = p.closeRate;
  const p0 = p1 / (1 + q.dailyPct / 100);
  const fresh = p.openAt !== null && now - p.openAt < DAY_MS && p.openRate > 0;
  const ref = fresh ? p.openRate : p0;
  const dir = p.isBuy ? 1 : -1;
  let day = (p1 - ref) * p.units * dir * p.conv;
  // Cross-check the units convention against eToro's own P/L when the price moved enough to tell.
  if (p.openRate > 0 && Math.abs(p1 - p.openRate) / p.openRate > 0.005) {
    const implied = (p1 - p.openRate) * p.units * dir * p.conv;
    if (Math.abs(implied) > 0.01 && Math.sign(implied) === Math.sign(p.pnl)) {
      const f = p.pnl / implied;
      if (f > 1.5 || f < 1 / 1.5) day *= f;
    }
  }
  return { day, exposure: Math.abs(ref * p.units * p.conv) };
}

export interface Row {
  /** "i:<instrumentId>" or "m:<mirrorId>". */
  key: string;
  /** Ticker, or "@username" for a copy portfolio. */
  label: string;
  copy: boolean;
  /** Number of positions in the row. */
  count: number;
  invested: number;
  pnl: number;
  /** P/L % of the amount invested, or null. */
  pnlPct: number | null;
  /** Today's P/L, or null when no position in the row has a daily price. */
  day: number | null;
  /** Today's change in % of the row's exposure, or null. */
  dayPct: number | null;
  /** Current value (invested + P/L): the size used for ordering. */
  value: number;
  /** Copy portfolios only: the share of the copy's current value held in cash (not in positions). */
  cashPct: number | null;
  /**
   * Fees on the row's open positions (overnight net of dividends, ticket fees, taxes) in % of what you
   * put in: the copy's funding for a copied trader, the invested amount for an instrument.
   */
  feesPct: number | null;
}

export interface Totals {
  credit: number;
  cash: number;
  invested: number;
  /** Open (unrealized) P/L. */
  unrealized: number;
  equity: number;
  /** Open P/L in % of total invested. */
  openPct: number | null;
  today: number | null;
  todayPct: number | null;
  /** Some positions had no daily price: today's figures cover the rest only. */
  todayPartial: boolean;
  positions: number;
  copyPositions: number;
  /** Copied traders (copy portfolios). */
  copies: number;
  /** Free cash inside all copy portfolios (their available amount): "CCash". */
  copyCash: number;
  /** Fees on all open positions in % of total invested. */
  feesPct: number | null;
}

export interface Snapshot {
  env: Env;
  currencyId: number | null;
  totals: Totals;
  /** Largest first. */
  rows: Row[];
  /** When the numbers were read (ms). */
  at: number;
}

const pctOf = (x: number, base: number): number | null => (base > 0 ? (x / base) * 100 : null);

interface Acc {
  fees: number;
  invested: number;
  pnl: number;
  day: number;
  exposure: number;
  known: number;
  count: number;
}
const acc = (): Acc => ({ fees: 0, invested: 0, pnl: 0, day: 0, exposure: 0, known: 0, count: 0 });

export function buildSnapshot(a: Account, env: Env, quotes: Map<number, Quote>, now: number): Snapshot {
  let feesAll = 0;
  let todaySum = 0;
  let known = 0;
  let total = 0;
  const add = (t: Acc, p: Position) => {
    t.invested += p.amount;
    t.pnl += p.pnl;
    t.fees += feeTotal(p.fees);
    feesAll += feeTotal(p.fees);
    t.count++;
    total++;
    const d = positionDay(p, quotes.get(p.instrumentId), now);
    if (d) {
      t.day += d.day;
      t.exposure += d.exposure;
      t.known++;
      todaySum += d.day;
      known++;
    }
  };
  const toRow = (key: string, label: string, copy: boolean, t: Acc, cash: number | null = null, base: number = t.invested): Row => ({
    key,
    label,
    copy,
    count: t.count,
    invested: t.invested,
    pnl: t.pnl,
    pnlPct: pctOf(t.pnl, t.invested),
    day: t.known ? t.day : null,
    dayPct: t.known ? pctOf(t.day, t.exposure) : null,
    value: t.invested + t.pnl,
    cashPct: cash === null ? null : pctOf(cash, t.invested + t.pnl),
    feesPct: pctOf(t.fees, base),
  });

  const byInstrument = new Map<number, Acc>();
  for (const p of a.positions) {
    const t = byInstrument.get(p.instrumentId) ?? acc();
    byInstrument.set(p.instrumentId, t);
    add(t, p);
  }
  const rows: Row[] = [...byInstrument].map(([id, t]) => toRow(`i:${id}`, quotes.get(id)?.symbol ?? `#${id}`, false, t));
  for (const m of a.mirrors) {
    const t = acc();
    for (const p of m.positions) add(t, p);
    // A copy portfolio's size and P/L as the guides count them: its cash and closed profit too.
    t.invested += m.availableAmount - m.closedNetProfit;
    t.pnl += m.closedNetProfit;
    rows.push(toRow(`m:${m.id}`, `@${m.username || m.id}`, true, t, m.availableAmount, m.funded > 0 ? m.funded : t.invested));
  }
  rows.sort((x, y) => y.value - x.value || x.label.localeCompare(y.label));

  const eq = equity(a);
  const invested = totalInvested(a);
  const unrealized = unrealizedPnl(a);
  const today = known ? todaySum : null;
  const { manual, copy } = countPositions(a);
  return {
    env,
    currencyId: a.currencyId,
    totals: {
      credit: a.credit,
      cash: availableCash(a),
      invested,
      unrealized,
      equity: eq,
      openPct: pctOf(unrealized, invested),
      today,
      todayPct: today === null ? null : pctOf(today, eq - today),
      todayPartial: known > 0 && known < total,
      positions: manual + copy,
      copyPositions: copy,
      copies: a.mirrors.length,
      copyCash: a.mirrors.reduce((n, m) => n + m.availableAmount, 0),
      feesPct: pctOf(feesAll, invested),
    },
    rows,
    at: now,
  };
}

/** Today's two biggest movers by absolute P/L today (non-zero only). */
export function movers(s: Snapshot, n = 2): Row[] {
  return s.rows
    .filter((r) => r.day !== null && Math.abs(r.day) >= 0.005)
    .sort((x, y) => Math.abs(y.day!) - Math.abs(x.day!))
    .slice(0, n);
}
