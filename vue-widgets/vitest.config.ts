import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: [
      { find: /^@\//, replacement: resolve(__dirname, './src') + '/' },
      // ComfyUI's own scripts only exist when served; point main.ts at the doubles
      { find: /^(\.\.\/)+scripts\/(app|api)\.js$/, replacement: resolve(__dirname, '../scripts/$2.js') }
    ]
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'json'],
      reportsDirectory: './coverage',
      include: ['src/**/*.ts', 'src/**/*.vue'],
      exclude: ['src/main.ts', 'src/vite-env.d.ts']
    }
  }
})
