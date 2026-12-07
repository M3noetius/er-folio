import { readFileSync } from 'node:fs';
import { getTextWidth } from '@evenrealities/pretext';
import { describe, expect, it } from 'vitest';
import { parseAccount, parseQuotes } from '../core/etoro.ts';
import { money, moneyFull, pct } from '../core/format.ts';
import { CARD, EXPANDED, FIELDS, INITIAL_BYTES, MAX_BYTES, type Box, type Payload } from '../core/layout.ts';
import { buildSnapshot } from '../core/portfolio.ts';
import { textPx } from '../core/textwidth.ts';
import { errorPayload, fitLine, moneyShort, pctShort, samplePayload, widgetPayload } from '../core/widget.ts';
import { SHORT_LINES } from '../core/errors.ts';

const fx = (f: string): unknown => JSON.parse(readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8'));
const NOW = Date.parse(readFileSync(new URL('../fixtures/NOW.txt', import.meta.url), 'utf8').trim());
const snap = buildSnapshot(parseAccount(fx('pnl-real.json')), 'real', parseQuotes(fx('search.json')), NOW);
const bytes = (s: string) => new TextEncoder().encode(s).length;
const boxes: Box[] = [...CARD.boxes, ...EXPANDED.boxes];

function expectFits(p: Payload) {
  expect(Object.keys(p).sort()).toEqual([...FIELDS].sort());
  for (const b of boxes) {
    const text = p[b.name]!;
    expect(bytes(text), b.name).toBeLessThanOrEqual(MAX_BYTES);
    const lines = text === '' ? [] : text.split('\n');
    expect(lines.length, b.name).toBeLessThanOrEqual(b.lines);
    for (const l of lines) expect(getTextWidth(l), `${b.name}: ${l}`).toBeLessThanOrEqual(b.w);
  }
}

describe('layout', () => {
  it('every box inside its view, ≤ 8 text containers, unique ids and names', () => {
    for (const v of [CARD, EXPANDED]) {
      expect(v.boxes.length).toBeLessThanOrEqual(8);
      expect(new Set(v.boxes.map((b) => b.id)).size).toBe(v.boxes.length);
      for (const b of v.boxes) {
        expect(b.x + b.w).toBeLessThanOrEqual(v.width);
        expect(b.y + b.lines * 28).toBeLessThanOrEqual(v.height);
      }
    }
    expect(new Set(FIELDS).size).toBe(FIELDS.length);
  });
});

describe('formatting', () => {
  it('money and percentages', () => {
    expect(money(123.456, true)).toBe('+$123.46');
    expect(money(-1234.5, true)).toBe('-$1,235');
    expect(money(2_500_000)).toBe('$2.50M');
    expect(moneyFull(20671.333)).toBe('$20,671.33');
    expect(pct(1.234)).toBe('+1.23%');
    expect(pct(-0.001)).toBe('0.00%');
    expect(pct(123.45)).toBe('+123.5%');
  });

  it('server text widths are never narrower than the glasses font (pretext)', () => {
    for (const s of ['▲ NVDA', '▼ TSLA', '+$1,234.56', '-12.34%', 'Real · 14:05', '@InventedTrader', '~+$12.00']) {
      expect(textPx(s), s).toBeGreaterThanOrEqual(getTextWidth(s));
      expect(textPx(s) - getTextWidth(s), s).toBeLessThanOrEqual(2);
    }
  });

  it('cuts with an ellipsis', () => {
    const l = fitLine('A very long instrument display name that cannot fit', 100);
    expect(l.endsWith('…')).toBe(true);
    expect(getTextWidth(l)).toBeLessThanOrEqual(100);
  });
});

describe('widget payload', () => {
  const lines = (x: string | undefined) => (x ?? '').split('\n');

  it('Card: P/L and cash, invested and time, then the 7 largest holdings (name, P/L $, P/L %, today %)', () => {
    const p = widgetPayload(snap, { pctOnly: false, tz: 'Europe/Athens' });
    expectFits(p);
    expect(lines(p.head)).toEqual([`P/L ${pct(snap.totals.openPct!)} · Cash $3,800`, 'Invested $15,457 · Real · 17:30']);
    const top = snap.rows.slice(0, 7);
    expect(lines(p.cn)).toEqual(['Position', ...top.map((r) => fitLine(r.label, 100))]);
    expect(lines(p.cn).some((l) => l.startsWith('@Invent') && l.endsWith('…'))).toBe(true);
    expect(lines(p.ca)).toEqual(['P/L', ...top.map((r) => moneyShort(r.pnl))]);
    expect(lines(p.cp)).toEqual(['P/L %', ...top.map((r) => pctShort(r.pnlPct!))]);
    expect(lines(p.cd)).toEqual(['Today', ...top.map((r) => pctShort(r.dayPct!))]);
    expect(lines(p.cp)).toContain('+31.8%');
    // Columns never touch on the glasses: every value ends at least 4 px before the next column.
    for (const [a, b] of [['cn', 'ca'], ['ca', 'cp'], ['cp', 'cd']] as const) {
      const ba = CARD.boxes.find((x) => x.name === a)!;
      const bb = CARD.boxes.find((x) => x.name === b)!;
      for (const l of lines(p[a])) expect(ba.x + getTextWidth(l) + 4, `${a}: ${l}`).toBeLessThanOrEqual(bb.x);
    }
    expect(top.some((r) => r.copy)).toBe(true);
  });

  it('Expanded: every holding (instruments and copied traders), 8 to a page, pages turning and wrapping', () => {
    expect(snap.rows).toHaveLength(11);
    const p0 = widgetPayload(snap, { pctOnly: false, tz: 'UTC', page: 0 });
    const p1 = widgetPayload(snap, { pctOnly: false, tz: 'UTC', page: 1 });
    const p2 = widgetPayload(snap, { pctOnly: false, tz: 'UTC', page: 2 });
    for (const p of [p0, p1]) expectFits(p);
    expect(p0.xhead).toBe(`Real · P/L ${pct(snap.totals.openPct!)} · Cash $3,800 · Invested $15,457 · 1/2 · 15:30`);
    expect(p1.xhead).toContain('2/2');
    expect(lines(p0.xn).slice(1)).toEqual(snap.rows.slice(0, 8).map((r) => r.label));
    expect(lines(p1.xn).slice(1)).toEqual(snap.rows.slice(8).map((r) => r.label));
    expect([...lines(p0.xn).slice(1), ...lines(p1.xn).slice(1)]).toEqual(snap.rows.map((r) => r.label));
    expect(p2.xn).toBe(p0.xn);
    expect(lines(p0.xa)).toEqual(['P/L', ...snap.rows.slice(0, 8).map((r) => money(r.pnl, true))]);
    expect(lines(p1.xd)).toEqual(['Today', ...snap.rows.slice(8).map((r) => pct(r.dayPct!))]);
  });

  it('% only hides every amount; cash and invested split the account by value (adding up to 100%)', () => {
    const p = widgetPayload(snap, { pctOnly: true, tz: 'UTC' });
    expectFits(p);
    for (const f of FIELDS) expect(p[f], f).not.toMatch(/\$/);
    const share = (snap.totals.cash / snap.totals.equity) * 100;
    expect(lines(p.head)).toEqual([`P/L ${pct(snap.totals.openPct!)} · Cash ${pct(share, false)}`, `Invested ${pct(100 - share, false)} · Real · 15:30`]);
    expect(lines(p.ca)[0]).toBe('P/L %');
    expect(lines(p.cp)[0]).toBe('Today');
    expect(p.cd).toBe('');
    const cash = (snap.totals.cash / snap.totals.equity) * 100;
    expect(p.xhead).toContain(`Cash ${pct(cash, false)} · Invested ${pct(100 - cash, false)}`);
  });

  it('% only: invested never shows over 100% when the holdings are down', () => {
    // $11,000 invested, now worth $9,900, $100 cash: equity $10,000.
    const down = buildSnapshot(parseAccount({ clientPortfolio: { credit: 100, positions: [{ positionID: 1, instrumentID: 1001, amount: 11000, units: 1, openRate: 1, unrealizedPnL: { pnL: -1100 } }] } }), 'real', new Map(), NOW);
    expect(widgetPayload(down, { pctOnly: true, tz: 'UTC' }).xhead).toContain('Cash 1.00% · Invested 99.00%');
  });

  it('an empty account', () => {
    const empty = buildSnapshot(parseAccount({ clientPortfolio: { credit: 500, positions: [], mirrors: [] } }), 'demo', new Map(), NOW);
    const p = widgetPayload(empty, { pctOnly: false });
    expectFits(p);
    expect(lines(p.cn)).toEqual(['Position', 'None']);
    expect(lines(p.xn)).toEqual(['Position', 'None']);
    expect(lines(p.head)[0]).toBe('P/L – · Cash $500.00');
    expect(lines(p.head)[1]).toContain('Demo');
  });

  it('errors: a short line on the Card, the full line on Expanded, nothing else', () => {
    const p = errorPayload('real', 'meForbidden', NOW, 'UTC');
    expectFits(p);
    expect(lines(p.head)).toEqual(['Real · 15:30', 'Key needs User info (Read)']);
    expect(p.xhead).toContain('Key needs the User info (Read) permission');
    expect(p.cn).toBe('');
    for (const [k, v] of Object.entries(SHORT_LINES)) expect(getTextWidth(v), k).toBeLessThanOrEqual(336);
  });

  it('Card money: whole dollars, compact when large', () => {
    expect(moneyShort(954.84)).toBe('+$955');
    expect(moneyShort(-1234.5)).toBe('-$1,235');
    expect(moneyShort(12345)).toBe('+$12.3k');
    expect(moneyShort(0.2)).toBe('$0');
    expect(pctShort(31.834)).toBe('+31.8%');
    expect(pctShort(-2.4)).toBe('-2.40%');
    expect(pctShort(-123.45)).toBe('-123.5%');
  });

  it('sample data: ≤ 32 bytes per container, clearly a sample', () => {
    const s = samplePayload();
    expect(Object.keys(s).sort()).toEqual([...FIELDS].sort());
    for (const v of Object.values(s)) expect(bytes(v)).toBeLessThanOrEqual(INITIAL_BYTES);
    expect(s.head).toContain('sample');
  });
});
