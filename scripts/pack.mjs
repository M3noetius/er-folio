#!/usr/bin/env node
// `npm run pack`: a private .ehpk whose widget and phone page talk to the Folio module on er-server.
//  1. tests and type checks
//  2. builds with the relay URL and the app key (.env FOLIO_APP_KEY, never printed) baked in; the
//     build writes dist/widget/{manifest,layout}.json and the widget icon
//  3. .pack/app.json with the network whitelist: the one er-server origin, nothing else
//  4. evenhub pack (CLI 0.3.1, SDK floor from 0.0.16) → folio-<version>.ehpk
// FOLIO_SERVER=https://host/prefix overrides https://er-server.onrender.com/folio.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, args, env = {}) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
const say = (m) => console.log(`\x1b[33m[pack]\x1b[0m ${m}`);
const fail = (m) => {
  console.error(`\x1b[31m[pack]\x1b[0m ${m}`);
  process.exit(1);
};

const server = new URL((process.env.FOLIO_SERVER ?? 'https://er-server.onrender.com/folio').replace(/\/+$/, ''));
if (server.protocol !== 'https:') fail(`${server.origin} is not https: release packages need HTTPS`);
const envFile = path.join(root, '.env');
const appKey = existsSync(envFile) ? /^FOLIO_APP_KEY=(.+)$/m.exec(readFileSync(envFile, 'utf8'))?.[1]?.trim() : undefined;
if (!appKey) fail('FOLIO_APP_KEY missing: run npm run app-key');

const sdk = JSON.parse(readFileSync(path.join(root, 'node_modules/@evenrealities/even_hub_sdk/package.json'), 'utf8')).version;
const cli = JSON.parse(readFileSync(path.join(root, 'node_modules/@evenrealities/evenhub-cli/package.json'), 'utf8')).version;
const manifest = JSON.parse(readFileSync(path.join(root, 'app.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
if (manifest.version !== pkg.version) fail(`app.json ${manifest.version} ≠ package.json ${pkg.version}: bump both`);
manifest.permissions = [
  {
    name: 'network',
    desc: "Sends your read-only eToro keys, in the request body, through Folio's relay to eToro to show your portfolio. The relay keeps nothing.",
    whitelist: [server.origin],
  },
];

say('tests + type checks');
run('npx', ['vitest', 'run', '--reporter=dot']);
run('npx', ['tsc', '--noEmit']);
run('npx', ['tsc', '--noEmit', '-p', 'tsconfig.server.json']);
const dist = path.join(root, '.pack', 'dist');
say(`build (SDK ${sdk}, CLI ${cli}) → widget endpoint ${server.href}/widget`);
run('npx', ['vite', 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'warn'], { FOLIO_SERVER: server.href, FOLIO_APP_KEY: appKey });
for (const f of ['widget/manifest.json', 'widget/layout.json', 'widget/icon.png', 'index.html']) if (!existsSync(path.join(dist, f))) fail(`${f} missing from the build`);
const wm = JSON.parse(readFileSync(path.join(dist, 'widget/manifest.json'), 'utf8'));
if (wm.data.request.method !== 'POST' || wm.data.endpoint.includes('?') || wm.data.request.query) fail('widget request must be a POST with the keys in the body, never in the URL');
mkdirSync(path.join(root, '.pack'), { recursive: true });
writeFileSync(path.join(root, '.pack', 'app.json'), `${JSON.stringify(manifest, null, 2)}\n`);
const out = `folio-${manifest.version}.ehpk`;
run('npx', ['evenhub', 'pack', '.pack/app.json', '.pack/dist', '-o', out, '--sdk-ver', sdk]);
say(`${out} (${(statSync(path.join(root, out)).size / 1024).toFixed(0)} KB) · ${manifest.package_id} v${manifest.version} · ${server.href}`);
say('first time:');
console.log(`  npx evenhub create ${out} --package-id ${manifest.package_id} --name "Folio" --tagline "Your portfolio on the Dashboard, for eToro accounts" --icon icon.png`);
say('later versions: bump "version" in app.json and package.json, npm run pack, then');
console.log(`  npx evenhub upload ${out} --package-id ${manifest.package_id} -m "what changed"`);
console.log(`  npx evenhub promote <version> --package-id ${manifest.package_id} --to beta`);
