import type { Server } from 'node:http'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import { attachHub } from './server/hub.ts'

const port = Number(process.env.PORT ?? 4600)

/** The AI's hands reach the page through the server it came from, during development too. */
const hands: Plugin = {
  name: 'guraph-hands',
  configureServer: ({ httpServer }) => void (httpServer && attachHub(httpServer as Server)),
  configurePreviewServer: ({ httpServer }) => void attachHub(httpServer as Server),
}

export default defineConfig({
  plugins: [hands],
  // Relative base so the built bundle also opens from the bundled Node server or a desktop shell.
  base: './',
  server: { host: '127.0.0.1', port, strictPort: true },
  preview: { host: '127.0.0.1', port, strictPort: true },
  worker: { format: 'es' },
  build: { target: 'es2023', chunkSizeWarningLimit: 2000 },
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['.claude/**', 'node_modules/**'],
    // Many of these play real music to the end; on a busy machine the default five seconds fail them for being slow.
    testTimeout: 30_000,
  },
})
