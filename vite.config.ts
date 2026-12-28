import path from 'node:path'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const host = process.env.TAURI_DEV_HOST

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react(), tailwindcss()],
  define: {
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version),
  },
  build: {
    // Avoid downloading every split page chunk before the first screen is painted.
    modulePreload: {
      resolveDependencies: () => [],
    },
    rolldownOptions: {
      output: {
        // Preserve initialization order across circular imports in split vendor modules.
        strictExecutionOrder: true,
        codeSplitting: {
          // Split each entry's static dependencies separately so the editor and terminal stay lazy.
          groups: [
            { name: 'app', test: /src[\\/]main\.tsx$/, maxSize: 900_000 },
            { name: 'editor', test: /[\\/]monaco-editor\.tsx$/, maxSize: 1_000_000 },
            { name: 'terminal', test: /[\\/]terminal\.tsx$/, maxSize: 450_000 },
          ],
        },
      },
    },
  },
  resolve: {
    alias: [
      { find: '@', replacement: path.resolve(import.meta.dirname, './src') },
      { find: /^cn$/, replacement: path.resolve(import.meta.dirname, './src/shared/lib/cn.ts') },
    ],
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ['**/src-tauri/**'],
    },
  },
  test: {
    environment: 'jsdom',
    // The ligatures package ships only its ESM entry, while Vitest resolves main by default.
    alias: [
      { find: '@xterm/addon-ligatures', replacement: '@xterm/addon-ligatures/lib/addon-ligatures.mjs' },
      { find: /^cn$/, replacement: path.resolve(import.meta.dirname, './src/shared/lib/cn.ts') },
    ],
    globals: false,
    setupFiles: ['./src/test-setup.ts'],
  },
}))
