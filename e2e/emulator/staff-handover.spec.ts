import { test, expect } from '@playwright/test';
import { signInAs } from './helpers';
import { E2E_USERS, GROUP_NAME } from './constants';

// 퇴사 처리 시 담당 반 재배정(인수인계) 모달 E2E.
// 시드: employee(박지원)가 당월 A반 담당(classMatchings.staffId). admin(김관리)이 퇴사 처리하면
// 그 직원이 담당이던 반을 재배정하는 모달이 떠야 한다.
test.describe('퇴사 처리 — 담당 반 재배정 모달', () => {
    test('퇴사 저장 시 담당 반 재배정 모달이 뜨고, 후임을 지정해 저장한다', async ({ page }) => {
        await signInAs(page, 'admin');
        // 로그인 직후 인앱 리다이렉트와 겹치면 goto가 ERR_ABORTED 날 수 있어 일시적 실패만 재시도
        for (let attempt = 1; ; attempt++) {
            try {
                await page.goto('/admin/employees');
                break;
            } catch (err) {
                if (attempt < 3 && String(err).includes('ERR_ABORTED')) {
                    await page.waitForTimeout(1000);
                    continue;
                }
                throw err;
            }
        }
        await expect(page.getByRole('heading', { name: '직원 관리' })).toBeVisible({ timeout: 15000 });

        const empName = E2E_USERS.employee.name; // 박지원
        const adminName = E2E_USERS.admin.name;   // 김관리

        // 1. 직원 선택 → 상세 패널
        await page.getByRole('button', { name: `${empName} 선택` }).click();
        await expect(page.getByRole('heading', { name: '직원 상세 정보' })).toBeVisible({ timeout: 15000 });

        // 2. 정보 수정 진입 → 재직 상태를 '퇴사'로 변경
        await page.getByTitle('정보 수정').click();
        const statusSelect = page.locator('select').filter({ has: page.locator('option[value="resigned"]') });
        await statusSelect.selectOption('resigned');

        // 3. 저장
        await page.getByRole('button', { name: '저장', exact: true }).click();

        // 4. 재배정 모달 등장 + 담당이던 A반과 퇴사자명 표시
        const modal = page.getByRole('dialog', { name: '담당 반 재배정' });
        await expect(modal).toBeVisible({ timeout: 15000 });
        await expect(modal.getByText(empName)).toBeVisible();
        await expect(modal.getByText(GROUP_NAME)).toBeVisible();

        // 5. 후임으로 admin(김관리) 지정
        await modal.getByRole('button', { name: '담당인력 추가' }).click();
        await modal.getByRole('button', { name: adminName }).click();
        await expect(modal.getByText(adminName)).toBeVisible();

        // 6. 재배정 저장 → 성공 토스트 + 모달 닫힘
        await modal.getByRole('button', { name: '재배정 저장' }).click();
        await expect(page.getByText('담당 반이 재배정되었습니다.')).toBeVisible({ timeout: 15000 });
        await expect(modal).toBeHidden({ timeout: 15000 });
    });
});
