import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { visualizer } from 'rollup-plugin-visualizer'
import { ViteImageOptimizer } from 'vite-plugin-image-optimizer'
import { fileURLToPath } from 'url'

const __dirname = fileURLToPath(new URL('.', import.meta.url))

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  resolve: {
    alias: {
      '@': __dirname + 'src',
    },
  },
  optimizeDeps: {
    // 동적 import로만 로드되는 의존성은 dev 서버가 늦게 발견해 재최적화 + 전체 리로드를
    // 유발한다(E2E 병렬 실행 중 다른 테스트를 죽임). 시작 시점에 미리 번들한다.
    include: ['@sentry/react', 'browser-image-compression'],
  },
  plugins: [
    tailwindcss(),
    react(),
    ViteImageOptimizer({
      png: { quality: 80 },
      jpeg: { quality: 80 },
      webp: { lossless: true },
      svg: { multipass: true, plugins: [{ name: 'preset-default' }] },
    }),
    mode === 'analyze' && visualizer({
      filename: 'dist/bundle-analysis.html',
      open: false,
      gzipSize: true,
      brotliSize: true,
      template: 'treemap',
    }),
    VitePWA({
      // prompt: 새 버전은 사용자가 [새로고침]을 눌러야 적용된다(UpdatePrompt). autoUpdate 는 injectManifest
      // 커스텀 SW(src/sw.ts)가 스스로 skipWaiting 하지 않아 실제로는 아무것도 적용하지 못했고,
      // 바로 활성화하게 바꾸면 작성 중에 새로고침된다 — 활동기록 입력 유실.
      registerType: 'prompt',
      // includeAssets 금지: 아래 globPatterns(svg·png 포함)가 같은 파일을 이미 프리캐시한다.
      // 둘 다 쓰면 이미지 최적화 플러그인이 dist 파일을 재작성할 때 같은 URL이 서로 다른
      // 리비전으로 이중 등록되어 SW가 add-to-cache-list-conflicting-entries로 죽는다 (2026-06-12 장애).
      manifest: false, // public/manifest.json 직접 사용
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,webp}'],
        // 특정 라우트/액션에서만 쓰는 무거운 청크는 precache에서 제외하고 sw.ts에서 런타임 캐싱한다.
        // (초기 SW 설치 시 ~2MB 가량의 불필요한 선다운로드 제거 — 모바일/종량제 최적화)
        globIgnores: [
          '**/excel-*.js',
          '**/recharts-*.js',
          '**/xlsx-*.js',
          '**/image-*.js',
          // 바우처 업로드 화면에서만 쓰는 파서 워커(VoucherUploadModal 한 곳).
          // 프리캐시에 있으면 모든 사용자가 설치 시 받는다 — 아래 sw.ts 런타임 라우트가
          // 'worker' destination 을 함께 매칭하므로 첫 사용 시 받아 캐시한다.
          '**/voucherParser.worker-*.js',
        ],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
      },
    }),
  ],
  // 워커를 ES 모듈로 빌드해 메인 번들과 청크를 **공유**하게 한다.
  // 기본값(iife)은 워커가 쓰는 의존성을 워커 파일 안에 통째로 인라인한다 —
  // `@e965/xlsx` 가 메인 `xlsx-*.js` 와 `voucherParser.worker-*.js` 안에 **두 번** 실려 있었다.
  worker: { format: 'es' },
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    },
    proxy: {
      '/api/holiday': {
        target: 'http://127.0.0.1:5001/disability-record-app/asia-northeast3/holidayProxy',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/holiday/, ''),
      },
    },
  },
  build: {
    commonjsOptions: {
      include: [/node_modules/],
    },
    reportCompressedSize: true,
    chunkSizeWarningLimit: 500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('firebase/app') || id.includes('firebase/auth')) {
            return 'firebase-auth';
          }
          if (id.includes('firebase/firestore') || id.includes('firebase/storage')) {
            return 'firebase-db';
          }
          if (id.includes('firebase/messaging')) {
            return 'firebase-messaging';
          }
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/react-router-dom/') || id.includes('node_modules/@remix-run/')) {
            return 'react-vendor';
          }
          if (id.includes('lucide-react') || id.includes('zustand') || id.includes('react-helmet-async')) {
            return 'ui-vendor';
          }
          if (id.includes('xlsx')) {
            return 'xlsx';
          }
          if (id.includes('@sentry/react') || id.includes('@sentry/core') || id.includes('@sentry/utils') || id.includes('@sentry/browser')) {
            return 'sentry';
          }
          if (id.includes('date-fns')) {
            return 'date-fns';
          }
          if (id.includes('recharts')) {
            return 'recharts';
          }
          if (id.includes('exceljs') || id.includes('file-saver')) {
            return 'excel';
          }
          if (id.includes('browser-image-compression')) {
            return 'image';
          }
          if (id.includes('zod')) {
            return 'zod';
          }
        },
      },
    },
  },
}))
