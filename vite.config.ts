import { defineConfig } from 'vitest/config'

const port = Number(process.env.PORT ?? 4600)

export default defineConfig({
  // Relative base so the built bundle also opens from the bundled Node server or a desktop shell.
  base: './',
  server: { host: '127.0.0.1', port, strictPort: true },
  preview: { host: '127.0.0.1', port, strictPort: true },
  worker: { format: 'es' },
  build: { target: 'es2023', chunkSizeWarningLimit: 2000 },
  test: { include: ['test/**/*.test.ts'], exclude: ['.claude/**', 'node_modules/**'] },
})
