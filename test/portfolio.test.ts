import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseAccount, parseMe, parseQuotes, type Account, type Position } from '../core/etoro.ts';
import { availableCash, buildSnapshot, equity, movers, positionDay, totalInvested, unrealizedPnl } from '../core/portfolio.ts';

const fx = (f: string): unknown => JSON.parse(readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8'));
const NOW = Date.parse(readFileSync(new URL('../fixtures/NOW.txt', import.meta.url), 'utf8').trim());

const pos = (o: Partial<Position>): Position => ({
  id: 1,
  instrumentId: 1,
  isBuy: true,
  amount: 0,
  units: 0,
  openRate: 0,
  openAt: null,
  pnl: 0,
  closeRate: null,
  conv: 1,
  mirrorId: 0,
  fees: { overnight: 0, ticket: 0, taxes: 0 },
  ...o,
});
const account = (o: Partial<Account>): Account => ({ credit: 0, positions: [], mirrors: [], orders: [], ordersForOpen: [], currencyId: 1, ...o });

describe("eToro guides' worked examples", () => {
  it('available cash: 1000 - ((200 + 200) + 150) = 450 (mirrored pending order excluded)', () => {
    const a = account({
      credit: 1000,
      ordersForOpen: [
        { amount: 200, mirrorId: 0, externalCosts: 0 },
        { amount: 200, mirrorId: 0, externalCosts: 0 },
        { amount: 100, mirrorId: 9, externalCosts: 0 },
      ],
      orders: [150],
    });
    expect(availableCash(a)).toBe(450);
  });

  it('total invested: (500 + 300) + (200 + 150) + (100 - 50) + 200 + 150 + 10 = 1560', () => {
    const a = account({
      positions: [pos({ amount: 500 }), pos({ amount: 300 })],
      mirrors: [{ id: 1, username: 'x', funded: 0, startedAt: null, availableAmount: 100, closedNetProfit: 50, positions: [pos({ amount: 200 }), pos({ amount: 150 })] }],
      ordersForOpen: [{ amount: 200, mirrorId: 0, externalCosts: 10 }],
      orders: [150],
    });
    expect(totalInvested(a)).toBe(1560);
  });

  it('profit/loss: (50 + (-20)) + (30 + 15) + 100 = 175', () => {
    const a = account({
      positions: [pos({ pnl: 50 }), pos({ pnl: -20 })],
      mirrors: [{ id: 1, username: 'x', funded: 0, startedAt: null, availableAmount: 0, closedNetProfit: 100, positions: [pos({ pnl: 30 }), pos({ pnl: 15 })] }],
    });
    expect(unrealizedPnl(a)).toBe(175);
  });

  it('equity = available cash + total invested + unrealized P/L (450 + 1560 + 175 = 2185)', () => {
    const a = account({
      credit: 1000,
      positions: [pos({ amount: 500, pnl: 50 }), pos({ amount: 300, pnl: -20 })],
      mirrors: [{ id: 1, username: 'x', funded: 0, startedAt: null, availableAmount: 100, closedNetProfit: 50, positions: [pos({ amount: 200, pnl: 30 }), pos({ amount: 150, pnl: 15 })] }],
      ordersForOpen: [{ amount: 200, mirrorId: 0, externalCosts: 10 }],
      orders: [150],
    });
    expect(equity(a)).toBeCloseTo(availableCash(a) + totalInvested(a) + unrealizedPnl(a), 9);
    expect(450 + 1560 + 175).toBe(2185);
  });
});

describe('parsing both response shapes', () => {
  it("reads the OpenAPI example (camelCase ids, flat pnL)", () => {
    const a = parseAccount(fx('docs-example-pnl.json'));
    expect(a.credit).toBe(10000.5);
    expect(a.positions[0]).toMatchObject({ id: 9001, instrumentId: 101, pnl: 100.25, closeRate: 1.25, conv: 1.1, mirrorId: 1 });
    expect(a.mirrors[0]!.positions[0]).toMatchObject({ instrumentId: 102, isBuy: false, pnl: 150.75 });
    expect(a.mirrors[0]!.closedNetProfit).toBe(350.75);
    // The example's ordersForOpen has mirrorId 1: not a manual order, so cash stays credit - orders.
    expect(availableCash(a)).toBeCloseTo(10000.5 - 1000, 6);
  });

  it('reads the schema shape (positionID, instrumentID, nested unrealizedPnL)', () => {
    const a = parseAccount(fx('pnl-real.json'));
    expect(a.positions).toHaveLength(11);
    expect(a.positions[0]).toMatchObject({ instrumentId: 1001, closeRate: 195.4, conv: 1 });
    expect(a.mirrors[0]).toMatchObject({ username: 'InventedTrader', availableAmount: 300, closedNetProfit: 45 });
  });

  it('rejects a body without a portfolio', () => {
    expect(() => parseAccount({ hello: 1 })).toThrow(/unexpected eToro response/);
  });

  it('/me: username and read/write access from the scopes', () => {
    expect(parseMe(fx('me.json'))).toMatchObject({ name: 'folio_sample', access: 'read' });
    expect(parseMe({ firstName: 'Ana', scopes: ['etoro-public:real:write'] })).toMatchObject({ name: 'Ana', access: 'write' });
    for (const w of ['etoro-public:trade.real:write', 'etoro-public:money:transfer', 'Write', 'etoro-public:watchlist:write']) {
      expect(parseMe({ scopes: ['etoro-public:real:read', w] }).access, w).toBe('write');
    }
    for (const r of ['etoro-public:real:read', 'etoro-public:money.transfer:read', 'etoro-public:market-data:read', 'Read']) {
      expect(parseMe({ scopes: [r] }).access, r).toBe('read');
    }
    expect(parseMe({ username: 'x' }).access).toBe('unknown');
    expect(parseMe({ username: 'x', scopes: [] }).access).toBe('unknown');
    expect(parseMe({ scopes: 'etoro-public:real:read etoro-public:real:write' }).access).toBe('write');
  });

  it('search: symbol and daily % per instrument', () => {
    const q = parseQuotes(fx('search.json'));
    expect(q.get(1002)).toEqual({ symbol: 'NVDA', dailyPct: 2.4 });
  });
});

describe("today's P/L", () => {
  it('long: the instrument move since the previous close, in % of exposure', () => {
    const p = pos({ units: 2000 / 180, openRate: 180, closeRate: 195.4, pnl: 171.11, openAt: NOW - 40 * 86400e3 });
    const d = positionDay(p, { symbol: 'AAPL', dailyPct: 0.85 }, NOW)!;
    expect(d.day).toBeCloseTo(195.4 * (1 - 1 / 1.0085) * (2000 / 180), 6);
    expect((d.day / d.exposure) * 100).toBeCloseTo(0.85, 6);
  });

  it('short: a falling price is a gain', () => {
    const units = 1200 / 190;
    const p = pos({ isBuy: false, units, openRate: 190, closeRate: 184.5, pnl: 34.74, openAt: NOW - 40 * 86400e3 });
    const d = positionDay(p, { symbol: 'AMZN', dailyPct: -0.6 }, NOW)!;
    expect(d.day).toBeGreaterThan(0);
    expect((d.day / d.exposure) * 100).toBeCloseTo(0.6, 6);
  });

  it('opened in the last 24 h: all of its P/L is today\'s', () => {
    const p = pos({ units: 8, openRate: 62.5, closeRate: 63.1, pnl: 4.8, openAt: NOW - 3 * 3600e3 });
    expect(positionDay(p, { symbol: 'KO', dailyPct: 0.1 }, NOW)!.day).toBeCloseTo(4.8, 6);
  });

  it("scales to eToro's own P/L when units don't include leverage", () => {
    // 1000 at x2, 100 → 110: eToro says +200, units 10 (unleveraged) would say +100.
    const p = pos({ units: 10, openRate: 100, closeRate: 110, pnl: 200, openAt: NOW - 40 * 86400e3 });
    const d = positionDay(p, { symbol: 'X', dailyPct: 10 }, NOW)!;
    expect(d.day).toBeCloseTo(2 * (110 - 100) * 10, 6);
  });

  it('no daily price → unknown, not zero', () => {
    expect(positionDay(pos({ closeRate: 10, units: 1, openRate: 9 }), undefined, NOW)).toBeNull();
    expect(positionDay(pos({ closeRate: 10, units: 1 }), { symbol: 'X', dailyPct: null }, NOW)).toBeNull();
  });
});

describe('snapshot of the invented account', () => {
  const s = buildSnapshot(parseAccount(fx('pnl-real.json')), 'real', parseQuotes(fx('search.json')), NOW);

  it('totals', () => {
    expect(s.totals.cash).toBeCloseTo(4200 - 150 - 250, 6);
    expect(s.totals.invested).toBeCloseTo(13200 + 1600 + 255 + 150 + 250 + 1.5, 6);
    expect(s.totals.unrealized).toBeCloseTo(1414.83, 2);
    expect(s.totals.equity).toBeCloseTo(3800 + 15456.5 + 1414.83, 2);
    expect(s.totals.openPct).toBeCloseTo((1414.83 / 15456.5) * 100, 3);
    expect(s.totals.positions).toBe(13);
    expect(s.totals.copyPositions).toBe(2);
    expect(s.totals.todayPartial).toBe(false);
    expect(s.totals.todayPct).toBeCloseTo((s.totals.today! / (s.totals.equity - s.totals.today!)) * 100, 9);
  });

  it('rows: one per instrument, copy portfolios as @username, largest first, P/L % of invested', () => {
    const nvda = s.rows.find((r) => r.label === 'NVDA')!;
    expect(nvda.count).toBe(2);
    expect(nvda.invested).toBe(3000);
    expect(nvda.pnlPct).toBeCloseTo((nvda.pnl / 3000) * 100, 9);
    expect(nvda.dayPct).toBeCloseTo(2.4, 6);
    const copy = s.rows.find((r) => r.copy)!;
    expect(copy.label).toBe('@InventedTrader');
    expect(copy.invested).toBeCloseTo(1600 + 255, 6);
    for (let i = 1; i < s.rows.length; i++) expect(s.rows[i - 1]!.value).toBeGreaterThanOrEqual(s.rows[i]!.value);
  });

  it('fees on open positions in % of what you put in (copy: its funding; instrument: invested)', () => {
    const copy = s.rows.find((r) => r.copy)!;
    expect(copy.feesPct).toBeCloseTo(((1.2 + 0.5 + 0.3) / 1800) * 100, 9);
    expect(s.rows.find((r) => r.label === 'AMZN')!.feesPct).toBeCloseTo((3.4 / 600) * 100, 9);
    expect(s.rows.find((r) => r.label === 'MSFT')!.feesPct).toBe(0);
    expect(s.totals.feesPct).toBeCloseTo(((1 + 3.4 + 2) / 15456.5) * 100, 9);
  });

  it("movers: today's two biggest by absolute P/L", () => {
    const m = movers(s);
    expect(m).toHaveLength(2);
    const all = s.rows.filter((r) => r.day !== null).map((r) => Math.abs(r.day!));
    expect(Math.abs(m[0]!.day!)).toBe(Math.max(...all));
  });

  it('without market data: names fall back to #id and today is unknown', () => {
    const t = buildSnapshot(parseAccount(fx('pnl-real.json')), 'real', new Map(), NOW);
    expect(t.totals.today).toBeNull();
    expect(t.rows.some((r) => r.label === '#1001')).toBe(true);
  });
});
