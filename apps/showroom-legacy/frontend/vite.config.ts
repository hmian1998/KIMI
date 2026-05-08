import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(() => {
  const legacyBase = process.env.VITE_SHOWROOM_LEGACY_BASE || '/showroom-legacy/'
  const legacyApiPrefix = process.env.VITE_SHOWROOM_LEGACY_API_PATH || '/showroom-legacy-api'
  const legacyApiTarget = process.env.VITE_SHOWROOM_LEGACY_API_PROXY_TARGET || 'http://127.0.0.1:4305'
  const noStoreHeaders = {
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    'Pragma': 'no-cache',
    'Expires': '0',
    'Surrogate-Control': 'no-store',
  }

  return {
    base: legacyBase,
    plugins: [react()],
    server: {
      host: '0.0.0.0',
      headers: noStoreHeaders,
      proxy: {
        [legacyApiPrefix]: {
          target: legacyApiTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(new RegExp(`^${legacyApiPrefix}`), '') || '/',
        },
      },
    },
    preview: {
      host: '0.0.0.0',
      headers: noStoreHeaders,
      proxy: {
        [legacyApiPrefix]: {
          target: legacyApiTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(new RegExp(`^${legacyApiPrefix}`), '') || '/',
        },
      },
    },
  }
})
