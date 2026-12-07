// The one short line the widget shows for each failure, and whether it is worth retrying. Lines
// never contain keys, response bodies or anything the user sent.

export type ErrorKind = 'auth' | 'forbidden' | 'meForbidden' | 'isDemo' | 'isReal' | 'kyc' | 'write' | 'unverified' | 'rate' | 'down' | 'network' | 'bad' | 'setup' | 'app' | 'server';

export const ERROR_LINES: Record<ErrorKind, string> = {
  auth: 'Key rejected: check it in Folio settings',
  forbidden: 'Key needs Balance (Read) for this account: check Real/Demo',
  meForbidden: 'Key needs the User info (Read) permission, and no IP allowlist',
  isDemo: 'This is a Demo key: set Account to Demo in Folio',
  isReal: 'This is a Real key: set Account to Real in Folio',
  kyc: 'eToro needs identity verification for Real data',
  write: 'Key can trade: use a Read-only key',
  unverified: "Can't confirm the key is read-only",
  rate: 'eToro busy, retrying',
  down: 'eToro busy, retrying',
  network: 'eToro unreachable, retrying',
  bad: 'Unexpected eToro reply, retrying',
  setup: 'Add your eToro keys in Folio settings',
  app: 'Update Folio to reconnect',
  server: 'Folio server not ready, retrying',
};

/** The widget's Card has one line of 336 px for an error: short forms of the lines above. */
export const SHORT_LINES: Record<ErrorKind, string> = {
  auth: 'Key rejected: check Folio',
  forbidden: 'Key needs Balance (Read)',
  meForbidden: 'Key needs User info (Read)',
  isDemo: 'Demo key: set Account to Demo',
  isReal: 'Real key: set Account to Real',
  kyc: 'eToro needs an identity check',
  write: 'Key can trade: use a Read key',
  unverified: "Can't confirm key is read-only",
  rate: 'eToro busy, retrying',
  down: 'eToro busy, retrying',
  network: 'eToro unreachable, retrying',
  bad: 'Odd eToro reply, retrying',
  setup: 'Add your keys in Folio',
  app: 'Update Folio to reconnect',
  server: 'Folio server not ready',
};

/** Transient: the widget keeps its last good numbers (and their time) and tries again. */
export const TRANSIENT: ReadonlySet<ErrorKind> = new Set<ErrorKind>(['rate', 'down', 'network', 'bad', 'server']);

export function kindForStatus(status: number): ErrorKind {
  if (status === 401) return 'auth';
  if (status === 403) return 'forbidden';
  if (status === 429) return 'rate';
  if (status >= 500) return 'down';
  return 'bad';
}
