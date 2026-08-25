import { defineConfig } from 'vite';
import { CAPTION_STYLE } from './shared/captions/style';
import react from '@vitejs/plugin-react';
import electron from 'vite-plugin-electron/simple';
import { builtinModules } from 'node:module';
import path from 'node:path';

// Set THREELANE_WEB_ONLY=1 to run the renderer in a plain browser (no Electron).
// Useful for iterating on the recorder/editor UI before packaging.
// (SNAPSCREEN_WEB_ONLY is still honoured for a grace period so existing
// shells/scripts don't break after the rename.)
const webOnly =
  process.env.THREELANE_WEB_ONLY === '1' || process.env.SNAPSCREEN_WEB_ONLY === '1';

// The `shared/` directory is compiled into BOTH halves of the app — the
// renderer bundle and the main-process bundle. Neither `@` nor `@shared`
// resolves without being restated inside the nested electron builds:
// vite-plugin-electron gives each entry its own vite config rather than
// inheriting the outer one.
const alias = {
  '@': path.resolve(__dirname, 'src'),
  '@shared': path.resolve(__dirname, 'shared'),
};
const aliasPrefixes = Object.keys(alias);
function isAliased(id: string): boolean {
  return aliasPrefixes.some((p) => id === p || id.startsWith(`${p}/`));
}

// Anything in node_modules should be loaded by Node at runtime — never
// bundled into main.js. This avoids rollup tripping on optional native
// deps like ws's `bufferutil` / `utf-8-validate`.
const nodeBuiltins = [
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
];
function isNodeModule(id: string): boolean {
  // '.' + '/' = relative/absolute. Everything else is a bare import → external.
  return !id.startsWith('.') && !path.isAbsolute(id);
}
// rollup consults `external` with the raw specifier, before the alias plugin
// gets a chance to rewrite it — so aliased ids must be exempted here or they
// are externalised and `require('@shared/...')` survives into the bundle.
const electronExternal = (id: string): boolean =>
  !isAliased(id) && (id === 'electron' || nodeBuiltins.includes(id) || isNodeModule(id));

export default defineConfig({
  resolve: { alias },
  plugins: [
    react(),
    ...(webOnly
      ? []
      : [
          electron({
            main: {
              entry: 'electron/main.ts',
              vite: {
                resolve: { alias },
                build: {
                  outDir: 'dist-electron',
                  rollupOptions: { external: electronExternal },
                },
              },
            },
            preload: {
              input: path.join(__dirname, 'electron/preload.ts'),
              vite: {
                resolve: { alias },
                build: {
                  outDir: 'dist-electron',
                  rollupOptions: { external: electronExternal },
                },
              },
            },
            renderer: {},
          }),
        ]),
  ],
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // The caption renderer needs the bundled face's *bytes*, not just a
    // URL: it measures advance widths so the caption box matches the one
    // the exporter burns in. The packaged app is served from file://,
    // where Chromium refuses to fetch a file:// URL, so the only form the
    // renderer can actually read is a data URI. Inlining is forced for
    // this one file and left at the default for everything else — Vite 5
    // has no per-import `?inline`, that arrived in 6.
    assetsInlineLimit: (filePath: string) =>
      filePath.endsWith(CAPTION_STYLE.fontFile) ? true : undefined,
  },
});
