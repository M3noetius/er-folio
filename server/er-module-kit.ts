/**
 * @er/module-kit: the er-server module contract, version 1.
 *
 * This file contains types plus three tiny helpers, has zero dependencies, and uses only erasable
 * TypeScript, so Node 24 runs it as-is. A module repo can vendor it (copy the file) or import it.
 * Canonical copy: M3noetius/er-server packages/module-kit/src/index.ts. Prose: docs/module-contract.md.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';

export const CONTRACT_VERSION = 1;

/** Module ids are the URL prefix (`/<id>`) and the env namespace (`ER_<ID>_*`). */
export const MODULE_ID = /^[a-z][a-z0-9-]{1,30}$/;
/** Top-level paths the host owns. */
export const RESERVED_IDS: readonly string[] = ['healthz', 'registry', '_er', 'favicon.ico', 'robots.txt'];

/** `gm-screen` → `ER_GM_SCREEN_`. */
export function envPrefix(id: string): string {
  return `ER_${id.toUpperCase().replace(/-/g, '_')}_`;
}

/** Identity function that only exists for type inference. */
export function defineModule<M extends ErModule>(mod: M): M {
  return mod;
}

// ---------------------------------------------------------------------------------------------
// Logger: pino-compatible (it can be passed to Fastify's `loggerInstance`) and also callable:
// `ctx.log('text')` is the same as `ctx.log.info('text')`. Writes one JSON line per call.

export type LogFn = {
  (msg: string, ...args: unknown[]): void;
  (obj: object, msg?: string, ...args: unknown[]): void;
};

export interface Logger extends LogFn {
  level: string;
  trace: LogFn;
  debug: LogFn;
  info: LogFn;
  warn: LogFn;
  error: LogFn;
  fatal: LogFn;
  silent: LogFn;
  child(bindings: Record<string, unknown>, options?: unknown): Logger;
}

// ---------------------------------------------------------------------------------------------
// What the host hands a module.

export interface ModuleContext {
  /** The module id, e.g. "opshud". */
  readonly id: string;
  /**
   * Every `ER_<ID>_*` variable that is set, plus the shared keys this module declared (e.g.
   * ANTHROPIC_API_KEY). Read configuration from here, not from process.env.
   */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** JSON logger already bound to `{ mod: id }`. */
  readonly log: Logger;
  /** "/opshud". The host strips it before calling http()/upgrade(), so routes start at "/". */
  readonly basePath: string;
  /** Public origin of the host, e.g. "https://er-server.onrender.com" (no trailing slash). */
  readonly origin: string;
  /** origin + basePath: "https://er-server.onrender.com/opshud". Use it for absolute URLs. */
  readonly publicUrl: string;
  /**
   * Set when the module declares `database: 'postgres'`: the shared database and this module's own
   * schema, where the host has already applied the migrations. Connect with any driver and set
   * `search_path` as a startup option (pg: `options: '-c search_path=' + schema`); keep the pool
   * small (max 3). null otherwise.
   */
  readonly pg: PgInfo | null;
  /**
   * SQLite file (when `migrationsDir` is set without `database: 'postgres'`). The host has applied the
   * migrations; the module opens the file with its own driver. **Ephemeral on Render** (no disk):
   * use it only for caches that can be rebuilt. null otherwise.
   */
  readonly dbPath: string | null;
  /** A private scratch directory. **Ephemeral on Render**: lost on every deploy. The host creates it. */
  readonly dataDir: string;
  /** Aborted when the host begins a graceful shutdown. */
  readonly signal: AbortSignal;
}

export interface PgInfo {
  /** Connection string of the shared Postgres database (Render's internal URL in production). */
  readonly url: string;
  /** This module's schema, e.g. "opshud" (`-` → `_`). Never touch other schemas. */
  readonly schema: string;
}

export type HttpHandler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
export type UpgradeHandler = (req: IncomingMessage, socket: Duplex, head: Buffer) => void | Promise<void>;

/** What createHandler() returns. Creating it is the module's start; close() is its stop. */
export interface ModuleHandler {
  /** Plain Node handler. req.url has the "/<id>" prefix stripped and always starts with "/". */
  http: HttpHandler;
  /** WebSocket (or any) upgrade under /<id>/... Omit it and upgrades get a 404. */
  upgrade?: UpgradeHandler;
  /**
   * Graceful stop: close sockets (send the close code in a final message first, because Render's
   * edge drops close codes), flush queues, close the DB. `signal` aborts when the grace period ends.
   */
  close?(signal: AbortSignal): void | Promise<void>;
}

export interface Job {
  /** Unique within the module. */
  name: string;
  /** Fixed interval, start to start: milliseconds or "30s", "15m", "6h", "1d". */
  every?: number | string;
  /** Five-field cron ("m h dom mon dow") or @hourly/@daily/@weekly/@monthly/@yearly. Use every or cron, not both. */
  cron?: string;
  /** IANA zone for cron, e.g. "Europe/Athens". Defaults to UTC. */
  tz?: string;
  /** Also run once right after the module starts. */
  runOnStart?: boolean;
  /** Abort and count a failure after this long. Default 300000 (5 min). */
  timeoutMs?: number;
  /**
   * Never runs twice at once, not even across the two instances that overlap during a deploy (the host
   * holds a Postgres advisory lock per job): a tick that finds a run still going is skipped.
   */
  run(ctx: ModuleContext, signal: AbortSignal): void | Promise<void>;
}

export interface HealthResult {
  ok: boolean;
  [detail: string]: unknown;
}

export interface EnvSpec {
  /** The module fails to start (503, marked failed) when any of these is unset or empty. */
  required?: readonly string[];
  /** Documented, never enforced. */
  optional?: readonly string[];
  /** Shared, unprefixed keys from the registry's "shared" list, e.g. "ANTHROPIC_API_KEY". */
  shared?: readonly string[];
}

export interface Limits {
  /** Requests whose Content-Length is larger get a 413 before the module sees them. Default 1 MiB. */
  maxBodyBytes?: number;
  /** Per client IP, HTTP requests plus upgrades. Default 600. */
  requestsPerMinute?: number;
}

/** The default export of a module's entry file. */
export interface ErModule {
  /** Contract major version. Defaults to 1. */
  contract?: 1;
  id: string;
  version: string;
  /** Directory of NNNN_name.sql files (string path or file: URL). null/undefined: no database. */
  migrationsDir?: string | URL | null;
  /**
   * Where the migrations run. 'postgres': the module's own schema in the shared database (durable;
   * required for anything that must survive a deploy). 'sqlite' (default): a local file, ephemeral on Render.
   */
  database?: 'postgres' | 'sqlite';
  env?: EnvSpec;
  limits?: Limits;
  createHandler(ctx: ModuleContext): ModuleHandler | Promise<ModuleHandler>;
  jobs?: readonly Job[];
  /** Called for GET /registry (cached 5 s, 2 s timeout). Must not return secrets. */
  health?(ctx: ModuleContext): HealthResult | Promise<HealthResult>;
}

/** `er-module.json` at the root of a module repo. */
export interface ModuleManifest {
  id: string;
  /** Entry file relative to the repo root. Its default export is the ErModule. */
  entry: string;
  /** Shell command run at deploy time inside `dir`, e.g. "npm ci && npm run build && npm prune --omit=dev". */
  build?: string;
  /** Working directory for `build`, relative to the repo root. Default ".". */
  dir?: string;
}
