// Folio's phone page (the Plugin settings page): eToro keys, settings, Test connection, live widget
// previews, and how to make a Read-only key. The keys are written to the Even app's local storage
// (the widget reads them from there to refresh while Folio is closed) and are never put back into
// the page: the fields stay empty once saved.
import { ERROR_LINES } from '../core/errors.ts';
import { REFRESH, STORAGE } from '../core/manifest.ts';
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
  currency?: string;
}

let store: Store;
let glasses: GlassesPage | null = null;
const settings = { env: 'real', pct: '0', refresh: String(REFRESH.def), tz: 'UTC' };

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
  showCurrency(r.currency);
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
  if (r.ok) showCurrency(r.currency);
}

function showCurrency(c?: string) {
  if (c) $('currency').textContent = c;
}

async function saveSetting(key: keyof typeof settings, value: string) {
  settings[key] = value;
  const storageKey = { env: STORAGE.env, pct: STORAGE.pct, refresh: STORAGE.refresh, tz: STORAGE.tz }[key];
  const ok = await store.set(storageKey, value);
  say('settings-result', ok ? 'Saved. The widget picks it up at its next refresh.' : 'Could not save. Try again.', ok ? 'ok' : 'bad');
  if (key !== 'tz') await preview();
}

function refreshLabel(s: number): string {
  return s < 60 ? `${s} s` : s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s / 60} min`;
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
    draw(p, `As the widget shows it now (${settings.pct === '1' ? '% only' : 'amounts and %'}).`);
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
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-env]')) {
    b.addEventListener('click', () => {
      for (const o of document.querySelectorAll<HTMLButtonElement>('[data-env]')) o.setAttribute('aria-pressed', String(o === b));
      void saveSetting('env', b.dataset.env!);
    });
  }
  $<HTMLInputElement>('pct').addEventListener('change', (e) => void saveSetting('pct', (e.target as HTMLInputElement).checked ? '1' : '0'));
  const r = $<HTMLInputElement>('refresh');
  r.addEventListener('input', () => ($('refresh-label').textContent = refreshLabel(Number(r.value))));
  r.addEventListener('change', () => void saveSetting('refresh', r.value));
}

async function init() {
  $('version').textContent = `Folio ${__APP_VERSION__}`;
  const opened = await openStore();
  store = opened.store;
  if (store.kind === 'browser') say('env-note', 'Running outside the Even app: settings stay in this browser.', 'muted');
  $('ips').textContent = OUTBOUND_IPS.length ? OUTBOUND_IPS.join(', ') : "Optional. Folio's relay addresses will be listed here.";

  const [env, pct, refresh] = await Promise.all([store.get(STORAGE.env), store.get(STORAGE.pct), store.get(STORAGE.refresh)]);
  settings.env = env === 'demo' ? 'demo' : 'real';
  settings.pct = pct === '1' ? '1' : '0';
  const rs = Number(refresh);
  settings.refresh = String(Number.isFinite(rs) && rs >= REFRESH.min && rs <= REFRESH.max ? rs : REFRESH.def);
  // The widget's config needs these present; write the defaults once, and the phone's time zone.
  if (env !== settings.env) await store.set(STORAGE.env, settings.env);
  if (pct !== settings.pct) await store.set(STORAGE.pct, settings.pct);
  if (refresh !== settings.refresh) await store.set(STORAGE.refresh, settings.refresh);
  settings.tz = tzNow();
  if ((await store.get(STORAGE.tz)) !== settings.tz) await store.set(STORAGE.tz, settings.tz);

  for (const o of document.querySelectorAll<HTMLButtonElement>('[data-env]')) o.setAttribute('aria-pressed', String(o.dataset.env === settings.env));
  $<HTMLInputElement>('pct').checked = settings.pct === '1';
  $<HTMLInputElement>('refresh').value = settings.refresh;
  $('refresh-label').textContent = refreshLabel(Number(settings.refresh));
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
