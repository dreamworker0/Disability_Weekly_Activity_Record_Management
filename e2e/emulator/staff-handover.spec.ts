import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gotoWithRetry, signInAs } from './helpers';
import { E2E_USERS } from './constants';
import { HANDOVER_GROUP, handoverFixture } from './staff-handover.fixture';

// 퇴사 처리 시 담당 반 재배정(인수인계) 모달 E2E.
// 전용 시드: 직원(정인수N)이 당월 인계반 담당(classMatchings.staffId). admin(김관리)이 퇴사 처리하면
// 그 직원이 담당이던 반을 재배정하는 모달이 떠야 한다.
// 공유 시드의 지원사(박지원)를 퇴사시키면 다른 스펙의 지원사 화면이 깨지므로 전용 직원을 쓴다
// (staff-handover.fixture.ts 참고).

// firebase-admin 을 playwright 로더에서 import 하면 gaxios→uuid(ESM override) 링킹이 깨지므로,
// 시드/정리는 별도 tsx 프로세스로 실행한다.
function runAdminScript(fileName: string, index: number) {
    const script = fileURLToPath(new URL(`./${fileName}`, import.meta.url));
    execFileSync('npx', ['tsx', script, String(index)], { stdio: 'inherit', shell: true });
}

// beforeAll 시드 → afterAll 정리를 한 워커에서 순서대로 돌린다 (README 확장 가이드).
test.describe.configure({ mode: 'default' });

test.beforeAll(() => {
    runAdminScript('staff-handover.setup.ts', test.info().repeatEachIndex);
});

test.afterAll(() => {
    runAdminScript('staff-handover.teardown.ts', test.info().repeatEachIndex);
});

test.describe('퇴사 처리 — 담당 반 재배정 모달', () => {
    test('퇴사 저장 시 담당 반 재배정 모달이 뜨고, 후임을 지정해 저장한다', async ({ page }, testInfo) => {
        const { staff } = handoverFixture(testInfo.repeatEachIndex);
        const empName = staff.name;
        const adminName = E2E_USERS.admin.name; // 김관리

        await signInAs(page, 'admin');
        // 로그인 직후 인앱 리다이렉트와 겹치면 goto 가 실패할 수 있어 일시적 실패만 재시도
        await gotoWithRetry(page, '/admin/employees');
        await expect(page.getByRole('heading', { name: '직원 관리' })).toBeVisible({ timeout: 15000 });

        // 1. 직원 선택 → 상세 패널
        await page.getByRole('button', { name: `${empName} 선택` }).click();
        await expect(page.getByRole('heading', { name: '직원 상세 정보' })).toBeVisible({ timeout: 15000 });

        // 2. 정보 수정 진입 → 재직 상태를 '퇴사'로 변경
        await page.getByTitle('정보 수정').click();
        const statusSelect = page.locator('select').filter({ has: page.locator('option[value="resigned"]') });
        await statusSelect.selectOption('resigned');

        // 3. 저장
        await page.getByRole('button', { name: '저장', exact: true }).click();

        // 4. 저장이 끝까지 성공해야 초대코드 안내가 뜬다 — 재직 상태 기록(employeeStatusLogs)이 규칙에
        //    거부되면 상태만 바뀌고 여기서 멈춘다(로그인 사용자의 uid 가 비어 실제로 그랬다).
        await expect(page.getByText('재직 상태를 저장했습니다.')).toBeVisible({ timeout: 15000 });
        const invitePrompt = page.getByRole('dialog', { name: '초대 코드를 재발급할까요?' });
        await expect(invitePrompt).toBeVisible({ timeout: 15000 });
        // 공유 기관의 코드를 바꾸지 않도록 재발급하지 않는다
        await invitePrompt.getByRole('button', { name: '취소' }).click();

        // 5. 재배정 모달 등장 + 담당이던 인계반과 퇴사자명 표시
        const modal = page.getByRole('dialog', { name: '담당 반 재배정' });
        await expect(modal).toBeVisible({ timeout: 15000 });
        await expect(modal.getByText(empName)).toBeVisible();
        await expect(modal.getByText(HANDOVER_GROUP)).toBeVisible();

        // 6. 후임으로 admin(김관리) 지정
        await modal.getByRole('button', { name: '담당인력 추가' }).click();
        await modal.getByRole('button', { name: adminName }).click();
        await expect(modal.getByText(adminName)).toBeVisible();

        // 7. 재배정 저장 → 성공 토스트 + 모달 닫힘
        await modal.getByRole('button', { name: '재배정 저장' }).click();
        await expect(page.getByText('담당 반이 재배정되었습니다.')).toBeVisible({ timeout: 15000 });
        await expect(modal).toBeHidden({ timeout: 15000 });
    });
});
