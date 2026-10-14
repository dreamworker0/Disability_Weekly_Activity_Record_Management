import { defineConfig } from '@playwright/test';
import { VIDEO_DEV_SERVER_PORT, VIDEO_PROJECT_ID } from './e2e/video/constants';

// 소개 영상 촬영용 구성 — 테스트가 아니라 실제 앱 화면을 장면별로 녹화한다.
// 실행: npm run video:record  (firebase emulators:exec 가 에뮬레이터 수명주기를 관리)
// 특정 장면만: npm run video:record -- -g S9
//
// 테스트용 에뮬레이터 구성(playwright.emulator.config.ts)과 분리한 이유:
//  - 장면이 앞 장면의 결과를 이어받으므로 한 워커에서 순서대로 돌아야 한다
//  - 녹화(비디오·프레임)와 느린 조작 때문에 시간 제한이 훨씬 길다
//  - 시드가 다르다 (가상 기관 1곳, 이용자 20명, 두 달치 계획·기록·결제)
export default defineConfig({
    testDir: './e2e/video',
    testMatch: 'record.spec.ts',
    outputDir: './e2e/video/output/playwright',
    timeout: 240_000,
    retries: 0,
    workers: 1,
    fullyParallel: false,
    reporter: [['list']],
    globalSetup: './e2e/video/global-setup.ts',
    use: {
        baseURL: `http://localhost:${VIDEO_DEV_SERVER_PORT}`,
        headless: true,
        locale: 'ko-KR',
        timezoneId: 'Asia/Seoul',
        colorScheme: 'light',
        // 미리보기용 webm. 편집 소스는 recorder.ts 가 남기는 프레임 시퀀스·스틸을 쓴다.
        video: 'on',
        actionTimeout: 20_000,
    },
    webServer: {
        command: `npx vite --port ${VIDEO_DEV_SERVER_PORT} --strictPort`,
        port: VIDEO_DEV_SERVER_PORT,
        reuseExistingServer: false,
        env: {
            VITE_USE_EMULATORS: 'true',
            // demo-* 프로젝트로 덮어써 운영 백엔드 접근을 원천 차단
            VITE_FIREBASE_PROJECT_ID: VIDEO_PROJECT_ID,
            VITE_FIREBASE_API_KEY: 'demo-api-key',
            VITE_FIREBASE_AUTH_DOMAIN: `${VIDEO_PROJECT_ID}.firebaseapp.com`,
            VITE_FIREBASE_STORAGE_BUCKET: `${VIDEO_PROJECT_ID}.appspot.com`,
            VITE_FIREBASE_MESSAGING_SENDER_ID: '000000000000',
            VITE_FIREBASE_APP_ID: '1:000000000000:web:video',
        },
    },
});
