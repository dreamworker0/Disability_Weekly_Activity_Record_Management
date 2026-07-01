// 사용 중인 프로그램 삭제 경고 (Part 1) 검증.
// 외부 프로그램 + 그 프로그램을 사용하는 활동계획을 시드한 뒤, 분류표에서
// 삭제를 시도하면 "사용 중" 경고가 뜨는지 확인한다. (countProgramUsage 쿼리 +
// handleDelete 경고 게이트 + confirm 다이얼로그를 에뮬레이터에 대해 end-to-end로 확인)
import { test, expect } from '@playwright/test';
import { signInAs } from './helpers';
import {
  AUTH_EMULATOR_HOST,
  FIRESTORE_EMULATOR_HOST,
  E2E_PROJECT_ID,
  ORG_ID,
  GROUP_NAME,
  BENEFICIARIES,
} from './constants';

const PROGRAM_NAME = '걷기운동(E2E)';
const UNUSED_PROGRAM_NAME = '뜨개질(E2E미사용)';

test.beforeAll(async () => {
  // Playwright 워커는 globalSetup과 별도 프로세스이므로 에뮬레이터 env를 직접 설정한다.
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_EMULATOR_HOST;
  process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_EMULATOR_HOST;

  const { initializeApp, getApps } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  const app = getApps()[0] ?? initializeApp({ projectId: E2E_PROJECT_ID });
  const db = getFirestore(app);

  const nowIso = new Date('2026-07-01T00:00:00+09:00').toISOString();
  const date = '2026-07-01';

  // 1) 사용 중인 외부 프로그램
  await db.doc('programs/e2e-prog-walk').set({
    orgId: ORG_ID,
    subCategory: PROGRAM_NAME,
    midCategory: '건강',
    mainCategory: '외부',
    isActive: true,
    createdAt: nowIso,
  });
  // 그 프로그램을 사용하는 활동계획 1건 (countProgramUsage 가 잡아야 함)
  await db.doc('activityPlans/e2e-plan-walk').set({
    orgId: ORG_ID,
    date,
    group: GROUP_NAME,
    beneficiaryId: BENEFICIARIES[0].id,
    timeSlot: '오전',
    program: PROGRAM_NAME,
    programMainCategory: '외부',
    programMidCategory: '건강',
    createdBy: 'e2e-admin',
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  // 2) 사용되지 않는 프로그램 (경고 없이 일반 삭제 확인용)
  await db.doc('programs/e2e-prog-unused').set({
    orgId: ORG_ID,
    subCategory: UNUSED_PROGRAM_NAME,
    midCategory: '공예',
    mainCategory: '내부',
    isActive: true,
    createdAt: nowIso,
  });
});

test('사용 중인 외부 프로그램 삭제 시 "사용 중" 경고가 뜬다', async ({ page }) => {
  await signInAs(page, 'admin');

  for (let i = 1; ; i++) {
    try { await page.goto('/admin/programs'); break; }
    catch (e) { if (i < 3 && String(e).includes('ERR_ABORTED')) { await page.waitForTimeout(1000); continue; } throw e; }
  }

  await expect(page.getByRole('button', { name: `${PROGRAM_NAME} 프로그램 선택` }))
    .toBeVisible({ timeout: 20000 });

  await page.getByRole('button', { name: `${PROGRAM_NAME} 삭제` }).click();

  // 사용 중 경고 (활동계획 1건, 활동기록 0건)
  await expect(page.getByText('사용 중인 프로그램')).toBeVisible({ timeout: 10000 });
  await expect(page.getByText(/활동계획\s*1건/)).toBeVisible();
  await expect(page.getByRole('button', { name: '그래도 삭제' })).toBeVisible();
});

test('사용되지 않는 프로그램은 경고 없이 일반 삭제 확인이 뜬다', async ({ page }) => {
  await signInAs(page, 'admin');

  for (let i = 1; ; i++) {
    try { await page.goto('/admin/programs'); break; }
    catch (e) { if (i < 3 && String(e).includes('ERR_ABORTED')) { await page.waitForTimeout(1000); continue; } throw e; }
  }

  await expect(page.getByRole('button', { name: `${UNUSED_PROGRAM_NAME} 프로그램 선택` }))
    .toBeVisible({ timeout: 20000 });

  await page.getByRole('button', { name: `${UNUSED_PROGRAM_NAME} 삭제` }).click();

  // 일반 삭제 확인 (사용 중 경고가 아님)
  await expect(page.getByText('삭제 확인')).toBeVisible({ timeout: 10000 });
  await expect(page.getByText('사용 중인 프로그램')).toHaveCount(0);
});
