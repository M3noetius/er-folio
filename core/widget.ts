// Snapshot → the display-ready strings the Even app binds to the widget's containers. Everything
// is fitted here (the app only binds): each line cut to its box width with the glasses' font
// metrics, at most the box's lines, at most 512 bytes per container.
import { clock, groupInt, maybe, money, pct } from './format.ts';
import { ERROR_LINES, SHORT_LINES, type ErrorKind } from './errors.ts';
import { CARD, CARD_ROWS, EXPANDED, FIELDS, INITIAL_BYTES, MAX_BYTES, PAGE_ROWS, type Box, type Payload } from './layout.ts';
import type { Row, Snapshot } from './portfolio.ts';
import { textPx } from './textwidth.ts';
import type { Env } from './etoro.ts';

export interface WidgetOptions {
  /** Hide every money amount; percentages only. */
  pctOnly: boolean;
  /** IANA time zone for "updated" times. */
  tz?: string;
  /** Expanded page to show (wraps around); the server turns it at each refresh. */
  page?: number;
}

const ELLIPSIS = '…';
const utf8 = (s: string): number => new TextEncoder().encode(s).length;

/** Cut a line to `width` px, ending in "…" when cut. */
export function fitLine(s: string, width: number): string {
  if (textPx(s) <= width) return s;
  let n = s.length;
  while (n > 0 && textPx(s.slice(0, n).trimEnd() + ELLIPSIS) > width) n--;
  return n > 0 ? s.slice(0, n).trimEnd() + ELLIPSIS : '';
}

/** Lines → one container's text: each line fitted, at most `box.lines`, at most `max` bytes. */
export function fitBox(lines: string[], b: Box, max = MAX_BYTES): string {
  const out = lines.slice(0, b.lines).map((l) => fitLine(l, b.w));
  while (out.length && utf8(out.join('\n')) > max) out.pop();
  return out.join('\n');
}

/** Join parts with " · ", dropping the lowest-priority parts until it fits `width`. */
export function fitParts(parts: { text: string; prio: number }[], width: number): string {
  let keep = parts.filter((p) => p.text);
  const join = () => keep.map((p) => p.text).join(' · ');
  while (keep.length > 1 && textPx(join()) > width) {
    const lowest = keep.reduce((lo, p) => (p.prio < lo.prio ? p : lo));
    keep = keep.filter((p) => p !== lowest);
  }
  return fitLine(join(), width);
}

const envLabel = (env: Env): string => (env === 'demo' ? 'Demo' : 'Real');
const byName = (boxes: Box[], name: string): Box => boxes.find((b) => b.name === name)!;

function blank(): Payload {
  return Object.fromEntries(FIELDS.map((f) => [f, '']));
}

/** Whole dollars for the narrow Card columns: +$955 · -$1,235 · +$12.3k · +$1.2M. */
export function moneyShort(n: number, signed = true): string {
  const a = Math.abs(n);
  const body = a >= 1e6 ? `${(a / 1e6).toFixed(1)}M` : a >= 1e4 ? `${(a / 1e3).toFixed(1)}k` : groupInt(a);
  const sign = n <= -0.5 ? '-' : signed && n >= 0.5 ? '+' : '';
  return `${sign}$${body}`;
}

/** Percent for the narrow Card columns: one decimal from 10% up (+31.8%), two below (+2.40%). */
export function pctShort(n: number): string {
  return Math.abs(n) >= 10 && Math.abs(n) < 100 ? `${n > 0 ? '+' : '-'}${Math.abs(n).toFixed(1)}%` : pct(n);
}

/** Number of Expanded pages for this snapshot, and the rows of page `i` (wrapping). */
export function pageOf(rows: Row[], i: number): { rows: Row[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_ROWS));
  const page = ((i % pages) + pages) % pages;
  return { rows: rows.slice(page * PAGE_ROWS, page * PAGE_ROWS + PAGE_ROWS), page, pages };
}

/** A table of holdings into four columns (pctOnly: name, P/L %, today %). */
function table(rows: Row[], pctOnly: boolean, fmt: (n: number) => string, empty: string, pf: (n: number) => string = pct): string[][] {
  const pl = rows.map((r) => maybe(r.pnlPct, pf));
  const day = rows.map((r) => maybe(r.dayPct, pf));
  const names = ['Position', ...rows.map((r) => r.label)];
  if (!rows.length) names.push(empty);
  return pctOnly
    ? [names, ['P/L %', ...pl], ['Today', ...day], []]
    : [names, ['P/L', ...rows.map((r) => fmt(r.pnl))], ['P/L %', ...pl], ['Today', ...day]];
}

export function widgetPayload(s: Snapshot, opt: WidgetOptions): Payload {
  const t = s.totals;
  const time = clock(s.at, opt.tz);
  const env = envLabel(s.env);
  const p = blank();
  const head = byName(CARD.boxes, 'head');
  const plText = `P/L ${maybe(t.openPct, pct)}`;
  // % only: the account split by current value (cash vs holdings), adding up to 100%.
  const cashShare = t.equity > 0 ? (t.cash / t.equity) * 100 : null;
  const cashText = `Cash ${opt.pctOnly ? maybe(cashShare, (n) => pct(n, false)) : money(t.cash)}`;
  const investedText = `Invested ${opt.pctOnly ? maybe(cashShare, (n) => pct(100 - n, false)) : money(t.invested)}`;

  // Card: P/L and cash, invested and time (the summary the Expanded header always had), then the
  // largest holdings.
  const line1 = fitParts([{ text: plText, prio: 9 }, { text: cashText, prio: 8 }], head.w);
  const line2 = fitParts([{ text: investedText, prio: 9 }, { text: env, prio: 5 }, { text: time, prio: 8 }], head.w);
  p.head = fitBox([line1, line2], head);
  const card = table(s.rows.slice(0, CARD_ROWS), opt.pctOnly, (n) => moneyShort(n), 'None', pctShort);
  (['cn', 'ca', 'cp', 'cd'] as const).forEach((k, i) => (p[k] = fitBox(card[i]!, byName(CARD.boxes, k))));

  // Expanded: every holding, a page at a time.
  const pg = pageOf(s.rows, opt.page ?? 0);
  p.xhead = fitParts(
    [
      { text: env, prio: 7 },
      { text: plText, prio: 6 },
      { text: cashText, prio: 5 },
      { text: investedText, prio: 4 },
      { text: pg.pages > 1 ? `${pg.page + 1}/${pg.pages}` : '', prio: 9 },
      { text: time, prio: 8 },
    ],
    byName(EXPANDED.boxes, 'xhead').w,
  );
  const exp = table(pg.rows, opt.pctOnly, (n) => money(n, true), 'None');
  (['xn', 'xa', 'xp', 'xd'] as const).forEach((k, i) => (p[k] = fitBox(exp[i]!, byName(EXPANDED.boxes, k))));
  return p;
}

/**
 * A failure with no numbers to show. Card: where and when, then the short line. Expanded: the full
 * line in its header. The rest blank.
 */
export function errorPayload(env: Env, kind: ErrorKind, at: number, tz?: string): Payload {
  const p = blank();
  const time = clock(at, tz);
  p.head = fitBox([`${envLabel(env)} · ${time}`, SHORT_LINES[kind]], byName(CARD.boxes, 'head'));
  p.xhead = fitParts(
    [
      { text: envLabel(env), prio: 7 },
      { text: ERROR_LINES[kind], prio: 10 },
      { text: time, prio: 8 },
    ],
    byName(EXPANDED.boxes, 'xhead').w,
  );
  return p;
}

/**
 * defaultData: what the widget shows before its first refresh (and on the Portal's preview). Short
 * sample text, no personal data, ≤ 32 bytes per container, clearly not real numbers.
 */
export function samplePayload(): Payload {
  const p: Payload = {
    head: 'Folio sample\nAdd keys in Folio',
    cn: 'Position\nAAA\nBBB',
    ca: 'P/L\n+$10\n-$5',
    cp: 'P/L %\n+2.00%\n-1.00%',
    cd: 'Today\n+0.50%\n-0.25%',
    xhead: 'Folio · sample numbers',
    xn: 'Position\nAAA\nBBB',
    xa: 'P/L\n+$10.00\n-$5.00',
    xp: 'P/L %\n+2.00%\n-1.00%',
    xd: 'Today\n+0.50%\n-0.25%',
  };
  for (const [k, v] of Object.entries(p)) if (utf8(v) > INITIAL_BYTES) throw new Error(`sample ${k} is over ${INITIAL_BYTES} bytes`);
  return p;
}
