import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'url';
import path from 'node:path';
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';
const dirname = typeof __dirname !== 'undefined' ? __dirname : path.dirname(fileURLToPath(import.meta.url));

// More info at: https://storybook.js.org/docs/next/writing-tests/integrations/vitest-addon
const __dirname = fileURLToPath(new URL('.', import.meta.url));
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
      thresholds: {
        // 전역(Global) 임계값 — 1단계 상향 (목표: 50% → 70%)
        lines: 30,
        statements: 30,
        functions: 25,
        branches: 15,
        // hooks (목표: 70%)
        'src/hooks/**': {
          lines: 40,
          functions: 40,
          branches: 25,
          statements: 40
        },
        // firestore (목표: 80%)
        'src/lib/firestore/**': {
          lines: 50,
          functions: 50,
          branches: 35,
          statements: 50
        }
      },
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/__tests__/**', 'src/types/**', 'src/main.tsx', 'src/sw.ts', 'src/vite-env.d.ts', 'src/components/common/UpdatePrompt.tsx', 'src/components/common/InstallPrompt.tsx', 'src/components/common/IOSInstallPrompt.tsx']
    },
    projects: [{
      extends: true,
      test: {
        environment: 'jsdom',
        globals: true,
        setupFiles: ['./src/__tests__/setup.ts'],
        exclude: ['**/node_modules/**', '**/e2e/**', '**/functions/**', 'tests/firestore-rules/**']
      }
    }, {
      extends: true,
      plugins: [
      // The plugin will run tests for the stories defined in your Storybook config
      // See options at: https://storybook.js.org/docs/next/writing-tests/integrations/vitest-addon#storybooktest
      storybookTest({
        configDir: path.join(dirname, '.storybook')
      })],
      test: {
        name: 'storybook',
        browser: {
          enabled: true,
          headless: true,
          provider: playwright({}),
          instances: [{
            browser: 'chromium'
          }]
        }
      }
    }]
  }
});