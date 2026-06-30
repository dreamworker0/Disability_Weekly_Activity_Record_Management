/**
 * 인정결제 기준(결제율 임계) 기능 E2E — 에뮬레이터.
 *  (1) 설정 → 인정결제 기준 설정에서 단계(80%) 추가가 저장·유지되는지 (firestore.rules 적용 확인)
 *  (2) 통계 → 당사자별 누적 현황 표에 기준시간·결제율 단계가 표시되고 합계가 일관되는지
 *
 * 통계 표는 해당 월 바우처 결제가 있어야 렌더되므로, beforeAll 에서 당월 바우처 2건을 시드한다.
 *  - 정산갑: 110h 결제 → 기준 80%(132h*0.8=105.6h) 달성(✓)
 *  - 정산을: 100h 결제 → 기준 미달(✗)
 *
 * ⚠️ 공유 시드 이용자(홍길동/김이음)에 바우처를 붙이면 그 이용자에게 '결제누락' 불일치가 생겨
 *    다른 스펙(seal: 홍길동 기록지 미리보기)의 행 클릭 동작이 바뀐다. 따라서 이 스펙은
 *    전용 이용자(정산갑/정산을)를 직접 시드하고 afterAll 에서 정리해 다른 스펙과 격리한다.
 */
import { test, expect, type Page } from '@playwright/test';
import { signInAs } from './helpers';
import {
    ORG_ID,
    GROUP_NAME,
    E2E_USERS,
    E2E_PROJECT_ID,
    AUTH_EMULATOR_HOST,
    FIRESTORE_EMULATOR_HOST,
} from './constants';

const now = new Date();
const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
// 인정결제 기준을 저장하지 않은 '과거 달' — 기본 80% 폴백 검증용
const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
const prevYearMonth = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;

// 이 스펙 전용 이용자/바우처 — 공유 시드(홍길동/김이음)와 분리해 다른 스펙 오염을 막는다.
const BEN_PASS = { id: 'e2e-pt-ben-pass', name: '정산갑' };
const BEN_FAIL = { id: 'e2e-pt-ben-fail', name: '정산을' };
const VOUCHER_IDS = ['e2e-vp-pass-cur', 'e2e-vp-fail-cur', 'e2e-vp-pass-prev'];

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

async function getAdminDb() {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_EMULATOR_HOST;
    process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_EMULATOR_HOST;
    const { initializeApp, getApps } = await import('firebase-admin/app');
    const { getFirestore } = await import('firebase-admin/firestore');
    const app = getApps()[0] ?? initializeApp({ projectId: E2E_PROJECT_ID });
    return getFirestore(app);
}

test.beforeAll(async () => {
    const db = await getAdminDb();
    const createdAt = new Date('2026-01-01T00:00:00+09:00'); // Admin SDK가 Timestamp 로 변환

    // 전용 이용자 2명(기준시간 132h) — 분석 통계 byName 매칭/기준시간 산출용
    for (const ben of [BEN_PASS, BEN_FAIL]) {
        await db.doc(`beneficiaries/${ben.id}`).set({
            orgId: ORG_ID,
            name: ben.name,
            birthDate: '1995-03-01',
            gender: '남',
            allottedHours: 132,
            disabilityType: '지적장애',
            group: GROUP_NAME,
            isActive: true,
            assignedStaffUids: [E2E_USERS.employee.uid],
            history: [],
            createdAt,
            updatedAt: createdAt,
        });
    }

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
    await db.collection('voucherPayments').doc('e2e-vp-pass-cur').set({ ...base, beneficiaryName: BEN_PASS.name, amount: 1000000, totalMinutes: 6600 }); // 110h → 달성
    await db.collection('voucherPayments').doc('e2e-vp-fail-cur').set({ ...base, beneficiaryName: BEN_FAIL.name, amount: 900000, totalMinutes: 6000 });  // 100h → 미달

    // 과거 달(기준 미저장) 바우처 — 기본 80% 폴백 검증용
    const prevBase = {
        ...base,
        yearMonth: prevYearMonth,
        approvedAt: `${prevYearMonth}-05 10:00:00`,
        startTime: `${prevYearMonth}-05 09:00:00`,
        endTime: `${prevYearMonth}-05 18:00:00`,
    };
    await db.collection('voucherPayments').doc('e2e-vp-pass-prev').set({ ...prevBase, beneficiaryName: BEN_PASS.name, amount: 1000000, totalMinutes: 6600 }); // 110h → 기본80% 달성
});

test.afterAll(async () => {
    // 다른 스펙과 공유하는 에뮬레이터를 깨끗이 — 전용 이용자/바우처/저장한 기준 제거
    const db = await getAdminDb();
    for (const id of VOUCHER_IDS) await db.collection('voucherPayments').doc(id).delete();
    for (const ben of [BEN_PASS, BEN_FAIL]) await db.doc(`beneficiaries/${ben.id}`).delete();
    const tSnap = await db.collection('organizations').doc(ORG_ID).collection('paymentThresholdSettings').get();
    await Promise.all(tSnap.docs.map(d => d.ref.delete()));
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
    // 정산갑: 기준 132h, 결제 110h → 달성(✓ 105.6h), 추가 필요시간 없음 → '-'
    const rowPass = table.getByRole('row').filter({ hasText: BEN_PASS.name });
    await expect(rowPass).toContainText('132h');
    await expect(rowPass).toContainText('110h');
    await expect(rowPass).toContainText('✓ 105.6h');
    await expect(rowPass.getByRole('cell').nth(3)).toHaveText('-');

    // 정산을: 결제 100h → 미달(✗ 105.6h), 부족분 105.6−100=5.6h (기호 없이 빨강)
    const rowFail = table.getByRole('row').filter({ hasText: BEN_FAIL.name });
    await expect(rowFail).toContainText('100h');
    await expect(rowFail).toContainText('✗ 105.6h');
    await expect(rowFail.getByRole('cell').nth(3)).toHaveText('5.6h');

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

    // 정산갑: 기준 132h, 결제 110h → 기본 80%(105.6h) 달성(✓)
    const rowPass = table.getByRole('row').filter({ hasText: BEN_PASS.name });
    await expect(rowPass).toContainText('132h');
    await expect(rowPass).toContainText('✓ 105.6h');
});
