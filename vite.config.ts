import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { layoutJson, manifestJson } from './core/manifest.ts';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// Folio's ports in the shared workspace: app 5218, local server 8804, simulator automation 9946.
export const DEV_PORT = 5218;

/** widget/manifest.json, layout.json and icon.png: served in dev, emitted into dist/widget/ on build. */
function widgetFiles(server: string, appKey: string): Plugin {
  const files = (): Record<string, string | Buffer> => ({
    'widget/manifest.json': `${JSON.stringify(manifestJson(`${server}/widget`, appKey), null, 2)}\n`,
    'widget/layout.json': `${JSON.stringify(layoutJson(), null, 2)}\n`,
    'widget/icon.png': readFileSync(new URL('./icon.png', import.meta.url)),
  });
  return {
    name: 'folio-widget-files',
    configureServer(s) {
      s.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0]!.replace(/^\//, '');
        const f = files()[path];
        if (f === undefined) return next();
        res.setHeader('content-type', path.endsWith('.png') ? 'image/png' : 'application/json');
        res.setHeader('cache-control', 'no-store');
        res.end(f);
      });
    },
    generateBundle() {
      for (const [fileName, source] of Object.entries(files())) this.emitFile({ type: 'asset', fileName, source });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'FOLIO_');
  const server = (process.env.FOLIO_SERVER ?? env.FOLIO_SERVER ?? 'https://er-server.onrender.com/folio').replace(/\/+$/, '');
  const appKey = process.env.FOLIO_APP_KEY ?? env.FOLIO_APP_KEY ?? '';
  if (!appKey) console.warn('[folio] FOLIO_APP_KEY is not set (npm run app-key): the relay will refuse this build');
  return {
    base: './',
    define: {
      __APP_VERSION__: JSON.stringify(version),
      __FOLIO_SERVER__: JSON.stringify(server),
      __FOLIO_APP_KEY__: JSON.stringify(appKey),
    },
    plugins: [widgetFiles(server, appKey)],
    server: { host: true, port: DEV_PORT, strictPort: true },
    preview: { host: true, port: DEV_PORT, strictPort: true },
    build: { target: 'es2022' },
  };
});
