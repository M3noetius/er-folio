#!/usr/bin/env node
// npm run sim: builds Folio for the simulator against the local server, starts that server (:8804)
// with the fake eToro from fixtures/ (nothing leaves the machine) unless one is running, serves the
// build with vite preview on :5218 and opens the Even Hub simulator with the automation API on
// :9946. Ctrl+C or closing the simulator stops everything.
//
// Env: FOLIO_SKIP_BUILD=1 reuses .sim/dist.
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 5218;
const SERVER = Number(process.env.FOLIO_PORT ?? 8804);
const AUTOMATION = Number(process.env.FOLIO_AUTOMATION_PORT ?? 9946);
const require = createRequire(import.meta.url);
const simBin = path.join(path.dirname(require.resolve('@evenrealities/evenhub-simulator/package.json')), 'bin', 'index.js');
const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const outDir = path.join(root, '.sim', 'dist');
const say = (m) => console.log(`\x1b[32m[sim]\x1b[0m ${m}`);

const children = [];
const run = (cmd, args, opts = {}) => {
  const p = spawn(cmd, args, { cwd: root, stdio: 'inherit', ...opts });
  children.push(p);
  return p;
};
const stop = (code = 0) => {
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
  setTimeout(() => process.exit(code), 300);
};
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

const ok = async (url) => {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(800) })).ok;
  } catch {
    return false;
  }
};

if (process.env.FOLIO_SKIP_BUILD !== '1') {
  say('building → .sim/dist (relay: the local server)');
  const b = spawnSync(process.execPath, [vite, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, FOLIO_SERVER: `http://127.0.0.1:${SERVER}/folio` },
  });
  if (b.status !== 0) stop(b.status ?? 1);
}

if (await ok(`http://127.0.0.1:${SERVER}/folio/health`)) say(`server already on :${SERVER}, reusing it`);
else {
  say(`starting the local server on :${SERVER} (fake eToro from fixtures/)`);
  run(process.execPath, [path.join(root, 'server', 'main.ts')], { env: { ...process.env, FOLIO_PORT: String(SERVER), FOLIO_FAKE_ETORO: '1' } });
  for (let i = 0; i < 120 && !(await ok(`http://127.0.0.1:${SERVER}/folio/health`)); i++) await new Promise((r) => setTimeout(r, 250));
}

if (await ok(`http://localhost:${PORT}/`)) say(`something already serves :${PORT}, reusing it`);
else {
  run(process.execPath, [vite, 'preview', '--outDir', outDir, '--port', String(PORT), '--strictPort']);
  for (let i = 0; i < 60 && !(await ok(`http://localhost:${PORT}/`)); i++) await new Promise((r) => setTimeout(r, 250));
}

const url = `http://localhost:${PORT}/`;
say(`opening ${url} in the Even Hub simulator (automation API on :${AUTOMATION})`);
const sim = run(process.execPath, [simBin, url, '--automation-port', String(AUTOMATION)]);
sim.on('exit', (code) => {
  say(`simulator exited (${code}); stopping`);
  stop(0);
});
