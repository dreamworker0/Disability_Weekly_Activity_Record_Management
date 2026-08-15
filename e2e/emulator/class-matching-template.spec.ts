import { test, expect, type Page } from '@playwright/test';
import { signInAs } from './helpers';
import { GROUP_NAME, BENEFICIARIES, DAILY_PLAN_TEMPLATES } from './constants';

// 반별 매칭 화면에서 '이용자 ↔ 하루 계획틀' 연결 E2E.
// 예전 UI는 칩 클릭 → 상세 패널 → 연필 버튼 → 드롭다운 → 별도 저장(4단계)이라 기관에서
// "어디서 하는지 모르겠다"는 문의가 반복됐다. 지금은 칩에 계획틀 셀렉트가 상시 노출되고,
// 반 단위 일괄 적용이 있으며, 저장은 화면 상단 '저장' 버튼 하나로 일원화된다.
//
// 시드를 여러 스펙이 공유하고 워커가 병렬로 도므로, 계획틀 상태를 단계별로 나눠 놓으면
// 다른 테스트의 쓰기와 섞인다. 그래서 한 테스트가 초기화부터 끝까지 순서대로 소유한다.

const [BEN_1, BEN_2] = BENEFICIARIES;                     // 홍길동, 김이음
const [TMPL_BASIC, TMPL_MORNING] = DAILY_PLAN_TEMPLATES;  // 기본형, 오전형

/** 로그인 직후 인앱 리다이렉트와 겹치면 goto가 ERR_ABORTED — 일시적 실패만 재시도한다 */
async function gotoClassMatching(page: Page) {
    for (let attempt = 1; ; attempt++) {
        try {
            await page.goto('/admin/class-matching');
            break;
        } catch (err) {
            if (attempt < 3 && String(err).includes('ERR_ABORTED')) {
                await page.waitForTimeout(1000);
                continue;
            }
            throw err;
        }
    }
    await expect(page.getByRole('heading', { name: '반별 매칭' })).toBeVisible({ timeout: 15000 });
}

/** 이용자 칩의 계획틀 셀렉트 */
const templateSelect = (page: Page, name: string) => page.getByLabel(`${name} 하루 계획틀`);
/** 화면 상단 저장 버튼 (일정 입력 패널의 저장과 구분) */
const saveButton = (page: Page) => page.getByLabel('반별 매칭 저장');
const dirtyMark = (page: Page) => page.getByText('미저장 변경 있음');
const progressBadge = (page: Page) => page.getByTitle('하루 계획틀 지정 현황');
const missingBanner = (page: Page) => page.getByRole('status').filter({ hasText: '하루 계획틀 미지정' });

/**
 * 저장이 **완전히** 끝날 때까지 기다린다.
 * 성공 토스트 → 초안 비워짐(재조회 완료) → 토스트 소멸 순으로 확인해야 한다.
 * dirty 표시만 보면 '변경 없음' 상태에서 즉시 통과해 버려, 아직 진행 중인 저장의
 * 재조회가 다음 단계에서 고른 계획틀을 덮어쓴다.
 */
async function save(page: Page) {
    const done = page.getByText('모든 변경사항이 저장되었습니다.');
    await saveButton(page).click();
    await expect(done).toBeVisible({ timeout: 15000 });
    await expect(dirtyMark(page)).toBeHidden({ timeout: 15000 });
    await expect(done).toBeHidden({ timeout: 15000 });
}

test('반별 매칭 — 칩 셀렉트·반 일괄 적용으로 하루 계획틀을 연결하고 한 번에 저장한다', async ({ page }) => {
    // 한 테스트가 흐름 전체(초기화→승계→개별→일괄→패널)를 순서대로 소유하고 저장·재조회를
    // 여러 번 왕복하므로 기본 60초로는 병렬 부하에서 빠듯하다.
    test.setTimeout(150_000);

    await signInAs(page, 'admin');
    await gotoClassMatching(page);

    await test.step('전원 미지정으로 초기화 — 미지정 인원이 배너와 카드 진행도에 드러난다', async () => {
        await templateSelect(page, BEN_1.name).selectOption('');
        await templateSelect(page, BEN_2.name).selectOption('');
        await save(page);

        await expect(missingBanner(page)).toContainText('2명');
        await expect(progressBadge(page)).toContainText('계획틀 0/2');
    });

    await test.step('전월 계획틀 불러오기 — 전월에 지정돼 있던 사람만 채운다', async () => {
        // 시드: 전월에 홍길동만 '오전형' 지정. 김이음은 전월에도 없음.
        await page.getByRole('button', { name: '전월 계획틀 불러오기' }).click();

        await expect(templateSelect(page, BEN_1.name)).toHaveValue(TMPL_MORNING.id, { timeout: 15000 });
        await expect(templateSelect(page, BEN_2.name)).toHaveValue('');   // 전월에 없던 사람은 그대로
        await expect(dirtyMark(page)).toBeVisible();                      // 초안이므로 미저장 표시

        await save(page);
        await gotoClassMatching(page);
        await expect(templateSelect(page, BEN_1.name)).toHaveValue(TMPL_MORNING.id, { timeout: 15000 });

        // 다음 단계를 위해 다시 미지정으로 되돌린다
        await templateSelect(page, BEN_1.name).selectOption('');
        await save(page);
    });

    await test.step('칩의 셀렉트로 바로 지정 — 패널·연필 버튼을 거치지 않는다', async () => {
        await templateSelect(page, BEN_1.name).selectOption({ label: TMPL_MORNING.label });

        await expect(templateSelect(page, BEN_1.name)).toHaveValue(TMPL_MORNING.id);
        await expect(progressBadge(page)).toContainText('계획틀 1/2'); // 진행도 즉시 반영
        await expect(dirtyMark(page)).toBeVisible();                   // 아직 미저장

        await save(page);
        await gotoClassMatching(page);
        await expect(templateSelect(page, BEN_1.name)).toHaveValue(TMPL_MORNING.id, { timeout: 15000 });
    });

    await test.step('반 전체 일괄 적용(빈 곳만)은 기존 지정을 덮어쓰지 않는다', async () => {
        await page.getByLabel('반 전체에 적용할 하루 계획틀').selectOption({ label: TMPL_BASIC.label });
        await page.getByRole('button', { name: '적용' }).click();

        await expect(templateSelect(page, BEN_2.name)).toHaveValue(TMPL_BASIC.id);   // 비어 있던 쪽만 채움
        await expect(templateSelect(page, BEN_1.name)).toHaveValue(TMPL_MORNING.id); // 기존 지정 보존

        await save(page);
        await gotoClassMatching(page);
        await expect(templateSelect(page, BEN_1.name)).toHaveValue(TMPL_MORNING.id, { timeout: 15000 });
        await expect(templateSelect(page, BEN_2.name)).toHaveValue(TMPL_BASIC.id);
        await expect(progressBadge(page)).toContainText('계획틀 2/2');
        await expect(missingBanner(page)).toBeHidden();
    });

    await test.step('일정 입력 패널은 미저장 상태의 계획틀까지 반영하고, 안내가 실제 위치를 가리킨다', async () => {
        // 김이음을 미지정으로 되돌린 채(미저장) 패널을 연다
        await templateSelect(page, BEN_2.name).selectOption('');
        await page.getByRole('button', { name: `${GROUP_NAME} 일정 입력` }).click();

        await expect(page.getByText('하루 계획틀 미지정 이용자')).toBeVisible({ timeout: 15000 });
        // 예전 안내문("이용자 관리에서 계획틀 지정")은 그 화면에 필드가 없어 오안내였다
        await expect(page.getByText('반 카드에서 이름 옆 계획틀을 지정하면')).toBeVisible();
        // 홍길동(오전형)의 슬롯은 이미 열려 있다
        await expect(page.getByText(`${TMPL_MORNING.slots[0].startTime}–${TMPL_MORNING.slots[0].endTime}`)).toBeVisible();

        // 칩에서 다시 지정하면 저장 전에도 슬롯 입력칸이 열린다
        await templateSelect(page, BEN_2.name).selectOption({ label: TMPL_BASIC.label });
        for (const slot of TMPL_BASIC.slots) {
            await expect(page.getByText(`${slot.startTime}–${slot.endTime}`)).toBeVisible();
        }
        await expect(page.getByText('하루 계획틀 미지정 이용자')).toBeHidden();

        await save(page);
    });

    await test.step('반 관리 모달의 저장은 그 자리에서 반영된다 — 추가도, 삭제도 새로고침 후 유지', async () => {
        // 회귀 방지: 예전에는 모달 저장이 로컬 상태만 바꿔서, 상단 '저장'을 누르지 않고 화면을
        // 떠나면 지운 반이 되살아났다("반 관리에서 반을 지워도 적용이 안 된다" 제보).
        const TEMP_GROUP = '임시검증반';

        await page.getByRole('button', { name: '반 관리' }).click();
        await page.getByRole('button', { name: '+ 반 추가' }).click();
        // 시드 반(A반) 다음 줄이 새로 추가된 빈 입력칸이다
        await page.getByLabel('반 이름 2').fill(TEMP_GROUP);
        await page.getByLabel('반 목록 저장').click();
        await expect(page.getByText('반 목록이 저장되었습니다.')).toBeVisible({ timeout: 15000 });

        await gotoClassMatching(page);
        await expect(page.getByRole('button', { name: `${TEMP_GROUP} 일정 입력` })).toBeVisible({ timeout: 15000 });

        // 상단 '저장'을 누르지 않고 삭제 → 새로고침해도 지워진 상태여야 한다
        await page.getByRole('button', { name: '반 관리' }).click();
        await page.getByLabel(`${TEMP_GROUP} 삭제`).click();
        await page.getByLabel('반 목록 저장').click();
        await expect(page.getByText('반 목록이 저장되었습니다.')).toBeVisible({ timeout: 15000 });

        await gotoClassMatching(page);
        await expect(page.getByRole('button', { name: `${TEMP_GROUP} 일정 입력` })).toBeHidden({ timeout: 15000 });
        // 다른 스펙이 함께 쓰는 시드 반은 그대로 남아 있어야 한다
        await expect(page.getByRole('button', { name: `${GROUP_NAME} 일정 입력` })).toBeVisible();
    });
});
