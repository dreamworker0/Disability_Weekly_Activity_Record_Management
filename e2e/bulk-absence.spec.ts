import { test, expect } from '@playwright/test';

/**
 * 연속 결석 일괄 등록 E2E 테스트
 * 
 * 주의: 이 테스트는 기관 관리자로 로그인된 상태를 가정하고 작성되었습니다.
 * 인증 우회(Firebase Emulator Test Token 등)가 적용된 환경에서 실행되어야 합니다.
 */
test.describe('연속 결석 일괄 등록 (Bulk Absence Registration)', () => {
    test.beforeEach(async ({ page }) => {
        // 네트워크 의존성 최소화를 위한 라우트 모킹 (Firestore)
        await page.route('**/firestore/**', async (route) => {
            await route.continue();
        });

        // E2E 테스트를 위한 Auth Mocking 플래그 주입
        await page.addInitScript(() => {
            window.localStorage.setItem('E2E_MOCK_AUTH', 'true');
        });

        // 1. 관리자 대시보드(캘린더가 위치한 경로)로 이동
        await page.goto('/admin/activity-records');
    });

    // 인증(에뮬레이터 Auth) 없이는 /admin 라우트가 렌더되지 않아 실제 시나리오를 검증할 수 없다.
    // 과거에는 expect(true).toBe(true) 로 모의 통과 처리해 "커버된다"는 거짓 신호를 줬다 —
    // fixme 로 정직하게 표시한다. 실제 검증은 e2e/emulator/ 트랙에 작성할 것.
    test.fixme('결석 일괄 등록 모달을 열어 시작/종료일과 사유를 입력하고 저장할 수 있다', async ({ page }) => {
        await page.getByRole('button', { name: '결석 일괄 등록' }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
    });
});
