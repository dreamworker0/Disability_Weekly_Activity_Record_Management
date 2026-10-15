import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

const isCI = !!process.env.CI;

// 클라우드 개발 컨테이너(Claude Code on the web)에는 Chromium 이 이미지에 프리설치돼 있지만
// 빌드 번호가 프로젝트가 고정한 @playwright/test 버전의 기대값과 달라 기본 탐색 경로에서
// 브라우저를 못 찾는다. 그 환경에서는 재다운로드(`npx playwright install`)가 금지돼 있으므로
// 프리설치 바이너리를 직접 가리킨다. 로컬(Windows/macOS)·GitHub Actions 에는 이 경로가
// 없으므로 기존 동작(각자 설치한 브라우저 사용)이 그대로 유지된다.
const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium';
const launchOptions = existsSync(PREINSTALLED_CHROMIUM)
    ? { executablePath: PREINSTALLED_CHROMIUM }
    : undefined;

export default defineConfig({
    testDir: './e2e',
    // 에뮬레이터·영상 녹화 스위트는 각자 별도 구성(playwright.emulator.config.ts·playwright.video.config.ts)으로만 실행
    testIgnore: ['**/emulator/**', '**/video/**'],
    timeout: 30000,
    retries: isCI ? 2 : 1,
    use: {
        baseURL: isCI ? 'http://localhost:4173' : 'http://localhost:5173',
        headless: true,
        screenshot: 'only-on-failure',
        ...(launchOptions ? { launchOptions } : {}),
    },
    webServer: {
        command: isCI ? 'npx vite preview --port 4173' : 'npm run dev',
        port: isCI ? 4173 : 5173,
        reuseExistingServer: !isCI,
        // E2E mock auth(useAuth.tsx)는 VITE_E2E_MOCK=true 빌드에서만 활성화.
        // 로컬은 dev 서버가 이 env 를 읽고, CI 는 빌드 단계(ci.yml)에서 주입한다.
        // 배포 빌드에는 이 플래그가 없어 mock 경로가 번들에서 제거된다.
        env: { VITE_E2E_MOCK: 'true' },
    },
});
