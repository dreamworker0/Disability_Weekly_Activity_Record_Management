import { test, expect } from '@playwright/test';

test.describe('랜딩 페이지', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
    });

    test('히어로 영역이 정상 렌더링된다', async ({ page }) => {
        // 메인 타이틀
        await expect(page.getByRole('heading', { name: /장애인 주간활동 지원/ })).toBeVisible({ timeout: 10000 });
        // 서브 타이틀
        await expect(page.getByText('사회복지기관 · 비영리단체 전용 시스템')).toBeVisible();
        // CTA 버튼 2개
        await expect(page.getByRole('button', { name: '서비스 도입 신청' })).toBeVisible();
        await expect(page.getByRole('button', { name: '직원 로그인' })).toBeVisible();
        // 무료 기간 배지
        await expect(page.getByText(/2027년 12월 31일까지 전면 무료/)).toBeVisible();
    });

    test('주간활동·바우처 포지셔닝 문구가 히어로에 노출된다', async ({ page }) => {
        await expect(page.getByText('장애인 주간활동서비스').first()).toBeVisible({ timeout: 10000 });
        await expect(page.getByText('바우처 결제', { exact: true }).first()).toBeVisible();
    });

    test('소개 영상 섹션은 썸네일로 뜨고 클릭하면 플레이어가 붙는다', async ({ page }) => {
        // 외부 요청(YouTube 썸네일/플레이어)은 차단해 테스트를 네트워크와 무관하게 만든다
        await page.route('**://*.ytimg.com/**', (route) => route.abort());
        await page.route('**://*.youtube-nocookie.com/**', (route) => route.abort());
        await page.reload();

        await expect(page.getByRole('heading', { name: '영상으로 먼저 보기' })).toBeVisible({ timeout: 10000 });

        // 재생 전에는 iframe이 없다 (경량 엔트리 첫 로드 보호)
        await expect(page.locator('iframe[title*="소개 영상"]')).toHaveCount(0);

        await page.getByRole('button', { name: /소개 영상 재생/ }).click();
        await expect(page.locator('iframe[title*="소개 영상"]')).toHaveAttribute(
            'src',
            /youtube-nocookie\.com\/embed\/n-eqg91jfec/,
        );
    });

    test('3단계 시작 섹션이 표시된다', async ({ page }) => {
        const heading = page.getByText('3단계로 시작하세요');
        await expect(heading).toBeVisible({ timeout: 10000 });
        const steps = ['기관 신청', '등록 및 매칭', '활동 시작'];
        for (const step of steps) {
            await expect(page.getByRole('heading', { name: step })).toBeVisible({ timeout: 10000 });
        }
    });

    test('주요 기능 카드 7개가 표시된다', async ({ page }) => {
        const features = ['활동 계획 수립', '실시간 활동 일지', '당사자 맞춤 관리', '바우처 결제 대조', '기관 통합 모니터링', '데이터 완벽 격리', '모바일 최적화'];
        for (const title of features) {
            await expect(page.getByRole('heading', { name: title })).toBeVisible({ timeout: 10000 });
        }
    });

    test('부가 기능 칩이 표시된다', async ({ page }) => {
        const chips = ['당사자 매칭', '캘린더 스케줄링', '모바일 일지 작성', '월간 기록지 인쇄', '엑셀 내보내기', '기관 직인 출력', '결석 관리', '오프라인 캐시 지원', '다크 모드', '글꼴 크기 조절', '권한 및 데이터 격리', '안전한 자동 백업', '의견 보내기'];
        for (const label of chips) {
            await expect(page.getByText(label).first()).toBeVisible({ timeout: 10000 });
        }
    });

    test('요금 안내 섹션에 무료 기간과 유료 전환 시점이 표시된다', async ({ page }) => {
        await expect(page.getByRole('heading', { name: '요금 안내' })).toBeVisible({ timeout: 10000 });
        // 무료 단계
        await expect(page.getByText('2027년 12월 31일까지', { exact: true })).toBeVisible();
        await expect(page.getByText('무료', { exact: true })).toBeVisible();
        // 유료 전환 단계
        await expect(page.getByText('2028년 1월부터', { exact: true })).toBeVisible();
        await expect(page.getByText('당사자 1인당 월 5,000원', { exact: true })).toBeVisible();
        // 결제 미작동 고지 (하단 각주 — 카드 안의 같은 문장과 구분되도록 뒷문장으로 특정)
        await expect(page.getByText(/그 전까지는 결제가 진행되지 않습니다/)).toBeVisible();
    });

    test('준비 중인 서비스 섹션이 표시된다', async ({ page }) => {
        await expect(page.getByRole('heading', { name: '준비 중인 서비스' })).toBeVisible({ timeout: 10000 });
        await expect(page.getByRole('heading', { name: '장애인 통합돌봄' })).toBeVisible();
        await expect(page.getByRole('heading', { name: '장애 청소년 방과후교실' })).toBeVisible();
        await expect(page.getByText('준비 중').first()).toBeVisible();
    });



    test('하단 CTA 섹션이 표시된다', async ({ page }) => {
        await expect(page.getByText('지금 바로 시작하세요')).toBeVisible({ timeout: 10000 });
        await expect(page.getByRole('button', { name: '기관 사용 신청하기' })).toBeVisible();
    });

    test('푸터에 약관/개인정보 링크가 있다', async ({ page }) => {
        await expect(page.getByRole('link', { name: '이용약관' })).toBeVisible({ timeout: 10000 });
        await expect(page.getByRole('link', { name: '개인정보 처리방침' })).toBeVisible();
        await expect(page.getByText(/© 2026/)).toBeVisible();
    });

    test('기관 신청하기 CTA 클릭 시 신청 페이지로 이동한다', async ({ page }) => {
        const ctaBtn = page.getByRole('button', { name: '서비스 도입 신청' }).first();
        await ctaBtn.click();
        await expect(page).toHaveURL(/\/apply/);
    });

    test('로그인 버튼 클릭 시 로그인 페이지로 이동한다', async ({ page }) => {
        const loginBtn = page.getByRole('button', { name: '직원 로그인' });
        await loginBtn.click();
        await expect(page).toHaveURL(/login/);
    });
});
