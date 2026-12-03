/*
 * Standalone dev harness: runs the tool outside COSMOS against the mock API in
 * dev/shims (demo fixtures, optional 100k-item stress target).
 *   pnpm dev          -> http://localhost:5173/tools/defexplorer/
 * The production code in src/ is unchanged; only the @openc3/* imports are
 * swapped for shims via aliases.
 */
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import pkg from './package.json' with { type: 'json' }

// COSMOS's proxy treats any /tools path ending in ".xyz" as a file. Definition
// links that end that way get a 404, so the harness does the same.
const cosmosFileRule = {
  name: 'cosmos-file-rule',
  configureServer: (s) => void s.middlewares.use(dottedDeepLink404),
  configurePreviewServer: (s) => void s.middlewares.use(dottedDeepLink404),
}
function dottedDeepLink404(req, res, next) {
  const path = req.url.split('?')[0]
  if (/^\/tools\/defexplorer\/(cmd|tlm)\/.+\.[a-zA-Z0-9]+$/.test(path)) {
    res.statusCode = 404
    res.end('Not found')
  } else next()
}

export default defineConfig({
  root: resolve(__dirname, 'dev'),
  base: '/tools/defexplorer/',
  publicDir: false,
  plugins: [vue(), cosmosFileRule],
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
      '@openc3/js-common/services': resolve(
        __dirname,
        './dev/shims/js-common-services.js',
      ),
      '@openc3/js-common/utils': resolve(
        __dirname,
        './dev/shims/js-common-utils.js',
      ),
      '@openc3/vue-common/components': resolve(
        __dirname,
        './dev/shims/vue-common-components.js',
      ),
    },
    extensions: ['.mjs', '.js', '.json', '.vue'],
  },
  define: {
    __TOOL_VERSION__: JSON.stringify(pkg.version),
    __BASE_URL__: JSON.stringify('/tools/defexplorer'),
  },
  server: { port: 5173, fs: { allow: [resolve(__dirname)] } },
  preview: { port: 5173 },
  build: { outDir: resolve(__dirname, 'dist-standalone'), emptyOutDir: true },
  worker: { format: 'iife' },
})
