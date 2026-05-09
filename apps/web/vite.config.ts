import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

function getPackageName(id: string) {
  const normalizedId = id.replace(/\\/g, '/')
  const nodeModulesMarker = '/node_modules/'
  const markerIndex = normalizedId.lastIndexOf(nodeModulesMarker)

  if (markerIndex === -1) {
    return null
  }

  const modulePath = normalizedId.slice(markerIndex + nodeModulesMarker.length)
  const segments = modulePath.split('/')

  if (segments[0]?.startsWith('@')) {
    return segments.length >= 2 ? `${segments[0]}/${segments[1]}` : segments[0]
  }

  return segments[0] ?? null
}

function sanitizeChunkName(packageName: string) {
  return packageName.replace(/^@/, '').replace(/[\/]/g, '-')
}

function getAntdSegment(id: string) {
  const match = id.replace(/\\/g, '/').match(/node_modules\/antd\/(?:es|lib)\/([^/]+)/)
  return match?.[1] ?? 'core'
}

function manualChunks(id: string) {
  if (!id.includes('node_modules')) {
    return undefined
  }

  const packageName = getPackageName(id)
  if (!packageName) {
    return undefined
  }

  if (packageName === 'xlsx') {
    return 'xlsx'
  }

  if (packageName === 'react-router' || packageName === 'react-router-dom' || packageName === '@remix-run/router') {
    return 'router-vendor'
  }

  if (packageName === 'react' || packageName === 'react-dom' || packageName === 'scheduler') {
    return 'react-vendor'
  }

  if (packageName === 'axios') {
    return 'http-vendor'
  }

  if (packageName === 'dayjs') {
    return 'date-vendor'
  }

  if (packageName === 'antd') {
    const segment = getAntdSegment(id)
    if (segment === 'table') {
      return `vendor-antd-${sanitizeChunkName(segment)}`
    }

    return 'vendor-antd'
  }

  if (
    packageName.startsWith('@ant-design/') ||
    packageName.startsWith('@rc-component/') ||
    packageName.startsWith('rc-') ||
    packageName === '@babel/runtime' ||
    packageName === 'classnames' ||
    packageName === 'copy-to-clipboard' ||
    packageName === 'react-is' ||
    packageName === 'resize-observer-polyfill' ||
    packageName === 'scroll-into-view-if-needed' ||
    packageName === 'compute-scroll-into-view' ||
    packageName === 'throttle-debounce'
  ) {
    return `vendor-${sanitizeChunkName(packageName)}`
  }

  return 'vendor-misc'
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const showroomLegacyPath = env.VITE_SHOWROOM_LEGACY_PATH || '/showroom-legacy'
  const showroomLegacyApiPath = env.VITE_SHOWROOM_LEGACY_API_PATH || '/showroom-legacy-api'
  const showroomLegacyTarget = env.VITE_SHOWROOM_LEGACY_PROXY_TARGET || 'http://127.0.0.1:5190'
  const showroomLegacyApiTarget = env.VITE_SHOWROOM_LEGACY_API_PROXY_TARGET || 'http://127.0.0.1:4305'
  const enableShowroomLegacyProxy = env.VITE_ENABLE_SHOWROOM_LEGACY_PROXY !== 'false'
  const proxy: Record<string, any> = {
    '/api': {
      target: env.VITE_DEV_API_PROXY_TARGET || 'http://127.0.0.1:4310',
      changeOrigin: true
    },
    [showroomLegacyApiPath]: {
      target: showroomLegacyApiTarget,
      changeOrigin: true,
      rewrite: (path: string) => path.replace(new RegExp(`^${showroomLegacyApiPath}`), '') || '/'
    }
  }

  if (enableShowroomLegacyProxy) {
    proxy[showroomLegacyPath] = {
      target: showroomLegacyTarget,
      changeOrigin: true
    }
  }

  return {
    plugins: [react()],
    test: {
      environment: 'jsdom',
      setupFiles: './src/test/setup.ts',
      css: true,
      globals: true
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks
        }
      }
    },
    server: {
      host: '0.0.0.0',
      port: 5173,
      strictPort: true,
      proxy
    },
    preview: {
      host: '0.0.0.0',
      port: 5173,
      strictPort: true,
      proxy
    }
  }
})
