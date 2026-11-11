import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'url';


export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // vite-plugin-pwa 가 빌드 때 만드는 가상 모듈 — 테스트에는 그 플러그인이 없어 경로를 못 찾는다.
      // 테스트는 vi.mock('virtual:pwa-register', …) 로 동작을 바꿔 끼운다(UpdatePrompt.test).
      'virtual:pwa-register': fileURLToPath(new URL('./src/__tests__/stubs/pwaRegister.ts', import.meta.url)),
    }
  },
  test: {
    pool: 'threads',
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/__tests__/setup.ts'],
    // .claude/worktrees/* 는 다른 세션의 작업 트리(다른 브랜치 사본)다 — 포함하면 `vitest related`(pre-commit)가
    // 그 사본의 테스트까지 돌려 무관한 실패로 커밋이 막힌다(eslint 도 .claude 를 무시한다).
    exclude: ['**/node_modules/**', '**/e2e/**', '**/functions/**', 'tests/firestore-rules/**', '**/.claude/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'json', 'lcov'],
      // 임계값은 "실측 커버리지 바로 아래"로 유지하는 래칫(ratchet) 방식이다.
      // 테스트를 추가해 실측이 오르면 임계값도 따라 올린다. 내리는 변경은 금지.
      // (2026-07-11 실측: 전역 L19.53/S19.61/F13.49/B16.58 — analytics·saveVoucherRows·결제 테스트 추가분 반영)
      // (2026-09-02 실측: 전역 L29.72/S29.58/F22.81/B24.15 · hooks L29.04/S28.81/F26.83/B29.57 · firestore L47.54/S47.50/F39.52/B56.26)
      // (2026-09-05 실측: 전역 L31.37/S31.19/F24.44/B25.56 · hooks L29.69/S29.46/F27.88/B30.19 · firestore L52.51/S52.55/F44.98/B60.37)
      //   ↑ 활동기록 조회·구독·쓰기, 기록지 엑셀 테스트 추가분. firestore 가 크게 오른 것은
      //     조회 9개·구독 수명주기·배치 경계를 한꺼번에 덮었기 때문이다.
      //   ⚠️ hooks 분기 여유가 0.19%p 로 얇다 — 훅에 코드를 크게 더하면 테스트를 함께 붙여야
      //      게이트를 통과한다. (그게 래칫의 의도다)
      thresholds: {
        // 전역(Global) 임계값
        lines: 31,
        statements: 31,
        functions: 24,
        branches: 25,
        // hooks
        'src/hooks/**': {
          lines: 29,
          functions: 27,
          branches: 30,
          statements: 29
        },
        // firestore
        'src/lib/firestore/**': {
          lines: 52,
          functions: 44,
          branches: 60,
          statements: 52
        }
      },
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/__tests__/**', 'src/types/**', 'src/main.tsx', 'src/sw.ts', 'src/vite-env.d.ts', 'src/components/common/UpdatePrompt.tsx', 'src/components/common/InstallPrompt.tsx', 'src/components/common/IOSInstallPrompt.tsx']
    }
  }
});
