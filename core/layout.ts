// The widget's two views, one source for widget/layout.json, the server's text fitting and the
// phone page's previews. Font size 20, line height 28, top-left aligned; ≤ 8 text containers per
// view; 512 bytes per container on refresh, 32 bytes of initial content.

export const LINE_H = 28;
export const MAX_BYTES = 512;
export const INITIAL_BYTES = 32;

export interface Box {
  id: number;
  name: string;
  x: number;
  y: number;
  w: number;
  /** Lines the box holds (height = lines × 28). */
  lines: number;
}

export interface View {
  width: number;
  height: number;
  boxes: Box[];
}

const box = (id: number, name: string, x: number, y: number, w: number, lines: number): Box => ({ id, name, x, y, w, lines });

/**
 * Card 352×288:
 *   head    Real · 14:05 / $12,345.67
 *   c1 c2 c3: Today / Open rows, a blank line, then today's two biggest movers
 *   status  an error line when there is one
 */
export const CARD: View = {
  width: 352,
  height: 288,
  boxes: [
    box(1, 'head', 8, 4, 336, 2),
    box(2, 'c1', 8, 64, 100, 5),
    box(3, 'c2', 110, 64, 118, 5),
    box(4, 'c3', 230, 64, 114, 5),
    box(5, 'status', 8, 204, 336, 3),
  ],
};

/**
 * Expanded 576×288:
 *   xhead   Real · P/L +11.25% · Cash $1,234 · Invested $9,876 · 14:05
 *   xn xa xp xd: a label line, then the 8 largest positions (name, P/L, P/L %, today %)
 */
export const EXPANDED: View = {
  width: 576,
  height: 288,
  boxes: [
    box(1, 'xhead', 8, 4, 560, 1),
    box(2, 'xn', 8, 32, 150, 9),
    box(3, 'xa', 160, 32, 132, 9),
    box(4, 'xp', 294, 32, 130, 9),
    box(5, 'xd', 426, 32, 142, 9),
  ],
};

export const VIEWS = { card: CARD, expanded: EXPANDED } as const;

/** Every field the server returns (container names are unique across both views). */
export const FIELDS: readonly string[] = [...CARD.boxes, ...EXPANDED.boxes].map((b) => b.name);
export type Payload = Record<string, string>;
