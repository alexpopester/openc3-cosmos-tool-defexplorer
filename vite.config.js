import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import pkg from './package.json' with { type: 'json' }
import { devServerPlugin } from '@openc3/js-common/viteDevServerPlugin'

// Production / COSMOS dev-server build, from the COSMOS 7.6 tool_vue generator template.
const DEFAULT_EXTENSIONS = ['.mjs', '.js', '.ts', '.jsx', '.tsx', '.json']

export default defineConfig((options) => {
  return {
    build: {
      outDir: 'tools/defexplorer',
      emptyOutDir: true,
      rollupOptions: {
        input: 'src/main.js',
        output: {
          format: 'systemjs',
          hashCharacters: 'hex',
          entryFileNames: '[name].js',
          chunkFileNames: '[name]-[hash:20].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
        external: ['single-spa', 'vue', 'pinia', 'vue-router', 'vuetify'],
        preserveEntrySignatures: 'strict',
      },
    },
    worker: {
      format: 'iife',
    },
    server: {
      port: 2999,
    },
    plugins: [vue(), devServerPlugin(options)],
    resolve: {
      alias: {
        '@': resolve(__dirname, './src'),
      },
      extensions: [...DEFAULT_EXTENSIONS, '.vue'],
      dedupe: ['single-spa', 'vue', 'vuetify', 'vue-router', 'pinia'],
    },
    define: {
      __TOOL_VERSION__: JSON.stringify(pkg.version),
      __BASE_URL__: JSON.stringify('/tools/defexplorer'),
    },
    optimizeDeps: {
      entries: [],
    },
  }
})
