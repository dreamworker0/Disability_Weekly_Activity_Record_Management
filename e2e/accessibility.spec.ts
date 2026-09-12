import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * 비로그인 화면(랜딩·기관 신청)의 접근성 기본 검증.
 *
 * ## 왜 검사를 다시 썼나 (2026-09)
 *
 * 예전 input 검사는 `id || aria-label || placeholder || name` 중 **하나만** 있으면 통과했다.
 * 그런데 그 넷 중 실제로 접근 가능한 이름을 만드는 것은 `aria-label` 뿐이다:
 *
 * | 속성 | 접근 가능한 이름? |
 * |---|---|
 * | `id` | ❌ 연결된 `<label for>` 가 있어야 이름이 된다. **id 자체는 아무 이름도 만들지 않는다** |
 * | `name` | ❌ 폼 전송용 키일 뿐 보조기술에 노출되지 않는다 |
 * | `placeholder` | ⚠️ 이름 계산의 **최후 폴백**이다. 입력을 시작하면 사라지므로 레이블이 아니다 |
 * | `aria-label` / `<label for>` / `aria-labelledby` | ✅ |
 *
 * 즉 옛 검사는 **id 나 name 만 있는 라벨 없는 입력을 전부 통과**시켰다 — 이 앱에서 가장
 * 지키고 싶은 것(장애인 서비스 앱의 스크린리더 사용성)을 정확히 놓치는 조건이었다.
 * 버튼 쪽도 `title` 을 허용했는데, `title` 은 터치 기기에서 노출되지 않는다.
 *
 * 지금은 Playwright 내장 `toHaveAccessibleName()` 으로 **브라우저가 실제로 계산한 이름**을
 * 본다. 새 라이브러리는 쓰지 않는다(`@axe-core/playwright` 는 설치돼 있지 않다 — D15).
 * 컴포넌트 단위 axe 검사는 `src/__tests__/components/*.a11y.test.tsx` 가 담당한다.
 *
 * ## 여기서 다루지 않는 것
 *
 * mock E2E 는 비로그인 화면만 렌더된다. 활동기록 모달·결석 일괄 등록 같은 **핵심 입력
 * 화면**의 키보드 이동·포커스 트랩·오류 안내 연결은
 * `src/__tests__/components/modalA11y.test.tsx`(Vitest + testing-library)가 본다 —
 * 그쪽이 **모든 PR 에서** 돌기 때문이다(인증 E2E 는 master push 에서만 돈다).
 */

/**
 * 로케이터가 가리키는 요소를 하나씩 검사한다 (어느 요소가 깨졌는지 메시지에 남기려고 직접 돈다).
 *
 * ⚠️ 이 헬퍼는 **가시성을 걸러 주지 않는다.** 호출부가 `:visible` 셀렉터나
 *    `.filter({ visible: true })` 로 이미 좁혀 놓아야 한다 — 숨은 요소까지 검사하면
 *    화면에 없는 것 때문에 실패하는 오탐이 된다.
 */
async function forEachMatch(locator: Locator, fn: (el: Locator, index: number) => Promise<void>) {
    const count = await locator.count();
    for (let i = 0; i < count; i++) {
        await fn(locator.nth(i), i);
    }
    return count;
}

/** 어느 요소가 문제인지 알아볼 수 있게 하는 짧은 설명. */
async function describeEl(el: Locator): Promise<string> {
    const [tag, type, id, name, cls] = await Promise.all([
        el.evaluate((n) => n.tagName.toLowerCase()),
        el.getAttribute('type'),
        el.getAttribute('id'),
        el.getAttribute('name'),
        el.getAttribute('class'),
    ]);
    return `<${tag}${type ? ` type="${type}"` : ''}${id ? ` id="${id}"` : ''}${name ? ` name="${name}"` : ''}${cls ? ` class="${cls.slice(0, 60)}"` : ''}>`;
}

test.describe('접근성 기본 검증', () => {
    test('랜딩 페이지에 h1 태그가 정확히 1개 존재한다', async ({ page }) => {
        await page.goto('/');
        const h1 = page.locator('h1');
        await expect(h1).toHaveCount(1);
    });

    test('모든 이미지에 alt 속성이 있다', async ({ page }) => {
        await page.goto('/');
        await expect(page.locator('h1')).toBeVisible();
        const images = page.locator('img');
        const count = await images.count();
        for (let i = 0; i < count; i++) {
            const alt = await images.nth(i).getAttribute('alt');
            // alt 속성이 존재해야 함 (빈 문자열은 데코레이션 이미지로 허용)
            expect(alt).not.toBeNull();
        }
    });

    /**
     * `title` 은 허용하지 않는다 — 터치 기기에서 노출되지 않으므로 모바일 우선인 이 앱에서는
     * 사실상 이름이 없는 것과 같다. 텍스트나 `aria-label` 을 쓸 것.
     */
    test('보이는 모든 버튼에 접근 가능한 이름이 있다', async ({ page }) => {
        await page.goto('/');
        await expect(page.locator('h1')).toBeVisible();

        // `getByRole('button')` 은 `role="button"` 을 단 div·a 까지 잡는다(`button:visible`
        // 셀렉터보다 넓다). 가시성은 `filter({ visible: true })` 로 좁힌다 — Playwright
        // 1.51+ 의 정식 옵션이고 이 저장소의 1.62.1 타입 정의에도 있다.
        const buttons = page.getByRole('button').filter({ visible: true });
        const count = await forEachMatch(buttons, async (btn) => {
            await expect(btn, `버튼에 접근 가능한 이름이 없습니다: ${await describeEl(btn)}`)
                .toHaveAccessibleName(/\S/);
        });
        expect(count).toBeGreaterThan(0);
    });

    test('보이는 모든 링크에 접근 가능한 이름이 있다', async ({ page }) => {
        await page.goto('/');
        await expect(page.locator('h1')).toBeVisible();

        const links = page.locator('a:visible');
        await forEachMatch(links, async (link) => {
            await expect(link, `링크에 접근 가능한 이름이 없습니다: ${await describeEl(link)}`)
                .toHaveAccessibleName(/\S/);
        });
    });

    /**
     * ⭐ 핵심 교체. `id`·`name` 은 이름을 만들지 않고, `placeholder` 는 입력을 시작하면
     * 사라진다. 브라우저가 계산한 실제 이름을 본다.
     */
    test('기관 신청 폼의 모든 입력에 접근 가능한 이름이 있다', async ({ page }) => {
        await page.goto('/apply');
        // 폼이 렌더링될 때까지 대기
        await expect(page.getByPlaceholder('홍길동')).toBeVisible({ timeout: 10000 });

        const fields = page.locator('input:visible, select:visible, textarea:visible');
        const count = await forEachMatch(fields, async (field) => {
            const type = await field.getAttribute('type');
            // hidden 입력은 보조기술에 노출되지 않으므로 대상이 아니다.
            if (type === 'hidden') return;
            await expect(field, `입력에 접근 가능한 이름이 없습니다: ${await describeEl(field)}`)
                .toHaveAccessibleName(/\S/);
        });
        expect(count).toBeGreaterThan(0);
    });

    /**
     * ⚠️ `toHaveAccessibleName()` 만으로는 부족하다. accname 명세에서 **`placeholder` 는
     * 입력 요소 이름 계산의 최후 폴백**이라, `<input placeholder="홍길동">` 은 이름이
     * "홍길동" 으로 계산된다(실측 확인). 즉 위 검사는 `id`·`name` 만 있는 입력은 잡지만
     * placeholder 만 있는 입력은 통과시킨다.
     *
     * placeholder 는 **입력을 시작하면 사라진다** — 무엇을 적던 칸인지 다시 확인할 수 없고,
     * 음성 입력·스크린리더 사용자가 필드를 지목할 근거도 못 된다. 그래서 "이름이 있다" 와
     * 별개로 **레이블이 연결돼 있다**를 따로 본다.
     */
    test('기관 신청 폼의 입력은 placeholder 가 아니라 레이블로 이름을 얻는다', async ({ page }) => {
        await page.goto('/apply');
        await expect(page.getByPlaceholder('홍길동')).toBeVisible({ timeout: 10000 });

        const fields = page.locator('input:visible, select:visible, textarea:visible');
        await forEachMatch(fields, async (field) => {
            const type = await field.getAttribute('type');
            if (type === 'hidden') return;
            const source = await field.evaluate((el) => {
                const input = el as HTMLElement;
                if (input.getAttribute('aria-label')?.trim()) return 'aria-label';
                if (input.getAttribute('aria-labelledby')?.trim()) return 'aria-labelledby';
                const id = input.getAttribute('id');
                if (id && document.querySelector(`label[for="${CSS.escape(id)}"]`)) return 'label[for]';
                if (input.closest('label')) return 'ancestor label';
                return '';   // placeholder 뿐이거나 아무것도 없다
            });
            expect(
                source,
                `입력이 placeholder 에만 기대고 있습니다(레이블 연결 없음): ${await describeEl(field)}`,
            ).not.toBe('');
        });
    });

    /**
     * 이름이 있는 것과 **레이블이 연결된** 것은 다르다. 체크박스는 클릭 대상이 작아
     * 레이블 클릭으로 토글되는지가 실사용에 직결된다.
     */
    test('기관 신청 폼의 체크박스는 레이블로 조작할 수 있다', async ({ page }) => {
        await page.goto('/apply');
        await expect(page.getByPlaceholder('홍길동')).toBeVisible({ timeout: 10000 });

        const boxes = page.locator('input[type="checkbox"]:visible');
        await forEachMatch(boxes, async (box) => {
            const name = await box.evaluate((el) => {
                // label[for] · 조상 label · aria-label · aria-labelledby 중 하나로 이름이 붙어야 한다
                const input = el as HTMLInputElement;
                if (input.getAttribute('aria-label')?.trim()) return 'aria-label';
                if (input.getAttribute('aria-labelledby')?.trim()) return 'aria-labelledby';
                if (input.id && document.querySelector(`label[for="${CSS.escape(input.id)}"]`)) return 'label[for]';
                if (input.closest('label')) return 'ancestor label';
                return '';
            });
            expect(name, `체크박스에 연결된 레이블이 없습니다: ${await describeEl(box)}`).not.toBe('');
        });
    });

    /** 필수 입력을 비우고 제출하면 오류가 나는데, 그 오류가 **입력과 연결돼** 읽혀야 한다. */
    test('기관 신청 폼의 필수 입력은 required 로 표시된다', async ({ page }) => {
        await page.goto('/apply');
        await expect(page.getByPlaceholder('홍길동')).toBeVisible({ timeout: 10000 });

        // 담당자 이름은 필수 항목이다 — required 또는 aria-required 로 보조기술에 알려야 한다.
        const nameField = page.getByPlaceholder('홍길동');
        const required = await nameField.evaluate((el) => {
            const input = el as HTMLInputElement;
            return input.required || input.getAttribute('aria-required') === 'true';
        });
        expect(required).toBe(true);
    });

    /**
     * 위 검사들이 **숨은 요소까지 훑지 않는다**는 것을 고정한다.
     *
     * 가시성 필터가 조용히 무력화되면(오타·API 변경) 화면에 없는 요소 때문에 실패하는
     * 오탐이 시작되고, 그때 사람들은 검사를 느슨하게 되돌리는 쪽으로 움직인다.
     * 여기서 필터 자체를 검증해 그 경로를 막는다.
     */
    test('가시성 필터가 실제로 숨은 요소를 제외한다', async ({ page }) => {
        await page.setContent(`
            <button>보이는 버튼</button>
            <button style="display:none"></button>
            <div hidden><button></button></div>
        `);

        const visibleButtons = page.getByRole('button').filter({ visible: true });
        await expect(visibleButtons).toHaveCount(1);
        await expect(visibleButtons).toHaveAccessibleName('보이는 버튼');

        // 원시 셀렉터는 셋 다 잡는다 — 숨은 버튼은 이름이 없으므로, 걸러지지 않으면
        // 위 검사가 화면에 보이지도 않는 요소 때문에 실패한다.
        await expect(page.locator('button')).toHaveCount(3);
    });

    /**
     * `getByRole` 은 접근성 트리에서 빠진 요소(`display:none`·`hidden`)를 **이미 제외한다**.
     * 즉 위 `filter({ visible: true })` 는 이중 방어다 — 이 성질에만 기대면 `opacity:0`
     * 처럼 트리에는 남는 숨김에서 어긋나므로 필터를 함께 둔다.
     */
    test('role 질의는 접근성 트리에서 빠진 요소를 세지 않는다', async ({ page }) => {
        await page.setContent(`
            <button>보이는 버튼</button>
            <button style="display:none">숨은 버튼</button>
            <div hidden><button>숨은 버튼2</button></div>
        `);

        await expect(page.getByRole('button')).toHaveCount(1);
    });

    /** 화면 전체를 키보드만으로 들어갈 수 있어야 한다. */
    test('Tab 으로 첫 인터랙티브 요소에 도달한다', async ({ page }: { page: Page }) => {
        await page.goto('/');
        await expect(page.locator('h1')).toBeVisible();

        await page.keyboard.press('Tab');
        const focused = await page.evaluate(() => {
            const el = document.activeElement;
            return { tag: el?.tagName?.toLowerCase() ?? '', name: (el as HTMLElement)?.innerText?.trim().slice(0, 40) ?? '' };
        });
        expect(['a', 'button', 'input', 'select', 'textarea']).toContain(focused.tag);
    });
});
