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
 * Card 352×288 (the default view): the holdings table.
 *   head          $20,671.33 · Today +$111 +0.54%  /  Open +$1,415 +9.15% · Real 14:05
 *   cn ca cp cd   a label line, then the 7 largest holdings: name, P/L $, P/L %, today %
 */
export const CARD: View = {
  width: 352,
  height: 288,
  boxes: [
    box(1, 'head', 8, 4, 336, 2),
    box(2, 'cn', 8, 60, 100, 8),
    box(3, 'ca', 110, 60, 78, 8),
    box(4, 'cp', 192, 60, 76, 8),
    box(5, 'cd', 272, 60, 72, 8),
  ],
};

/**
 * Expanded 576×288: every holding as eToro groups them (one row per instrument, one per copied
 * trader), 8 to a page; more pages turn at each refresh.
 *   xhead          Real · Cash $3,800 · Invested $15,457 · 1/3 · 14:05
 *   xn xa xp xd    a label line, then 8 holdings: name, P/L $, P/L %, today %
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

/** Holdings rows per view (the label line takes one). */
export const CARD_ROWS = 7;
export const PAGE_ROWS = 8;

export const VIEWS = { card: CARD, expanded: EXPANDED } as const;

/** Every field the server returns (container names are unique across both views). */
export const FIELDS: readonly string[] = [...CARD.boxes, ...EXPANDED.boxes].map((b) => b.name);
export type Payload = Record<string, string>;
