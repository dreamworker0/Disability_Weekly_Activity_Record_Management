// 미배정 이용자 삭제 — 빈 반매칭 껍데기가 삭제를 막지 않는지 검증한다.
//
// 반별 매칭 화면은 그 달 모든 이용자에게 행을 만들고, 예전에는 빈 행까지 저장해
// group:'' 짜리 classMatchings 문서를 남겼다. 그 문서가 삭제 가드에 "반 매칭 1건"으로
// 잡혀, 반에 한 번도 배정된 적 없는 이용자를 지울 수 없었다.
//
// 실제 배정이 있는 이용자는 종전대로 막혀야 한다 — 가드를 통째로 느슨하게 푼 게 아님을 함께 본다.
import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { signInAs } from './helpers';

const EMPTY_MATCHING_NAME = '미배정테스트';
const ASSIGNED_NAME = '배정테스트';

// beforeAll 의 전용 시드를 두 테스트가 공유한다. fullyParallel 아래서는 훅이 워커마다 돌아
// 한 워커의 재시드가 다른 워커의 삭제 테스트를 되돌릴 수 있으므로 한 워커에서 순차 실행한다.
test.describe.configure({ mode: 'default' });

test.beforeAll(async () => {
    const setup = fileURLToPath(new URL('./beneficiary-delete-empty-matching.setup.ts', import.meta.url));
    execFileSync('npx', ['tsx', setup], { stdio: 'inherit', shell: true });
});

/** 로그인 직후 인앱 리다이렉트와 겹치면 goto가 ERR_ABORTED — 일시적 실패만 재시도한다 */
async function gotoBeneficiaries(page: Page) {
    for (let attempt = 1; ; attempt++) {
        try {
            await page.goto('/admin/beneficiaries');
            break;
        } catch (err) {
            if (attempt < 3 && String(err).includes('ERR_ABORTED')) {
                await page.waitForTimeout(1000);
                continue;
            }
            throw err;
        }
    }
    await expect(page.getByRole('heading', { name: /당사자\(이용자\) 관리/ })).toBeVisible({ timeout: 15000 });
}

/**
 * 목록에서 이름으로 휴지통 버튼을 눌러 확인 모달까지 통과한다.
 * 행 전체도 버튼이라 접근명이 '… 배정테스트 삭제' 로 끝난다 — exact 로 휴지통만 집는다.
 */
async function requestDelete(page: Page, name: string) {
    const deleteButton = page.getByRole('button', { name: `${name} 삭제`, exact: true });
    await expect(deleteButton).toBeVisible({ timeout: 15000 });
    await deleteButton.click();
    await expect(page.getByText('삭제 확인')).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: '삭제', exact: true }).click();
}

test('빈 반매칭만 있는 미배정 이용자는 삭제된다', async ({ page }) => {
    await signInAs(page, 'admin');
    await gotoBeneficiaries(page);

    await requestDelete(page, EMPTY_MATCHING_NAME);

    await expect(page.getByText('삭제되었습니다.')).toBeVisible({ timeout: 15000 });
    await gotoBeneficiaries(page);
    await expect(page.getByText(EMPTY_MATCHING_NAME)).toBeHidden({ timeout: 15000 });
});

test('실제 반에 배정된 이용자는 종전대로 삭제가 막힌다', async ({ page }) => {
    await signInAs(page, 'admin');
    await gotoBeneficiaries(page);

    await requestDelete(page, ASSIGNED_NAME);

    await expect(page.getByText(/반 매칭 1건이 남아 있습니다/)).toBeVisible({ timeout: 15000 });
    await gotoBeneficiaries(page);
    await expect(page.getByText(ASSIGNED_NAME).first()).toBeVisible({ timeout: 15000 });
});
