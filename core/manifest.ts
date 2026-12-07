// widget/layout.json and widget/manifest.json, generated (vite.config.ts) so the endpoint and the
// app key are baked per build and the layout has one source (core/layout.ts).
//
// The request is a POST whose body carries the settings the phone page saved through SDK local
// storage: the eToro keys never appear in a URL.
import { CARD, EXPANDED, FIELDS, LINE_H, type View } from './layout.ts';
import { samplePayload } from './widget.ts';

/** SDK local storage keys the phone page writes (config.source.localStorage). */
export const STORAGE = {
  pk: 'folio.pk',
  uk: 'folio.uk',
  env: 'folio.env',
  pct: 'folio.pct',
  refresh: 'folio.refresh',
  tz: 'folio.tz',
} as const;

/** The Even app polls every 60 s (the minimum); the user's refresh interval is applied server-side. */
export const POLL_S = 60;
export const REFRESH = { min: 60, max: 900, step: 30, def: 120 } as const;

/** Characters eToro keys are made of; a pasted space or newline puts the widget in "needs setup". */
export const KEY_PATTERN = '^[A-Za-z0-9._~+/=-]{8,4096}$';

export function layoutJson() {
  const view = (v: View) => ({
    containerTotalNum: v.boxes.length,
    textObject: v.boxes.map((b) => ({
      containerID: b.id,
      containerName: b.name,
      xPosition: b.x,
      yPosition: b.y,
      width: b.w,
      height: b.lines * LINE_H,
      content: '',
    })),
    imageObject: [],
  });
  return { card: view(CARD), expanded: view(EXPANDED) };
}

export function manifestJson(endpoint: string, appKey: string) {
  const fromStorage = (key: string, extra: Record<string, unknown>) => ({ type: 'string', source: { localStorage: key }, ...extra });
  return {
    layout: 'layout.json',
    icon: 'icon.png',
    config: {
      pk: fromStorage(STORAGE.pk, { required: true, pattern: KEY_PATTERN }),
      uk: fromStorage(STORAGE.uk, { required: true, pattern: KEY_PATTERN }),
      env: fromStorage(STORAGE.env, { required: true, enum: ['real', 'demo'] }),
      pct: fromStorage(STORAGE.pct, { required: false, enum: ['0', '1'] }),
      refresh: fromStorage(STORAGE.refresh, { required: false, pattern: '^[0-9]{2,3}$' }),
      tz: fromStorage(STORAGE.tz, { required: false, maxLength: 64 }),
      ak: { type: 'string', source: { value: appKey }, required: true },
    },
    // Compatibility fields for older Portal validators (same values as data.*).
    interval: { seconds: POLL_S },
    data: {
      interval: POLL_S,
      endpoint,
      request: {
        method: 'POST',
        url: endpoint,
        body: Object.fromEntries(['pk', 'uk', 'env', 'pct', 'refresh', 'tz', 'ak'].map((k) => [k, { from: `config.${k}` }])),
      },
      responseMap: Object.fromEntries(FIELDS.map((f) => [f, `$.${f}`])),
    },
    defaultData: {
      config: { pk: 'sample-key', uk: 'sample-key', env: 'real', pct: '0', refresh: String(REFRESH.def), tz: 'UTC', ak: appKey },
      response: samplePayload(),
    },
    bindings: Object.fromEntries(FIELDS.map((f) => [f, { from: `data.${f}` }])),
  };
}
