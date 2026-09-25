import { test, expect } from '@playwright/test';
import { signInAs } from './helpers';
import { BENEFICIARIES } from './constants';

/**
 * 활동 일지 작성 모달(RecordModal) — 실제 브라우저에서의 대화상자 동작.
 *
 * jsdom 단위 테스트로는 볼 수 없는 것들이다: 실제 Tab/ESC 키, 레이아웃(모바일 하단 시트),
 * 그리고 포커스가 정말 모달을 연 버튼으로 돌아오는지. 지원사의 핵심 흐름이라 E2E 로 고정한다.
 * (한때 이 모달은 손으로 짠 div 라 role="dialog"·포커스 트랩이 없었다 — accessibility §3.2)
 */
test.describe('활동 일지 모달 — 대화상자 접근성', () => {
    test('열면 포커스가 들어가고, ESC 로는 닫히지 않으며, 닫으면 연 버튼으로 돌아온다', async ({ page }) => {
        await signInAs(page, 'employee');
        await page.goto('/employee/today');

        const opener = page.getByRole('button', { name: `${BENEFICIARIES[0].name} 기록 추가` });
        await expect(opener).toBeVisible({ timeout: 15000 });
        await opener.click();

        const dialog = page.getByRole('dialog', { name: /활동 일지/ });
        await expect(dialog).toBeVisible();
        await expect(dialog).toHaveAttribute('aria-modal', 'true');
        // 열릴 때 포커스 이동
        await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);

        // 포커스 트랩 — Tab 을 여러 번 눌러도 모달 밖으로 나가지 않는다
        for (let i = 0; i < 25; i++) await page.keyboard.press('Tab');
        expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);

        // 자유 입력 모달 — ESC 한 번에 입력이 날아가지 않게 ESC 로는 닫지 않는다(§3.2 예외)
        await page.keyboard.press('Escape');
        await expect(dialog).toBeVisible();

        // 명시적 닫기 → 포커스가 연 버튼으로 복귀
        await dialog.getByRole('button', { name: '닫기' }).first().click();
        await expect(dialog).toBeHidden();
        await expect(opener).toBeFocused();
    });

    test('모바일 폭에서는 화면 아래에 붙는 시트로 열린다', async ({ page }) => {
        await page.setViewportSize({ width: 375, height: 812 });
        await signInAs(page, 'employee');
        await page.goto('/employee/today');

        await page.getByRole('button', { name: `${BENEFICIARIES[0].name} 기록 추가` }).click();
        const dialog = page.getByRole('dialog', { name: /활동 일지/ });
        await expect(dialog).toBeVisible();
        // 등장 애니메이션(fade-in·slide-up) 도중에 재면 카드가 아직 아래로 밀려 있다 — 끝난 뒤에 잰다
        await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));

        const box = await dialog.boundingBox();
        expect(box).not.toBeNull();
        // 하단 시트: 카드 아래 끝이 화면 아래 끝에 붙고, 좌우 여백이 없다
        expect(Math.round(box!.y + box!.height)).toBe(812);
        expect(Math.round(box!.x)).toBe(0);
        await page.screenshot({ path: 'test-results/record-modal-mobile.png' });
    });
});
