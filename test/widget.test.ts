import { readFileSync } from 'node:fs';
import { getTextWidth } from '@evenrealities/pretext';
import { describe, expect, it } from 'vitest';
import { parseAccount, parseQuotes } from '../core/etoro.ts';
import { money, moneyFull, pct } from '../core/format.ts';
import { CARD, EXPANDED, FIELDS, INITIAL_BYTES, MAX_BYTES, type Box, type Payload } from '../core/layout.ts';
import { buildSnapshot } from '../core/portfolio.ts';
import { textPx } from '../core/textwidth.ts';
import { errorPayload, fitLine, samplePayload, widgetPayload } from '../core/widget.ts';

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
  it('Card: environment, time, equity, today and open P/L ($ and %), two movers', () => {
    const p = widgetPayload(snap, { pctOnly: false, tz: 'Europe/Athens' });
    expectFits(p);
    expect(p.head).toBe(`Real · 17:30\n${moneyFull(snap.totals.equity)}`);
    const [today, open, gap, m1, m2] = p.c1!.split('\n');
    expect([today, open, gap]).toEqual(['Today', 'Open', '']);
    expect(m1).toMatch(/^[▲▼] [A-Z]+$/);
    expect(m2).toMatch(/^[▲▼] [A-Z@]+/);
    expect(p.c2!.split('\n')[1]).toBe(money(snap.totals.unrealized, true));
    expect(p.c3!.split('\n')[1]).toBe(pct(snap.totals.openPct!));
    expect(p.status).toBe('');
  });

  it('Expanded: the 8 largest positions with P/L $, P/L % and today %, plus cash and invested', () => {
    const p = widgetPayload(snap, { pctOnly: false, tz: 'UTC' });
    expectFits(p);
    expect(p.xn!.split('\n')).toEqual(['Position', ...snap.rows.slice(0, 8).map((r) => r.label)]);
    expect(p.xa!.split('\n')[0]).toBe('P/L');
    expect(p.xp!.split('\n')).toEqual(['P/L %', ...snap.rows.slice(0, 8).map((r) => pct(r.pnlPct!))]);
    expect(p.xd!.split('\n')).toEqual(['Today', ...snap.rows.slice(0, 8).map((r) => pct(r.dayPct!))]);
    expect(p.xhead).toContain('Cash $3,800');
    expect(p.xhead).toContain('15:30');
  });

  it('% only hides every amount', () => {
    const p = widgetPayload(snap, { pctOnly: true, tz: 'UTC' });
    expectFits(p);
    for (const f of FIELDS) expect(p[f], f).not.toMatch(/\$/);
    expect(p.head).toBe('Real · 15:30\n13 positions');
    expect(p.c2!.split('\n')[1]).toBe(pct(snap.totals.openPct!));
    expect(p.xa!.split('\n')[0]).toBe('P/L %');
    expect(p.xp!.split('\n')[0]).toBe('Today');
    expect(p.xd).toBe('');
  });

  it('an empty account', () => {
    const empty = buildSnapshot(parseAccount({ clientPortfolio: { credit: 500, positions: [], mirrors: [] } }), 'demo', new Map(), NOW);
    const p = widgetPayload(empty, { pctOnly: false });
    expectFits(p);
    expect(p.status).toBe('No open positions');
    expect(p.head).toBe('Demo · 15:30\n$500.00');
  });

  it('error payload: one short line, nothing else', () => {
    const p = errorPayload('real', 'Key rejected: check it in Folio settings', NOW, 'UTC');
    expectFits(p);
    expect(p.status!.replace(/\n/g, ' ')).toBe('Key rejected: check it in Folio settings');
    expect(p.c1).toBe('');
    expect(p.xhead).toContain('Key rejected');
  });

  it('sample data: ≤ 32 bytes per container, clearly a sample', () => {
    const s = samplePayload();
    expect(Object.keys(s).sort()).toEqual([...FIELDS].sort());
    for (const v of Object.values(s)) expect(bytes(v)).toBeLessThanOrEqual(INITIAL_BYTES);
    expect(s.head).toContain('sample');
  });
});
