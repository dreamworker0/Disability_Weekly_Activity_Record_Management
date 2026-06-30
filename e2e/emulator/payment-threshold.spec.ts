/**
 * 인정결제 기준(결제율 임계) 기능 E2E — 에뮬레이터.
 *  (1) 설정 → 인정결제 기준 설정에서 단계(80%) 추가가 저장·유지되는지 (firestore.rules 적용 확인)
 *  (2) 통계 → 당사자별 누적 현황 표에 기준시간·결제율 단계가 표시되고 합계가 일관되는지
 *
 * 통계 표는 해당 월 바우처 결제가 있어야 렌더되므로, beforeAll 에서 당월 바우처 2건을 시드한다.
 *  - 홍길동: 110h 결제 → 기준 80%(132h*0.8=105.6h) 달성(✓)
 *  - 김이음: 100h 결제 → 기준 미달(✗)
 */
import { test, expect, type Page } from '@playwright/test';
import { signInAs } from './helpers';
import {
    ORG_ID,
    E2E_PROJECT_ID,
    AUTH_EMULATOR_HOST,
    FIRESTORE_EMULATOR_HOST,
} from './constants';

const now = new Date();
const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
// 인정결제 기준을 저장하지 않은 '과거 달' — 기본 80% 폴백 검증용
const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
const prevYearMonth = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;

/** signInAs 직후 인앱 리다이렉트와 겹쳐 발생하는 net::ERR_ABORTED 를 재시도로 흡수한다. */
async function gotoWithRetry(page: Page, path: string): Promise<void> {
    for (let i = 1; ; i++) {
        try {
            await page.goto(path);
            return;
        } catch (e) {
            if (i < 3 && String(e).includes('ERR_ABORTED')) {
                await page.waitForTimeout(1000);
                continue;
            }
            throw e;
        }
    }
}

test.beforeAll(async () => {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_EMULATOR_HOST;
    process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_EMULATOR_HOST;

    const { initializeApp, getApps } = await import('firebase-admin/app');
    const { getFirestore } = await import('firebase-admin/firestore');
    const app = getApps()[0] ?? initializeApp({ projectId: E2E_PROJECT_ID });
    const db = getFirestore(app);

    const base = {
        orgId: ORG_ID,
        yearMonth,
        paymentType: '정상결제',
        serviceType: '주간활동',
        approvedAt: `${yearMonth}-05 10:00:00`,
        startTime: `${yearMonth}-05 09:00:00`,
        endTime: `${yearMonth}-05 18:00:00`,
        uploadedBy: 'e2e-admin',
    };
    // 고정 doc ID + set() 으로 멱등 시드 (재시도/재실행 시 중복 누적 방지)
    await db.collection('voucherPayments').doc('e2e-vp-hong-cur').set({ ...base, beneficiaryName: '홍길동', amount: 1000000, totalMinutes: 6600 }); // 110h → 달성
    await db.collection('voucherPayments').doc('e2e-vp-kim-cur').set({ ...base, beneficiaryName: '김이음', amount: 900000, totalMinutes: 6000 });  // 100h → 미달

    // 과거 달(기준 미저장) 바우처 — 기본 80% 폴백 검증용
    const prevBase = {
        ...base,
        yearMonth: prevYearMonth,
        approvedAt: `${prevYearMonth}-05 10:00:00`,
        startTime: `${prevYearMonth}-05 09:00:00`,
        endTime: `${prevYearMonth}-05 18:00:00`,
    };
    await db.collection('voucherPayments').doc('e2e-vp-hong-prev').set({ ...prevBase, beneficiaryName: '홍길동', amount: 1000000, totalMinutes: 6600 }); // 110h → 기본80% 달성
});

test('인정결제 기준 설정 저장 + 통계 표 결제율 표시', async ({ page }) => {
    await signInAs(page, 'admin');

    // ─── (1) 설정에서 인정결제 기준(80%) 추가 ───────────────────────────────
    await gotoWithRetry(page, '/admin/settings');

    const card = page.locator('.glass-card').filter({
        has: page.getByRole('heading', { name: '인정결제 기준 설정' }),
    });
    await expect(card.getByRole('heading', { name: '인정결제 기준 설정' })).toBeVisible({ timeout: 20000 });

    // 추가 폼 열기 → 기본값(적용월=당월, 단계 '인정결제 기준' 80%) 그대로 저장
    await card.getByRole('button', { name: '추가', exact: true }).click();
    await card.getByRole('button', { name: '추가', exact: true }).click(); // 폼 제출(submitLabel='추가')

    // 저장 성공 = addDoc 이 규칙에 막히지 않고 통과 → 이력 행이 표시됨
    await expect(card.getByText('현재 적용 중')).toBeVisible({ timeout: 10000 });
    await expect(card.getByText('인정결제 기준 · 80%')).toBeVisible();

    // 새로고침 후에도 남아 있으면 실제로 Firestore 에 영속(rules 통과) 된 것
    await page.reload();
    await expect(card.getByRole('heading', { name: '인정결제 기준 설정' })).toBeVisible({ timeout: 20000 });
    await expect(card.getByText('현재 적용 중')).toBeVisible({ timeout: 10000 });

    // ─── (2) 통계 → 당사자별 누적 현황 표의 기준시간·결제율 단계 ──────────────
    await gotoWithRetry(page, '/admin/analytics');
    await expect(page.getByRole('heading', { name: '활동 분석 통계' })).toBeVisible({ timeout: 20000 });

    const table = page.getByRole('table', { name: '당사자별 누적 환산시간 및 인정결제 기준 달성' });
    await expect(table).toBeVisible({ timeout: 20000 });

    // 인정결제 기준이 설정되어 있으므로 기준시간 + 단계(80%) + 추가 필요시간 컬럼이 나타난다
    await expect(table.getByRole('columnheader', { name: '기준시간' })).toBeVisible();
    await expect(table.getByRole('columnheader', { name: '인정결제 추가 필요시간' })).toBeVisible();
    await expect(table.getByRole('columnheader', { name: /80%/ })).toBeVisible();

    // 열 순서: 당사자명(0) 기준시간(1) 결제환산시간(2) 추가필요시간(3) 80%(4) 누적총금액(5)
    // 홍길동: 기준 132h, 결제 110h → 달성(✓ 105.6h), 추가 필요시간 없음 → '-'
    const rowHong = table.getByRole('row').filter({ hasText: '홍길동' });
    await expect(rowHong).toContainText('132h');
    await expect(rowHong).toContainText('110h');
    await expect(rowHong).toContainText('✓ 105.6h');
    await expect(rowHong.getByRole('cell').nth(3)).toHaveText('-');

    // 김이음: 결제 100h → 미달(✗ 105.6h), 부족분 105.6−100=5.6h (기호 없이 빨강)
    const rowKim = table.getByRole('row').filter({ hasText: '김이음' });
    await expect(rowKim).toContainText('100h');
    await expect(rowKim).toContainText('✗ 105.6h');
    await expect(rowKim.getByRole('cell').nth(3)).toHaveText('5.6h');

    // 합계 행 일관성: 110+100=210h, ₩1,900,000
    await expect(table.getByText('210h')).toBeVisible();
    await expect(table.getByText('₩1,900,000')).toBeVisible();

    await page.screenshot({ path: 'e2e/emulator/.artifacts/payment-threshold-analytics.png', fullPage: true });
});

test('기준 미저장 달도 기본 80%로 결제율 열 표시', async ({ page }) => {
    await signInAs(page, 'admin');
    await gotoWithRetry(page, '/admin/analytics');
    await expect(page.getByRole('heading', { name: '활동 분석 통계' })).toBeVisible({ timeout: 20000 });

    // 인정결제 기준을 저장하지 않은 과거 달로 전환
    await page.getByLabel('분석 기준 월 선택').fill(prevYearMonth);

    const table = page.getByRole('table', { name: '당사자별 누적 환산시간 및 인정결제 기준 달성' });
    await expect(table).toBeVisible({ timeout: 20000 });

    // 저장된 기준이 없어도 기본 80% 컬럼과 안내가 나타난다
    await expect(page.getByText('설정된 기준이 없어 기본 80% 적용')).toBeVisible();
    await expect(table.getByRole('columnheader', { name: '기준시간' })).toBeVisible();
    await expect(table.getByRole('columnheader', { name: /80%/ })).toBeVisible();

    // 홍길동: 기준 132h, 결제 110h → 기본 80%(105.6h) 달성(✓)
    const rowHong = table.getByRole('row').filter({ hasText: '홍길동' });
    await expect(rowHong).toContainText('132h');
    await expect(rowHong).toContainText('✓ 105.6h');
});
