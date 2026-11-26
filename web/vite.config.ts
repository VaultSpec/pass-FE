import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// /pass → Pass API, /cloud → VaultSpec Cloud, so the browser talks to one origin in development.
const PASS = process.env.PASS_API_TARGET ?? 'https://pass-api.vaultspec.in'
const CLOUD = process.env.CLOUD_API_TARGET ?? 'https://api.vaultspec.in'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/pass': { target: PASS, changeOrigin: true, rewrite: (p) => p.replace(/^\/pass/, '') },
      '/cloud': { target: CLOUD, changeOrigin: true, rewrite: (p) => p.replace(/^\/cloud/, '/v1') },
    },
  },
  preview: {
    port: 4173,
    proxy: {
      '/pass': { target: PASS, changeOrigin: true, rewrite: (p) => p.replace(/^\/pass/, '') },
      '/cloud': { target: CLOUD, changeOrigin: true, rewrite: (p) => p.replace(/^\/cloud/, '/v1') },
    },
  },
  // Two pages: the landing page at / and the web app at /app/
  build: { rollupOptions: { input: { landing: 'index.html', app: 'app/index.html' } } },
  worker: { format: 'es' },
  test: { environment: 'node' },
})
