/**
 * useDialogFocus — 모달 대화상자의 키보드 포커스 관리.
 *
 * `ModalShell` 안에 있던 로직을 훅으로 뺐다. 인쇄 미리보기(`PrintViewShell`)처럼
 * `ModalShell` 의 backdrop/카드 마크업을 쓸 수 없는 전체 화면 대화상자도 같은
 * 동작을 갖게 하기 위해서다(accessibility 룰 §3).
 *
 * - **열릴 때 포커스 이동**: 컨테이너 안 첫 포커스 대상으로 옮긴다. 없으면 컨테이너 자체로
 *   (컨테이너에 `tabIndex={-1}` 이 있어야 한다).
 * - **포커스 트랩**: Tab/Shift+Tab 이 컨테이너 안에서 순환한다.
 * - **닫힐 때 포커스 복귀**: 모달을 연 그 요소로 되돌린다. 안 하면 포커스가 body 로
 *   떨어져 키보드 사용자는 처음부터 Tab 을 다시 눌러야 한다.
 */
import { useEffect, useRef, type RefObject } from 'react';

/**
 * 탭 순서에 실제로 들어가는 요소만 고른다.
 * `disabled`·`tabindex="-1"`·`aria-hidden` 은 셀렉터 단계에서, 숨겨진 요소는 아래
 * `isVisible` 로 제외한다 — 포함하면 포커스가 보이지 않는 곳으로 사라진다.
 */
const FOCUSABLE = [
    'a[href]',
    'button',
    'input',
    'select',
    'textarea',
    '[tabindex]',
].map((s) => `${s}:not([disabled]):not([tabindex="-1"]):not([aria-hidden="true"])`).join(',');

/**
 * 화면에 실제로 보이는가. `offsetParent === null` 로 판정하지 **않는다** —
 * 그 값은 position:fixed 요소에서도 null 이고, 레이아웃이 없는 jsdom 에서는 항상 null 이라
 * 테스트에서 모든 요소가 '숨겨진 것' 으로 걸러졌다.
 *
 * Tailwind 의 `hidden` 클래스처럼 스타일시트로 숨긴 것은 브라우저에서 getComputedStyle 이
 * display:none 을 보고하므로 제외된다. jsdom 은 스타일시트를 적용하지 않아 테스트에서는
 * 포함되지만, 트랩 로직 검증에는 영향이 없다.
 */
function isVisible(el: HTMLElement): boolean {
    if (el.hasAttribute('hidden')) return false;
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
}

function focusableWithin(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(isVisible);
}

export function useDialogFocus(containerRef: RefObject<HTMLElement | null>, isOpen: boolean): void {
    /** 모달을 연 요소. 닫힐 때 여기로 포커스를 되돌린다. */
    const openerRef = useRef<HTMLElement | null>(null);

    // 열릴 때 포커스 이동 + 닫힐 때 복귀.
    useEffect(() => {
        if (!isOpen) return;

        openerRef.current = document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;

        const container = containerRef.current;
        // children 이 그려진 뒤에 잡아야 한다 — 이 effect 는 커밋 후라 이미 그려져 있다.
        const first = container ? focusableWithin(container)[0] : undefined;
        (first ?? container)?.focus();

        return () => {
            // 열었던 요소가 화면에서 사라졌을 수도 있다(목록 항목 삭제 등) — 그때는 두고 온다.
            const opener = openerRef.current;
            if (opener && document.contains(opener)) opener.focus();
        };
    }, [isOpen, containerRef]);

    // 포커스 트랩 — Tab 이 컨테이너 밖으로 나가지 않게 양 끝에서 감싼다.
    useEffect(() => {
        if (!isOpen) return;
        const handler = (e: KeyboardEvent) => {
            if (e.key !== 'Tab') return;
            const container = containerRef.current;
            if (!container) return;

            const items = focusableWithin(container);
            if (items.length === 0) {
                // 포커스 대상이 없는 모달(안내문만 있는 경우) — 컨테이너에 묶어 둔다.
                e.preventDefault();
                container.focus();
                return;
            }

            const firstItem = items[0];
            const lastItem = items[items.length - 1];
            const active = document.activeElement;

            // 컨테이너 밖(또는 컨테이너 자체)에 포커스가 있으면 양 끝으로 끌어온다.
            if (!(active instanceof HTMLElement) || !container.contains(active) || active === container) {
                e.preventDefault();
                (e.shiftKey ? lastItem : firstItem).focus();
                return;
            }
            if (e.shiftKey && active === firstItem) {
                e.preventDefault();
                lastItem.focus();
            } else if (!e.shiftKey && active === lastItem) {
                e.preventDefault();
                firstItem.focus();
            }
        };
        document.addEventListener('keydown', handler);
        return () => document.removeEventListener('keydown', handler);
    }, [isOpen, containerRef]);
}
