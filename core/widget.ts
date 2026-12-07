// Snapshot → the display-ready strings the Even app binds to the widget's containers. Everything
// is fitted here (the app only binds): each line cut to its box width with the glasses' font
// metrics, at most the box's lines, at most 512 bytes per container.
import { clock, DASH, maybe, money, moneyFull, pct } from './format.ts';
import { CARD, EXPANDED, FIELDS, INITIAL_BYTES, MAX_BYTES, type Box, type Payload } from './layout.ts';
import { movers, type Snapshot } from './portfolio.ts';
import { textPx } from './textwidth.ts';
import type { Env } from './etoro.ts';

export interface WidgetOptions {
  /** Hide every money amount; percentages only. */
  pctOnly: boolean;
  /** IANA time zone for "updated" times. */
  tz?: string;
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

export function widgetPayload(s: Snapshot, opt: WidgetOptions): Payload {
  const t = s.totals;
  const time = clock(s.at, opt.tz);
  const p = blank();
  const approx = (x: string) => (t.todayPartial && x !== DASH ? `~${x}` : x);

  // Card
  const head = [`${envLabel(s.env)} · ${time}`, opt.pctOnly ? `${t.positions} position${t.positions === 1 ? '' : 's'}` : moneyFull(t.equity)];
  const c1 = ['Today', 'Open'];
  const c2: string[] = [];
  const c3: string[] = [];
  if (opt.pctOnly) {
    c2.push(approx(maybe(t.todayPct, pct)), maybe(t.openPct, pct));
  } else {
    c2.push(approx(maybe(t.today, (n) => money(n, true))), money(t.unrealized, true));
    c3.push(approx(maybe(t.todayPct, pct)), maybe(t.openPct, pct));
  }
  const mv = movers(s);
  if (mv.length) {
    c1.push('');
    c2.push('');
    c3.push('');
    for (const r of mv) {
      c1.push(`${r.day! > 0 ? '▲' : '▼'} ${r.label}`);
      if (opt.pctOnly) c2.push(maybe(r.dayPct, pct));
      else {
        c2.push(money(r.day!, true));
        c3.push(maybe(r.dayPct, pct));
      }
    }
  }
  p.head = fitBox(head, byName(CARD.boxes, 'head'));
  p.c1 = fitBox(c1, byName(CARD.boxes, 'c1'));
  p.c2 = fitBox(c2, byName(CARD.boxes, 'c2'));
  p.c3 = fitBox(c3, byName(CARD.boxes, 'c3'));
  p.status = t.positions === 0 ? fitBox(['No open positions'], byName(CARD.boxes, 'status')) : '';

  // Expanded
  const share = (x: number) => (t.equity > 0 ? pct((x / t.equity) * 100, false) : DASH);
  p.xhead = fitParts(
    [
      { text: envLabel(s.env), prio: 9 },
      { text: `P/L ${maybe(t.openPct, pct)}`, prio: 5 },
      { text: `Cash ${opt.pctOnly ? share(t.cash) : money(t.cash)}`, prio: 4 },
      { text: `Invested ${opt.pctOnly ? share(t.invested) : money(t.invested)}`, prio: 3 },
      { text: time, prio: 8 },
    ],
    byName(EXPANDED.boxes, 'xhead').w,
  );
  const rows = s.rows.slice(0, 8);
  const xn = ['Position', ...rows.map((r) => r.label)];
  if (!rows.length) xn.push('No open positions');
  const pl = rows.map((r) => maybe(r.pnlPct, pct));
  const day = rows.map((r) => maybe(r.dayPct, pct));
  const cols = opt.pctOnly
    ? { xa: ['P/L %', ...pl], xp: ['Today', ...day], xd: [] as string[] }
    : { xa: ['P/L', ...rows.map((r) => money(r.pnl, true))], xp: ['P/L %', ...pl], xd: ['Today', ...day] };
  p.xn = fitBox(xn, byName(EXPANDED.boxes, 'xn'));
  for (const k of ['xa', 'xp', 'xd'] as const) p[k] = fitBox(cols[k], byName(EXPANDED.boxes, k));
  return p;
}

/** A failure with no numbers to show: the line in the status spots, the rest blank. */
export function errorPayload(env: Env, line: string, at: number, tz?: string): Payload {
  const p = blank();
  const time = clock(at, tz);
  p.head = fitBox([`${envLabel(env)} · ${time}`], byName(CARD.boxes, 'head'));
  p.status = fitBox(wrap(line, byName(CARD.boxes, 'status').w), byName(CARD.boxes, 'status'));
  p.xhead = fitParts(
    [
      { text: envLabel(env), prio: 9 },
      { text: line, prio: 7 },
      { text: time, prio: 8 },
    ],
    byName(EXPANDED.boxes, 'xhead').w,
  );
  return p;
}

function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${w}` : w;
    if (textPx(next) <= width || !cur) cur = next;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * defaultData: what the widget shows before its first refresh (and on the Portal's preview). Short
 * sample text, no personal data, ≤ 32 bytes per container, clearly not real numbers.
 */
export function samplePayload(): Payload {
  const p: Payload = {
    head: 'Folio · sample',
    c1: 'Today\nOpen',
    c2: '+$12.34\n+$123.45',
    c3: '+0.12%\n+1.23%',
    status: 'Add keys in Folio',
    xhead: 'Folio · sample numbers',
    xn: 'Position\nAAA\nBBB',
    xa: 'P/L\n+$10.00\n-$5.00',
    xp: 'P/L %\n+2.00%\n-1.00%',
    xd: 'Today\n+0.50%\n-0.25%',
  };
  for (const [k, v] of Object.entries(p)) if (utf8(v) > INITIAL_BYTES) throw new Error(`sample ${k} is over ${INITIAL_BYTES} bytes`);
  return p;
}
