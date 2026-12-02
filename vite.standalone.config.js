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

export default defineConfig({
  root: resolve(__dirname, 'dev'),
  base: '/tools/defexplorer/',
  publicDir: false,
  plugins: [vue()],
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
    __BASE_URL__: JSON.stringify('/tools/defexplorer'),
  },
  server: { port: 5173, fs: { allow: [resolve(__dirname)] } },
  preview: { port: 5173 },
  build: { outDir: resolve(__dirname, 'dist-standalone'), emptyOutDir: true },
  worker: { format: 'iife' },
})
