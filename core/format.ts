// Number and time formatting for the glasses. ASCII signs and "$" (all in the glasses font).
// eToro's API reports cash, invested, P/L and equity in USD ("Equity only refers to your USD
// balance"), so amounts always carry "$".

const EPS = 0.005;

export function groupInt(n: number): string {
  return Math.round(Math.abs(n))
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

const sign = (n: number, signed: boolean): string => (n <= -EPS ? '-' : signed && n >= EPS ? '+' : '');

/** Compact money: $123.45 · $1,234 · $1.23M (signed: +$… / -$…). */
export function money(n: number, signed = false): string {
  const a = Math.abs(n);
  const body = a >= 1e6 ? `${(a / 1e6).toFixed(2)}M` : a >= 1000 ? groupInt(a) : a.toFixed(2);
  return `${sign(n, signed)}$${body}`;
}

/** Full money for equity: $12,345.67 (compact above $10M). */
export function moneyFull(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e7) return money(n);
  const cents = Math.round(a * 100);
  return `${sign(n, false)}$${groupInt(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, '0')}`;
}

/** +1.23% · +123.4% · +1234% (signed by default). */
export function pct(n: number, signed = true): string {
  const a = Math.abs(n);
  const body = a >= 1000 ? groupInt(a) : a >= 100 ? a.toFixed(1) : a.toFixed(2);
  return `${a < EPS ? '' : sign(n, signed)}${body}%`;
}

export const DASH = '–';

export const maybe = (n: number | null, f: (n: number) => string): string => (n === null ? DASH : f(n));

/** "14:05" in the given IANA time zone (UTC when unknown). */
export function clock(ms: number, tz?: string): string {
  const fmt = (zone: string) =>
    new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: zone }).format(new Date(ms));
  try {
    return fmt(tz || 'UTC');
  } catch {
    return fmt('UTC');
  }
}

/** eToro's accountCurrencyId: amounts from the API are USD either way. */
export function currencyNote(id: number | null): string {
  return id === null || id === 1 ? 'USD' : `USD (account currency id ${id})`;
}
