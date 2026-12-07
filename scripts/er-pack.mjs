#!/usr/bin/env node
// `npm run er:pack` → er-pack/: the network part of Folio that er-server runs as the module
// `folio`. er-server's sync runs this in a clean clone of the pushed commit, with no node_modules
// and no secrets, then copies er-pack/ to er-server/modules/folio/.
//
// The pack holds the server as .ts files Node 24 runs as-is (type stripping), same layout as the repo:
//   er-module.json   { id: "folio", entry: "server/module.ts" }
//   package.json     version, no libraries (Node built-ins only)
//   server/*.ts      only what module.ts reaches (never main.ts or fake-etoro.ts)
//   core/*.ts        parsing, portfolio math, widget text fitting
// No migrations, no database, no data files: Folio keeps nothing. It fails when the module would
// reach code the shared host must not run, or anything that could store or log user data.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'er-pack');
const ENTRY = 'server/module.ts';
const fail = (m) => {
  console.error(`\x1b[31m[er:pack]\x1b[0m ${m}`);
  process.exit(1);
};
const BLOCKED = {
  'node:child_process': 'child processes are dev-only and never run on the shared host',
  '@evenrealities/pretext': 'glasses text layout belongs to the app, not the server',
  pg: 'Folio keeps no data: no database',
};
const NEVER_SHIP = ['server/main.ts', 'server/fake-etoro.ts'];
const FORBIDDEN = [
  [/process\.exit\(/, 'process.exit'],
  [/process\.loadEnvFile\(/, 'process.loadEnvFile'],
  [/process\.on\(/, 'process.on'],
  [/\.listen\(/, 'listen'],
  [/^await\s/m, 'top-level await'],
  [/\bconsole\./, 'console logging (Folio logs nothing per request)'],
  [/writeFile|appendFile|createWriteStream/, 'file writes (Folio stores nothing)'],
];
// Statements only (anchored at line start), so a word "from" inside a string or comment never counts.
const SPEC = /^\s*(?:import|export)\b[^;]*?\bfrom\s*(['"])([^'"]+)\1|\bimport\s*\(\s*(['"])([^'"]+)\3\s*\)|^\s*import\s*(['"])([^'"]+)\5/gm;
const pkgName = (s) => (s.startsWith('@') ? s.split('/').slice(0, 2).join('/') : s.split('/')[0]);
const toPosix = (p) => p.split(path.sep).join('/');

const files = new Map();
const libraries = new Set();
const queue = [ENTRY];
while (queue.length) {
  const rel = queue.shift();
  if (files.has(rel)) continue;
  const abs = path.join(root, rel);
  if (!existsSync(abs)) fail(`${rel} does not exist`);
  const src = readFileSync(abs, 'utf8');
  for (const [re, what] of FORBIDDEN) if (re.test(src)) fail(`${rel} uses ${what}, which the er-server contract forbids in a module`);
  for (const m of src.matchAll(SPEC)) {
    const spec = m[2] ?? m[4] ?? m[6];
    if (BLOCKED[spec]) fail(`${rel} imports ${spec}: ${BLOCKED[spec]}`);
    if (spec.startsWith('.')) {
      if (!/\.ts$/.test(spec)) fail(`${rel}: import "${spec}" needs an explicit .ts extension (Node resolves files exactly)`);
      const target = toPosix(path.normalize(path.join(path.dirname(rel), spec)));
      if (target.startsWith('test/') || target.startsWith('src/')) fail(`${rel} imports ${target}: tests and the app never ship to er-server`);
      if (NEVER_SHIP.includes(target)) fail(`${rel} imports ${target}: dev-only`);
      queue.push(target);
    } else if (!spec.startsWith('node:')) libraries.add(pkgName(spec));
  }
  files.set(rel, src);
}

const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const dependencies = {};
for (const lib of [...libraries].sort()) {
  if (!pkg.dependencies?.[lib]) fail(`the module imports ${lib}, which is not in package.json dependencies`);
  const version = lock.packages?.[`node_modules/${lib}`]?.version;
  if (!version) fail(`no locked version of ${lib} in package-lock.json`);
  dependencies[lib] = version;
}

rmSync(out, { recursive: true, force: true });
for (const [rel, src] of files) {
  const dest = path.join(out, rel);
  mkdirSync(path.dirname(dest), { recursive: true });
  writeFileSync(dest, src);
}
writeFileSync(path.join(out, 'er-module.json'), `${JSON.stringify({ id: 'folio', entry: ENTRY }, null, 2)}\n`);
writeFileSync(
  path.join(out, 'package.json'),
  `${JSON.stringify(
    {
      name: 'er-module-folio',
      private: true,
      version: pkg.version,
      type: 'module',
      description: 'Folio server module for er-server (packed from er-folio by scripts/er-pack.mjs)',
      engines: { node: '>=24' },
      dependencies,
    },
    null,
    2,
  )}\n`,
);
const bytes = [...files.keys()].reduce((n, rel) => n + statSync(path.join(out, rel)).size, 0);
console.log(
  `[er:pack] er-pack/: ${files.size} .ts files (${Math.round(bytes / 1024)} KB) · libraries ${Object.entries(dependencies).map(([k, v]) => `${k}@${v}`).join(', ') || 'none'} · folio ${pkg.version}`,
);
