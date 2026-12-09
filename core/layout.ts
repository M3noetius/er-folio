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
 * Percentages only: no money amount is ever shown.
 *
 * Card 352×288 (the default view): the holdings table.
 *   head          P/L +9.15% · Cash 18.38%  /  CCash 1.45% · Real · 14:05 (CCash: free cash inside your copies)
 *   cn cp cd cc   a label line, then the 7 largest holdings: name, P/L %, today %, and for a
 *                 copied trader the share of that copy held in cash
 */
export const CARD: View = {
  width: 352,
  height: 288,
  boxes: [
    box(1, 'head', 8, 4, 336, 2),
    box(2, 'cn', 8, 60, 100, 8),
    box(3, 'cp', 110, 60, 78, 8),
    box(4, 'cd', 190, 60, 76, 8),
    box(5, 'cc', 270, 60, 74, 8),
  ],
};

/**
 * Expanded 576×288: every holding as eToro groups them (one row per instrument, one per copied
 * trader), 8 to a page; more pages turn at each refresh.
 *   xhead          Real · P/L +9.15% · Cash 18.38% · CCash 1.45% · 1/3 · 14:05
 *   xn xp xd xc xf a label line, then 8 holdings: name, P/L %, today %, copy cash %, fees %
 */
export const EXPANDED: View = {
  width: 576,
  height: 288,
  boxes: [
    box(1, 'xhead', 8, 4, 560, 1),
    box(2, 'xn', 8, 32, 150, 9),
    box(3, 'xp', 162, 32, 100, 9),
    box(4, 'xd', 266, 32, 100, 9),
    box(5, 'xc', 370, 32, 90, 9),
    box(6, 'xf', 464, 32, 100, 9),
  ],
};

/** Holdings rows per view (the label line takes one). */
export const CARD_ROWS = 7;
export const PAGE_ROWS = 8;

export const VIEWS = { card: CARD, expanded: EXPANDED } as const;

/** Every field the server returns (container names are unique across both views). */
export const FIELDS: readonly string[] = [...CARD.boxes, ...EXPANDED.boxes].map((b) => b.name);
export type Payload = Record<string, string>;
