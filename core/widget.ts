// Snapshot → the display-ready strings the Even app binds to the widget's containers. Everything
// is fitted here (the app only binds): each line cut to its box width with the glasses' font
// metrics, at most the box's lines, at most 512 bytes per container.
import { clock, maybe, pct } from './format.ts';
import { ERROR_LINES, SHORT_LINES, type ErrorKind } from './errors.ts';
import { CARD, CARD_ROWS, EXPANDED, FIELDS, INITIAL_BYTES, MAX_BYTES, PAGE_ROWS, type Box, type Payload } from './layout.ts';
import type { Row, Snapshot } from './portfolio.ts';
import { textPx } from './textwidth.ts';
import type { Env } from './etoro.ts';

export interface WidgetOptions {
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

/** Percent for the narrow Card columns: one decimal from 10% up (+31.8%), two below (+2.40%). */
export function pctShort(n: number, signed = true): string {
  const a = Math.abs(n);
  if (a >= 10 && a < 100) return `${signed ? (n > 0 ? '+' : '-') : ''}${a.toFixed(1)}%`;
  return pct(n, signed);
}

/** Number of Expanded pages for this snapshot, and the rows of page `i` (wrapping). */
export function pageOf(rows: Row[], i: number): { rows: Row[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_ROWS));
  const page = ((i % pages) + pages) % pages;
  return { rows: rows.slice(page * PAGE_ROWS, page * PAGE_ROWS + PAGE_ROWS), page, pages };
}

/** A table of holdings: name, P/L %, today %, and a copied trader's cash %. Percentages only. */
function table(rows: Row[], f: (n: number, signed?: boolean) => string, copies: boolean): string[][] {
  const names = ['Position', ...rows.map((r) => r.label)];
  if (!rows.length) names.push('None');
  return [
    names,
    ['P/L %', ...rows.map((r) => maybe(r.pnlPct, (n) => f(n)))],
    ['Today', ...rows.map((r) => maybe(r.dayPct, (n) => f(n)))],
    copies ? ['Cash', ...rows.map((r) => (r.copy ? maybe(r.cashPct, (n) => f(n, false)) : ''))] : [],
    // Fees on open positions in % of what you put in (a cost: no plus sign; negative = refunds won).
    ['Fees', ...rows.map((r) => maybe(r.feesPct, (n) => f(n, false)))],
  ];
}

/**
 * Snapshot → widget strings. Percentages only: amounts are used to compute them and never shown.
 */
export function widgetPayload(s: Snapshot, opt: WidgetOptions): Payload {
  const t = s.totals;
  const time = clock(s.at, opt.tz);
  const env = envLabel(s.env);
  const p = blank();
  const head = byName(CARD.boxes, 'head');
  const plText = `P/L ${maybe(t.openPct, pct)}`;
  const share = (x: number) => maybe(t.equity > 0 ? (x / t.equity) * 100 : null, (n) => pct(n, false));
  const cashText = `Cash ${share(t.cash)}`;
  // Cash is the account's own free cash; CCash ("copy cash") is only the free cash inside the copy
  // portfolios. They never overlap. CCash shows only when you copy someone.
  const ccashText = t.copies ? `CCash ${share(t.copyCash)}` : '';
  // Fees on all open positions (overnight net of dividends, ticket fees, taxes) in % of invested.
  const feesText = `Fees ${maybe(t.feesPct, (n) => pct(n, false))}`;

  // Card: P/L and cash, then copy cash, where and when, then the largest holdings.
  p.head = fitBox(
    [
      fitParts([{ text: plText, prio: 9 }, { text: cashText, prio: 8 }], head.w),
      fitParts([{ text: ccashText, prio: 9 }, { text: feesText, prio: 7 }, { text: env, prio: 5 }, { text: time, prio: 8 }], head.w),
    ],
    head,
  );
  const card = table(s.rows.slice(0, CARD_ROWS), pctShort, t.copies > 0);
  (['cn', 'cp', 'cd', 'cc'] as const).forEach((k, i) => (p[k] = fitBox(card[i]!, byName(CARD.boxes, k))));

  // Expanded: every holding, a page at a time.
  const pg = pageOf(s.rows, opt.page ?? 0);
  p.xhead = fitParts(
    [
      { text: env, prio: 7 },
      { text: plText, prio: 6 },
      { text: cashText, prio: 5 },
      { text: ccashText, prio: 4 },
      { text: feesText, prio: 3 },
      { text: pg.pages > 1 ? `${pg.page + 1}/${pg.pages}` : '', prio: 9 },
      { text: time, prio: 8 },
    ],
    byName(EXPANDED.boxes, 'xhead').w,
  );
  const exp = table(pg.rows, pct, t.copies > 0);
  (['xn', 'xp', 'xd', 'xc', 'xf'] as const).forEach((k, i) => (p[k] = fitBox(exp[i]!, byName(EXPANDED.boxes, k))));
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
    cn: 'Position\nAAA\n@copy',
    cp: 'P/L %\n+2.00%\n-1.00%',
    cd: 'Today\n+0.50%\n-0.25%',
    cc: 'Cash\n\n12.0%',
    xhead: 'Folio · sample numbers',
    xn: 'Position\nAAA\n@copy',
    xp: 'P/L %\n+2.00%\n-1.00%',
    xd: 'Today\n+0.50%\n-0.25%',
    xc: 'Cash\n\n12.00%',
    xf: 'Fees\n0.10%\n0.30%',
  };
  for (const [k, v] of Object.entries(p)) if (utf8(v) > INITIAL_BYTES) throw new Error(`sample ${k} is over ${INITIAL_BYTES} bytes`);
  return p;
}
