// From Pit Wall. Text measuring for the server, the same way the app (pretext) and the firmware do it: per-glyph
// advances rounded to whole pixels with class kerning. Used to split long ticker items into
// one-line parts and long briefings into pages, so nothing on the glasses gets cut off.
import { ADV, ADV_OTHER, KERN_LEFT, KERN_RIGHT, KERN_RIGHT_CNT, KERN_VALUES } from './glyphs.ts';

/** Glyphs in no table (CJK, symbols such as ▲ ■ ★) use the symbol font's default width. */
const UNKNOWN = 20; // the CJK/symbol font's default advance (320/16)

/** Width in px, as pretext's getTextWidth() measures it. */
export function textPx(s: string): number {
  const cps = Array.from(s, (c) => c.codePointAt(0)!);
  let w = 0;
  for (let i = 0; i < cps.length; i++) {
    const cp = cps[i]!;
    const raw = ADV[cp];
    if (raw === undefined) {
      const o = ADV_OTHER[cp];
      w += cp < 32 ? 0 : o !== undefined ? (o ? (o + 8) >> 4 : 4) : UNKNOWN;
      continue;
    }
    if (raw === 0) {
      w += 4; // the firmware's placeholder
      continue;
    }
    const next = cps[i + 1] ?? 0;
    const lc = KERN_LEFT[cp];
    const rc = next > 0 ? KERN_RIGHT[next] : undefined;
    const kern = lc !== undefined && rc !== undefined ? KERN_VALUES[(lc - 1) * KERN_RIGHT_CNT + (rc - 1)]! : 0;
    w += (raw + kern + 8) >> 4;
  }
  return w;
}

/** Greedy word wrap at `width` px (breaks at spaces; a word wider than a line is cut). */
export function wrapPx(text: string, width: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (let w of words) {
    while (textPx(w) > width) {
      // An over-long word: cut it to the line.
      if (cur) {
        lines.push(cur);
        cur = '';
      }
      let n = w.length;
      while (n > 1 && textPx(w.slice(0, n)) > width) n--;
      lines.push(w.slice(0, n));
      w = w.slice(n);
    }
    if (!w) continue;
    const next = cur ? `${cur} ${w}` : w;
    if (textPx(next) <= width) cur = next;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Glasses text boxes are 548 px wide; a few px spare so a split part is never cut by the app. */
export const TEXT_W = 544;

/**
 * One-line parts of a long ticker item, in order: "first words …", "… more words …", "… end."
 * A short item stays whole.
 */
export function lineParts(text: string, width = TEXT_W): string[] {
  const t = text.replace(/\s+/g, ' ').trim();
  if (textPx(t) <= width) return t ? [t] : [];
  const lines = wrapPx(t, width - 2 * textPx('… '));
  return lines.map((l, i) => `${i ? '… ' : ''}${l}${i < lines.length - 1 ? ' …' : ''}`);
}

/**
 * Pages of paragraphs for a text box of `maxLines` lines: whole paragraphs where they fit, a
 * paragraph longer than a page continues on the next one.
 */
export function pageParagraphs(paras: string[], maxLines: number, width = TEXT_W): string[][] {
  const pages: string[][] = [];
  let page: string[] = [];
  let used = 0;
  const flush = () => {
    if (page.length) pages.push(page);
    page = [];
    used = 0;
  };
  for (const p of paras) {
    let lines = wrapPx(p, width);
    if (!lines.length) continue;
    if (used + lines.length > maxLines && lines.length <= maxLines) flush();
    while (lines.length) {
      const room = maxLines - used;
      if (room <= 0) {
        flush();
        continue;
      }
      page.push(lines.slice(0, room).join(' '));
      used += Math.min(room, lines.length);
      lines = lines.slice(room);
    }
  }
  flush();
  return pages;
}
