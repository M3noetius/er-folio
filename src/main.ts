// Folio's phone page (the Plugin settings page): eToro keys, settings, Test connection, live widget
// previews, and how to make a Read-only key. The keys are written to the Even app's local storage
// (the widget reads them from there to refresh while Folio is closed) and are never put back into
// the page: the fields stay empty once saved.
import { ERROR_LINES } from '../core/errors.ts';
import { STORAGE } from '../core/manifest.ts';
import { CARD, EXPANDED, type Payload } from '../core/layout.ts';
import { samplePayload } from '../core/widget.ts';
import { GlassesPage } from './glasses.ts';
import { renderView } from './preview.ts';
import { openStore, type Store } from './store.ts';
import './style.css';

declare const __APP_VERSION__: string;
declare const __FOLIO_SERVER__: string;
declare const __FOLIO_APP_KEY__: string;

/** er-server's outbound IPs (Render, Frankfurt) for the optional eToro IP allowlist; filled in once confirmed. */
const OUTBOUND_IPS: string[] = [];

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const KEY_RE = /^[A-Za-z0-9._~+/=-]{8,4096}$/;

interface TestReply {
  ok: boolean;
  error?: string;
  name?: string;
  env?: string;
  positions?: number;
  copyPositions?: number;
}

let store: Store;
let glasses: GlassesPage | null = null;
const settings = { env: 'real', tz: 'UTC' };

function tzNow(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

async function post<T>(path: string, body: Record<string, string>): Promise<T> {
  const res = await fetch(`${__FOLIO_SERVER__}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...body, ak: __FOLIO_APP_KEY__, src: 'phone' }),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function savedKeys(): Promise<{ pk: string; uk: string } | null> {
  const [pk, uk] = await Promise.all([store.get(STORAGE.pk), store.get(STORAGE.uk)]);
  return pk && uk ? { pk, uk } : null;
}

function say(id: string, text: string, tone: 'ok' | 'bad' | 'muted' = 'muted') {
  const el = $(id);
  el.textContent = text;
  el.dataset.tone = tone;
}

function describe(r: TestReply): string {
  const copies = r.copyPositions ? ` (${r.copyPositions} in copies)` : '';
  return `Connected: ${r.name} · ${r.positions} position${r.positions === 1 ? '' : 's'}${copies} · ${r.env === 'demo' ? 'Demo' : 'Real'} · read-only key`;
}

async function refreshKeyState() {
  const has = (await savedKeys()) !== null;
  say('key-state', has ? 'Keys saved on this phone' : 'No keys yet', has ? 'ok' : 'muted');
  $('clear').toggleAttribute('disabled', !has);
  $('test').toggleAttribute('disabled', !has);
}

async function test(keys: { pk: string; uk: string }): Promise<TestReply> {
  try {
    return await post<TestReply>('/test', { ...keys, env: settings.env });
  } catch {
    return { ok: false, error: 'Folio server unreachable, try again' };
  }
}

async function saveKeys() {
  const pkEl = $<HTMLInputElement>('pk');
  const ukEl = $<HTMLInputElement>('uk');
  const pk = pkEl.value.trim();
  const uk = ukEl.value.trim();
  if (!KEY_RE.test(pk) || !KEY_RE.test(uk)) return say('key-result', 'Paste both keys, Public key and Private key (no spaces).', 'bad');
  say('key-result', 'Checking the key with eToro…');
  const r = await test({ pk, uk });
  if (!r.ok) {
    // A key that can trade (or that eToro doesn't show as read-only) is never stored.
    return say('key-result', `${r.error ?? ERROR_LINES.bad}. Not saved.`, 'bad');
  }
  const ok = (await store.set(STORAGE.pk, pk)) && (await store.set(STORAGE.uk, uk));
  pkEl.value = '';
  ukEl.value = '';
  if (!ok) return say('key-result', 'Could not save the keys on this phone. Try again.', 'bad');
  say('key-result', `${describe(r)}. Saved: close this page and the widget refreshes.`, 'ok');
  await refreshKeyState();
  await preview();
}

async function clearKeys() {
  await Promise.all([store.set(STORAGE.pk, ''), store.set(STORAGE.uk, '')]);
  say('key-result', 'Keys removed from this phone. The widget stops refreshing.', 'muted');
  await refreshKeyState();
  await preview();
}

async function testSaved() {
  const keys = await savedKeys();
  if (!keys) return;
  say('key-result', 'Testing…');
  const r = await test(keys);
  say('key-result', r.ok ? describe(r) : (r.error ?? ERROR_LINES.bad), r.ok ? 'ok' : 'bad');
}


async function saveSetting(key: keyof typeof settings, value: string) {
  settings[key] = value;
  const storageKey = { env: STORAGE.env, tz: STORAGE.tz }[key];
  const ok = await store.set(storageKey, value);
  say('settings-result', ok ? 'Saved. The widget picks it up within a minute.' : 'Could not save. Try again.', ok ? 'ok' : 'bad');
  if (key !== 'tz') await preview();
}


function draw(p: Payload, note: string) {
  renderView($('card'), CARD, p);
  renderView($('expanded'), EXPANDED, p);
  $('preview-note').textContent = note;
}

let previewing = false;
async function preview() {
  if (previewing) return;
  previewing = true;
  try {
    const keys = await savedKeys();
    if (!keys) return draw(samplePayload(), 'Sample numbers: add your keys to see your portfolio.');
    $('preview-note').textContent = 'Loading…';
    const p = await post<Payload>('/widget', { ...keys, ...settings });
    draw(p, 'As the widget shows it now.');
    await glasses?.show(glassesText(p));
  } catch {
    $('preview-note').textContent = 'Folio server unreachable: preview not updated.';
  } finally {
    previewing = false;
  }
}

/** The glasses page (opened from the glasses menu): the Card's lines, then where the widget lives. */
function glassesText(p: Payload): string {
  const col = (k: string) => (p[k] ?? '').split('\n');
  const rows = col('cn').map((n, i) => [n, col('ca')[i] ?? '', col('cp')[i] ?? '', col('cd')[i] ?? ''].filter(Boolean).join('  '));
  return [`Folio · ${(p.head ?? '').replace('\n', ' · ')}`, '', ...rows, '', 'Add the Folio widget to your Dashboard.', 'Double tap to exit.'].join('\n').slice(0, 900);
}

interface FeeReply {
  ok: boolean;
  error?: string;
  period?: { from: string; to: string; rule: string };
  copies?: { name: string; openFeesPct: number | null; overnightPct: number | null; ticketPct: number | null; taxesPct: number | null; transactionPct: number | null; openPositions: number }[];
  own?: { openFeesPct: number | null; openPositions: number };
  closed?: { copiedTrades: number; copiedFeesPct: number | null; ownTrades: number; ownFeesPct: number | null; partial: boolean };
  totalOpenFeesPct?: number | null;
}

const p2 = (n: number | null | undefined): string => (n === null || n === undefined ? '–' : `${n.toFixed(2)}%`);

/** A small table from plain strings (textContent only: eToro usernames are never parsed as HTML). */
function feeTable(headers: string[], rows: string[][]): HTMLTableElement {
  const t = document.createElement('table');
  t.className = 'fees';
  const tr = (cells: string[], tag: 'th' | 'td') => {
    const r = document.createElement('tr');
    for (const c of cells) {
      const el = document.createElement(tag);
      el.textContent = c;
      r.append(el);
    }
    return r;
  };
  t.append(tr(headers, 'th'), ...rows.map((r) => tr(r, 'td')));
  return t;
}

async function checkFees() {
  const out = $('fees-out');
  const keys = await savedKeys();
  if (!keys) {
    out.textContent = 'Add your keys first.';
    return;
  }
  out.textContent = 'Reading fees from eToro… (closed trades can take a few seconds)';
  let r: FeeReply;
  try {
    r = await post<FeeReply>('/fees', { ...keys, env: settings.env });
  } catch {
    out.textContent = 'Folio server unreachable, try again.';
    return;
  }
  if (!r.ok) {
    out.textContent = r.error ?? ERROR_LINES.bad;
    return;
  }
  out.replaceChildren();
  const add = (el: HTMLElement) => out.append(el);
  const para = (text: string, cls = 'note') => {
    const p = document.createElement('p');
    p.className = cls;
    p.textContent = text;
    return p;
  };
  add(para(`Open positions: fees ${p2(r.totalOpenFeesPct)} of everything invested.`, 'result'));
  if (r.copies?.length) {
    add(
      feeTable(
        ['Copied trader', 'Fees', 'Overnight', 'Ticket', 'Taxes', 'eToro tx', 'Open'],
        r.copies.map((c) => [c.name, p2(c.openFeesPct), p2(c.overnightPct), p2(c.ticketPct), p2(c.taxesPct), p2(c.transactionPct), String(c.openPositions)]),
      ),
    );
    add(para('Each % is of what you put into that copy. "eToro tx" is eToro\'s own transaction-fee total for the copy, to compare.'));
  }
  if (r.own) add(para(`Your own trades: open fees ${p2(r.own.openFeesPct)} of what they hold (${r.own.openPositions} open).`));
  if (r.closed && r.period) {
    const c = r.closed;
    add(para(`Closed ${r.period.from} → ${r.period.to} (${r.period.rule}):`, 'result'));
    add(
      feeTable(
        ['', 'Trades', 'Fees'],
        [
          ['Copied (all copies)', String(c.copiedTrades), p2(c.copiedFeesPct)],
          ['Your own', String(c.ownTrades), p2(c.ownFeesPct)],
        ],
      ),
    );
    add(para('Copied: % of what you put into copies. eToro\'s trade history has no copy id, so closed copied trades can\'t be split by trader.'));
    if (c.partial) add(para('Partial: eToro limited how many closed trades could be read just now. Try again in a minute for the full period.'));
  }
}

function wire() {
  for (const id of ['pk', 'uk']) {
    $(`${id}-show`).addEventListener('click', () => {
      const el = $<HTMLInputElement>(id);
      const show = el.type === 'password';
      el.type = show ? 'text' : 'password';
      $(`${id}-show`).textContent = show ? 'Hide' : 'Show';
    });
  }
  $('save').addEventListener('click', () => void saveKeys());
  $('clear').addEventListener('click', () => void clearKeys());
  $('test').addEventListener('click', () => void testSaved());
  $('refresh-preview').addEventListener('click', () => void preview());
  $('fees-check').addEventListener('click', () => void checkFees());
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-env]')) {
    b.addEventListener('click', () => {
      for (const o of document.querySelectorAll<HTMLButtonElement>('[data-env]')) o.setAttribute('aria-pressed', String(o === b));
      void saveSetting('env', b.dataset.env!);
    });
  }
}

async function init() {
  $('version').textContent = `Folio ${__APP_VERSION__}`;
  const opened = await openStore();
  store = opened.store;
  if (store.kind === 'browser') say('env-note', 'Running outside the Even app: settings stay in this browser.', 'muted');
  $('ips').textContent = OUTBOUND_IPS.length ? OUTBOUND_IPS.join(', ') : "Optional. Folio's relay addresses will be listed here.";

  const [env, ak] = await Promise.all([store.get(STORAGE.env), store.get(STORAGE.ak)]);
  settings.env = env === 'demo' ? 'demo' : 'real';
  // The widget's config needs these present; write the defaults once, and the phone's time zone.
  if (env !== settings.env) await store.set(STORAGE.env, settings.env);
  // The widget sends this app key with each refresh (see core/manifest.ts).
  if (ak !== __FOLIO_APP_KEY__) await store.set(STORAGE.ak, __FOLIO_APP_KEY__);
  settings.tz = tzNow();
  if ((await store.get(STORAGE.tz)) !== settings.tz) await store.set(STORAGE.tz, settings.tz);

  for (const o of document.querySelectorAll<HTMLButtonElement>('[data-env]')) o.setAttribute('aria-pressed', String(o.dataset.env === settings.env));
  wire();
  await refreshKeyState();

  if (opened.bridge) {
    opened.bridge.onLaunchSource((source) => {
      if (source !== 'glassesMenu' || glasses) return;
      glasses = new GlassesPage(opened.bridge!);
      void glasses.start('Folio\nLoading…').then(() => preview());
    });
  }
  await preview();
}

void init();
