import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'url';


export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  test: {
    pool: 'threads',
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/__tests__/setup.ts'],
    exclude: ['**/node_modules/**', '**/e2e/**', '**/functions/**', 'tests/firestore-rules/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'json', 'lcov'],
      // 임계값은 "실측 커버리지 바로 아래"로 유지하는 래칫(ratchet) 방식이다.
      // 테스트를 추가해 실측이 오르면 임계값도 따라 올린다. 내리는 변경은 금지.
      // (2026-07-11 실측: 전역 L19.53/S19.61/F13.49/B16.58 — analytics·saveVoucherRows·결제 테스트 추가분 반영)
      // (2026-09-02 실측: 전역 L29.72/S29.58/F22.81/B24.15 · hooks L29.04/S28.81/F26.83/B29.57 · firestore L47.54/S47.50/F39.52/B56.26)
      thresholds: {
        // 전역(Global) 임계값
        lines: 29,
        statements: 29,
        functions: 22,
        branches: 24,
        // hooks
        'src/hooks/**': {
          lines: 28,
          functions: 26,
          branches: 29,
          statements: 28
        },
        // firestore
        'src/lib/firestore/**': {
          lines: 47,
          functions: 39,
          branches: 56,
          statements: 47
        }
      },
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/__tests__/**', 'src/types/**', 'src/main.tsx', 'src/sw.ts', 'src/vite-env.d.ts', 'src/components/common/UpdatePrompt.tsx', 'src/components/common/InstallPrompt.tsx', 'src/components/common/IOSInstallPrompt.tsx']
    }
  }
});
