import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'url';


// More info at: https://storybook.js.org/docs/next/writing-tests/integrations/vitest-addon
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'json', 'lcov'],
      // 임계값은 "실측 커버리지 바로 아래"로 유지하는 래칫(ratchet) 방식이다.
      // 테스트를 추가해 실측이 오르면 임계값도 따라 올린다. 내리는 변경은 금지.
      // (2026-06-12 실측: 전역 L15.0/S15.0/F10.7/B13.8, hooks L17.4/F14.8/B21.5, firestore L25.6/F19.7/B39.4)
      thresholds: {
        // 전역(Global) 임계값
        lines: 14,
        statements: 14,
        functions: 10,
        branches: 13,
        // hooks
        'src/hooks/**': {
          lines: 16,
          functions: 14,
          branches: 20,
          statements: 16
        },
        // firestore
        'src/lib/firestore/**': {
          lines: 24,
          functions: 18,
          branches: 37,
          statements: 25
        }
      },
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/__tests__/**', 'src/types/**', 'src/main.tsx', 'src/sw.ts', 'src/vite-env.d.ts', 'src/components/common/UpdatePrompt.tsx', 'src/components/common/InstallPrompt.tsx', 'src/components/common/IOSInstallPrompt.tsx']
    },
    projects: [{
      extends: true,
      test: {
        pool: 'forks',
        environment: 'jsdom',
        globals: true,
        setupFiles: ['./src/__tests__/setup.ts'],
        exclude: ['**/node_modules/**', '**/e2e/**', '**/functions/**', 'tests/firestore-rules/**']
      }
    }]
  }
});