#!/usr/bin/env node
// Writes fixtures/*.json: an invented eToro account in the documented response shapes (schema
// casing: positionID, instrumentID, nested unrealizedPnL), consistent numbers (P/L = price move ×
// units), plus the docs' own example payload (camelCase, flat pnL) to test both shapes. No real
// account data. Run: node scripts/make-fixtures.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
mkdirSync(dir, { recursive: true });
const NOW = Date.parse('2026-12-07T15:30:00Z');
const iso = (hoursAgo) => new Date(NOW - hoursAgo * 3600e3).toISOString();
const r2 = (n) => Math.round(n * 100) / 100;

// [instrumentId, symbol, dailyPct]
const INSTRUMENTS = [
  [1001, 'AAPL', 0.85],
  [1002, 'NVDA', 2.4],
  [1003, 'TSLA', -3.1],
  [1004, 'MSFT', 0.4],
  [100000, 'BTC', 1.2],
  [100001, 'ETH', -0.9],
  [1005, 'AMZN', -0.6],
  [1006, 'KO', 0.1],
  [18, 'GOLD', 0.3],
  [1007, 'META', -1.5],
  [1008, 'JPM', 0.7],
  [1009, 'V', -0.2],
];
const close = { 1001: 195.4, 1002: 131.2, 1003: 241, 1004: 428.6, 100000: 67400, 100001: 3125, 1005: 184.5, 1006: 63.1, 18: 2410, 1007: 548, 1008: 214, 1009: 266 };

let pid = 3000000001;
function position({ inst, isBuy = true, amount, leverage = 1, openRate, hoursAgo = 24 * 40, mirrorID = 0, fees = [0, 0, 0] }) {
  const units = (amount * leverage) / openRate;
  const closeRate = close[inst];
  const pnl = r2((closeRate - openRate) * units * (isBuy ? 1 : -1));
  return {
    positionID: pid++,
    CID: 11111111,
    openDateTime: iso(hoursAgo),
    openRate,
    instrumentID: inst,
    isBuy,
    takeProfitRate: 0,
    stopLossRate: 0,
    mirrorID,
    parentPositionID: 0,
    amount,
    leverage,
    orderID: pid + 500000,
    orderType: 17,
    units: Math.round(units * 1e6) / 1e6,
    totalFees: fees[0],
    initialAmountInDollars: amount,
    isTslEnabled: false,
    isSettled: true,
    initialUnits: Math.round(units * 1e6) / 1e6,
    isPartiallyAltered: false,
    unitsBaseValueDollars: amount,
    isDiscounted: false,
    openConversionRate: 1,
    totalExternalFees: fees[1],
    totalExternalTaxes: fees[2],
    isNoTakeProfit: true,
    isNoStopLoss: true,
    lotCount: 0,
    unrealizedPnL: {
      pnL: pnl,
      pnlAssetCurrency: pnl,
      exposureInAccountCurrency: r2(units * closeRate),
      exposureInAssetCurrency: r2(units * closeRate),
      marginInAccountCurrency: amount,
      marginInAssetCurrency: amount,
      marginCurrencyId: 1,
      assetCurrencyId: 1,
      closeRate,
      closeConversionRate: 1,
      timestamp: iso(0),
    },
  };
}

const manual = [
  position({ inst: 1001, amount: 2000, openRate: 180, fees: [0, 1, 0] }),
  position({ inst: 1002, amount: 2000, openRate: 95 }),
  position({ inst: 1002, amount: 1000, openRate: 110 }),
  position({ inst: 1003, amount: 1500, openRate: 260 }),
  position({ inst: 1004, amount: 1200, openRate: 410 }),
  position({ inst: 100000, amount: 2500, openRate: 61000 }),
  position({ inst: 100001, amount: 800, openRate: 3400 }),
  position({ inst: 1005, isBuy: false, amount: 600, leverage: 2, openRate: 190, fees: [3.4, 0, 0] }),
  position({ inst: 1006, amount: 500, openRate: 62.5, hoursAgo: 3 }),
  position({ inst: 18, amount: 700, openRate: 2350 }),
  position({ inst: 1007, amount: 400, openRate: 560 }),
];
const mirrorPositions = [position({ inst: 1008, amount: 900, openRate: 200, mirrorID: 7001, fees: [1.2, 0, 0] }), position({ inst: 1009, amount: 700, openRate: 270, mirrorID: 7001, fees: [0, 0.5, 0.3] })];

const pnlReal = {
  clientPortfolio: {
    positions: manual,
    credit: 4200,
    mirrors: [
      {
        mirrorID: 7001,
        CID: 11111111,
        parentCID: 22222222,
        stopLossPercentage: 40,
        isPaused: false,
        copyExistingPositions: true,
        availableAmount: 300,
        stopLossAmount: 1100,
        initialInvestment: 1800,
        depositSummary: 0,
        withdrawalSummary: 0,
        positions: mirrorPositions,
        parentUsername: 'InventedTrader',
        closedPositionsNetProfit: 45,
        startedCopyDate: iso(24 * 90),
        pendingForClosure: false,
        parentMirrors: [],
        mirrorCalculationType: 0,
        ordersForOpen: [],
        ordersForClose: [],
        ordersForCloseMultiple: [],
        mirrorStatusID: 0,
      },
    ],
    orders: [{ orderId: 900001, cid: 11111111, openDateTime: iso(5), instrumentId: 1004, isBuy: true, rate: 400, amount: 250, leverage: 1, units: 0.625, executionType: 1 }],
    ordersForOpen: [{ orderId: 900002, orderType: 17, statusId: 1, cid: 11111111, openDateTime: iso(1), lastUpdate: iso(1), instrumentId: 1006, amount: 150, amountInUnits: 2.4, isBuy: true, leverage: 1, mirrorId: 0, frozenAmount: 0, totalExternalCosts: 1.5 }],
    ordersForClose: [],
    ordersForCloseMultiple: [],
    bonusCredit: 0,
    accountCurrencyId: 1,
  },
};

const pnlDemo = { clientPortfolio: { positions: [position({ inst: 1001, amount: 10000, openRate: 170 })], credit: 90000, mirrors: [], orders: [], ordersForOpen: [], ordersForClose: [], ordersForCloseMultiple: [], bonusCredit: 0, accountCurrencyId: 1 } };

const search = {
  page: 1,
  pageSize: INSTRUMENTS.length,
  totalItems: INSTRUMENTS.length,
  items: INSTRUMENTS.map(([instrumentId, internalSymbolFull, dailyPriceChange]) => ({ instrumentId, internalSymbolFull, dailyPriceChange })),
};

const me = {
  gcid: 1,
  realCid: 11111111,
  demoCid: 33333333,
  username: 'folio_sample',
  firstName: 'Sample',
  lastName: 'User',
  scopes: ['etoro-public:real:read'],
};

// The "Get account PnL and portfolio details" example from eToro's OpenAPI (camelCase ids, flat pnL),
// trimmed to the fields Folio reads.
const docsExample = {
  clientPortfolio: {
    credit: 10000.5,
    unrealizedPnL: 251,
    mirrors: [
      {
        mirrorId: 1,
        availableAmount: 5000,
        parentUsername: 'parent_user',
        closedPositionsNetProfit: 350.75,
        positions: [{ positionId: 9002, openDateTime: '2024-01-02T09:00:00Z', openRate: 1.2346, instrumentId: 102, isBuy: false, mirrorId: 1, amount: 2000, leverage: 3, units: 20.5, pnL: 150.75, closeRate: 1.3, closeConversionRate: 1.15 }],
        ordersForOpen: [{ orderId: 1001, instrumentId: 101, amount: 1000, mirrorId: 1, totalExternalCosts: 5 }],
      },
    ],
    orders: [{ orderId: 5001, instrumentId: 101, amount: 1000 }],
    ordersForOpen: [{ orderId: 1001, instrumentId: 101, amount: 1000, mirrorId: 1, totalExternalCosts: 5 }],
    bonusCredit: 500,
    positions: [{ positionId: 9001, openDateTime: '2024-01-01T09:00:00Z', openRate: 1.2345, instrumentId: 101, isBuy: true, mirrorId: 1, amount: 1000, leverage: 2, units: 10.5, pnL: 100.25, closeRate: 1.25, closeConversionRate: 1.1 }],
  },
};

const write = (name, obj) => writeFileSync(path.join(dir, name), `${JSON.stringify(obj, null, 2)}\n`);
write('pnl-real.json', pnlReal);
write('pnl-demo.json', pnlDemo);
write('search.json', search);
write('me.json', me);
write('docs-example-pnl.json', docsExample);
writeFileSync(path.join(dir, 'NOW.txt'), `${new Date(NOW).toISOString()}\n`);
console.log(`fixtures written to ${dir}`);
