import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// /pass → Pass API, /cloud → VaultSpec Cloud, so the browser talks to one origin in development.
const PASS = process.env.PASS_API_TARGET ?? 'https://pass-api.vaultspec.in'
const CLOUD = process.env.CLOUD_API_TARGET ?? 'https://api.vaultspec.in'

/** In development, what Caddy does on pass.vaultspec.me: the app's own paths serve the app. */
const appPaths: Plugin = {
  name: 'app-paths',
  configureServer(server) {
    server.middlewares.use((req, _, next) => {
      if (/^\/(admin|start|join)\/?(\?|$)/.test(req.url ?? '')) req.url = '/app/index.html'
      if (/^\/s\//.test(req.url ?? '')) req.url = '/share/index.html'
      next()
    })
  },
}

export default defineConfig({
  plugins: [react(), appPaths],
  server: {
    port: 5173,
    proxy: {
      '/pass': { target: PASS, changeOrigin: true, rewrite: (p) => p.replace(/^\/pass/, '') },
      '/cloud': { target: CLOUD, changeOrigin: true, rewrite: (p) => p.replace(/^\/cloud/, '/v1') },
      '/account-api': { target: CLOUD, changeOrigin: true, rewrite: (p) => p.replace(/^\/account-api/, '') },
    },
  },
  preview: {
    port: 4173,
    proxy: {
      '/pass': { target: PASS, changeOrigin: true, rewrite: (p) => p.replace(/^\/pass/, '') },
      '/cloud': { target: CLOUD, changeOrigin: true, rewrite: (p) => p.replace(/^\/cloud/, '/v1') },
      '/account-api': { target: CLOUD, changeOrigin: true, rewrite: (p) => p.replace(/^\/account-api/, '') },
    },
  },
  // vaultspec.me serves the company page (/), the Pass and Authenticator pages (/pass/, /authenticator/), the privacy policy (/privacy/) and the docs (/docs/).
  // The web app is app/index.html, which Caddy serves at the root of pass.vaultspec.me.
  build: {
    rollupOptions: {
      input: {
        home: 'index.html', pass: 'pass/index.html', authenticator: 'authenticator/index.html', privacy: 'privacy/index.html',
        pricing: 'pricing/index.html', terms: 'terms/index.html', refunds: 'refunds/index.html', contact: 'contact/index.html',
        'delete-account': 'delete-account/index.html', app: 'app/index.html', share: 'share/index.html',
        docs: 'docs/index.html', docsSSH: 'docs/ssh/index.html', docsVSP: 'docs/vsp/index.html', docsMCP: 'docs/mcp/index.html',
      },
    },
  },
  worker: { format: 'es' },
  test: { environment: 'node' },
})
