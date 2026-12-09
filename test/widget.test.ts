import { readFileSync } from 'node:fs';
import { getTextWidth } from '@evenrealities/pretext';
import { describe, expect, it } from 'vitest';
import { parseAccount, parseQuotes } from '../core/etoro.ts';
import { money, moneyFull, pct } from '../core/format.ts';
import { CARD, EXPANDED, FIELDS, INITIAL_BYTES, MAX_BYTES, type Box, type Payload } from '../core/layout.ts';
import { buildSnapshot } from '../core/portfolio.ts';
import { textPx } from '../core/textwidth.ts';
import { errorPayload, fitLine, pctShort, samplePayload, widgetPayload } from '../core/widget.ts';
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

describe('widget payload (percentages only)', () => {
  const lines = (x: string | undefined) => (x ?? '').split('\n');
  /** No money anywhere: no "$", no thousands-grouped number. */
  const expectNoAmounts = (p: Payload) => {
    for (const [k, v] of Object.entries(p)) {
      expect(v, k).not.toMatch(/\$/);
      expect(v, k).not.toMatch(/\d,\d{3}/);
    }
  };
  const copyRow = snap.rows.find((r) => r.copy)!;

  it('Card: P/L % · Cash %, CCash % · Real · time, then the 7 largest holdings (name, P/L %, today %, trader cash %)', () => {
    const p = widgetPayload(snap, { tz: 'Europe/Athens' });
    expectFits(p);
    expectNoAmounts(p);
    // Cash: the account's own 3,800; CCash: only the copy's free 300 (of 20,671.33 equity). No overlap.
    expect(lines(p.head)[0]).toBe(`P/L ${pct(snap.totals.openPct!)} · Cash 18.38%`);
    // Fees: 6.40 on open positions of 15,456.50 invested.
    expect(lines(p.head)[1]!.startsWith('CCash 1.45% · Fees 0.04%')).toBe(true);
    expect(lines(p.head)[1]!.endsWith('17:30')).toBe(true);
    const top = snap.rows.slice(0, 7);
    expect(lines(p.cn)).toEqual(['Position', ...top.map((r) => fitLine(r.label, 100))]);
    expect(lines(p.cp)).toEqual(['P/L %', ...top.map((r) => pctShort(r.pnlPct!))]);
    expect(lines(p.cd)).toEqual(['Today', ...top.map((r) => pctShort(r.dayPct!))]);
    expect(lines(p.cc)).toEqual(['Cash', ...top.map((r) => (r.copy ? pctShort(r.cashPct!, false) : ''))]);
    expect(lines(p.cp)).toContain('+31.8%');
    // The copied trader's own cash: 300 of its 1,952.63 current value.
    expect(copyRow.cashPct).toBeCloseTo((300 / (1855 + 97.63)) * 100, 6);
    expect(lines(p.cc)).toContain('15.4%');
    // Columns never touch on the glasses: every value ends at least 4 px before the next column.
    for (const [a, b] of [['cn', 'cp'], ['cp', 'cd'], ['cd', 'cc']] as const) {
      const ba = CARD.boxes.find((x) => x.name === a)!;
      const bb = CARD.boxes.find((x) => x.name === b)!;
      for (const l of lines(p[a])) expect(ba.x + getTextWidth(l) + 4, `${a}: ${l}`).toBeLessThanOrEqual(bb.x);
    }
  });

  it('Expanded: every holding (instruments and copied traders), 8 to a page, pages turning and wrapping', () => {
    expect(snap.rows).toHaveLength(11);
    const p0 = widgetPayload(snap, { tz: 'UTC', page: 0 });
    const p1 = widgetPayload(snap, { tz: 'UTC', page: 1 });
    const p2 = widgetPayload(snap, { tz: 'UTC', page: 2 });
    for (const p of [p0, p1]) {
      expectFits(p);
      expectNoAmounts(p);
    }
    expect(p0.xhead!.startsWith(`Real · P/L ${pct(snap.totals.openPct!)} · Cash 18.38% · CCash 1.45%`)).toBe(true);
    expect(p0.xhead!.endsWith('1/2 · 15:30')).toBe(true);
    expect(lines(p0.xf)).toEqual(['Fees', ...snap.rows.slice(0, 8).map((r) => pct(r.feesPct!, false))]);
    expect(lines(p0.xf)).toContain(pct((2 / 1800) * 100, false));
    expect(p1.xhead).toContain('2/2');
    expect([...lines(p0.xn).slice(1), ...lines(p1.xn).slice(1)]).toEqual(snap.rows.map((r) => r.label));
    expect(p2.xn).toBe(p0.xn);
    expect(lines(p0.xp)).toEqual(['P/L %', ...snap.rows.slice(0, 8).map((r) => pct(r.pnlPct!))]);
    expect(lines(p0.xd)).toEqual(['Today', ...snap.rows.slice(0, 8).map((r) => pct(r.dayPct!))]);
    expect(lines(p0.xc)).toEqual(['Cash', ...snap.rows.slice(0, 8).map((r) => (r.copy ? pct(r.cashPct!, false) : ''))]);
  });

  it('no copied traders: no CCash and no Cash column', () => {
    const solo = buildSnapshot(parseAccount(fx('pnl-demo.json')), 'demo', parseQuotes(fx('search.json')), NOW);
    const p = widgetPayload(solo, { tz: 'UTC' });
    expectFits(p);
    expectNoAmounts(p);
    expect(lines(p.head)[1]).toBe('Fees 0.00% · Demo · 15:30');
    expect(p.cc).toBe('');
    expect(p.xc).toBe('');
    expect(p.xhead).not.toContain('CCash');
  });

  it('an empty account', () => {
    const empty = buildSnapshot(parseAccount({ clientPortfolio: { credit: 500, positions: [], mirrors: [] } }), 'demo', new Map(), NOW);
    const p = widgetPayload(empty, {});
    expectFits(p);
    expectNoAmounts(p);
    expect(lines(p.head)).toEqual(['P/L – · Cash 100.0%', 'Fees – · Demo · 15:30']);
    expect(lines(p.cn)).toEqual(['Position', 'None']);
  });

  it('errors: a short line on the Card, the full line on Expanded, nothing else', () => {
    const p = errorPayload('real', 'meForbidden', NOW, 'UTC');
    expectFits(p);
    expect(lines(p.head)).toEqual(['Real · 15:30', 'Key needs User info (Read)']);
    expect(p.xhead).toContain('Key needs the User info (Read) permission');
    expect(p.cn).toBe('');
    for (const [k, v] of Object.entries(SHORT_LINES)) expect(getTextWidth(v), k).toBeLessThanOrEqual(336);
  });

  it('Card percentages: one decimal from 10%', () => {
    expect(pctShort(31.834)).toBe('+31.8%');
    expect(pctShort(-2.4)).toBe('-2.40%');
    expect(pctShort(-123.45)).toBe('-123.5%');
    expect(pctShort(15.36, false)).toBe('15.4%');
  });

  it('sample data: ≤ 32 bytes per container, clearly a sample, no amounts', () => {
    const s = samplePayload();
    expect(Object.keys(s).sort()).toEqual([...FIELDS].sort());
    for (const v of Object.values(s)) expect(bytes(v)).toBeLessThanOrEqual(INITIAL_BYTES);
    expect(s.head).toContain('sample');
    expectNoAmounts(s);
  });
});
