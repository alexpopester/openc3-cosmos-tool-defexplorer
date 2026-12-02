import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
      '@openc3/js-common/services': resolve(
        __dirname,
        './dev/shims/js-common-services.js',
      ),
    },
  },
  test: {
    include: ['tests/unit/**/*.spec.js'],
    environment: 'node',
  },
})
