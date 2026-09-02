/**
 * ModalShell — 모달의 backdrop + 중앙 정렬 + 카드 컨테이너를 공통화한 순수 구조 래퍼.
 *
 * 프로젝트 전반의 모달이 동일한 backdrop/컨테이너 마크업을 중복 작성하던 것을
 * 한곳으로 모은다. 헤더·바디·푸터는 children 으로 자유롭게 구성한다.
 *
 * 닫기 동작(ESC/backdrop 클릭·배경 스크롤 잠금)은 모달마다 제각각이거나 없었으므로,
 * 기본값을 모두 off 로 두어 기존 동작을 그대로 보존한다. 필요한 모달만 opt-in 한다.
 *
 * ## 접근성 (2026-09-02)
 * 아래는 **모든 모달에 항상** 적용된다 — 모달마다 opt-in 으로 두면 빠뜨리는 곳이 생기고,
 * 이 앱은 장애인 서비스라 접근성이 선택 사항이 아니다([accessibility 룰 §3](../../../.agent/rules/accessibility.md)).
 *
 * - `role="dialog"` + `aria-modal="true"` — 스크린리더가 배경을 읽지 않게 한다.
 * - **열릴 때 포커스 이동**: 카드 안 첫 포커스 대상으로 옮긴다. 없으면 카드 자체로.
 * - **포커스 트랩**: Tab/Shift+Tab 이 카드 안에서 순환한다.
 * - **닫힐 때 포커스 복귀**: 모달을 연 그 요소로 되돌린다. 안 하면 포커스가 body 로
 *   떨어져 키보드 사용자는 처음부터 Tab 을 다시 눌러야 한다.
 *
 * ⚠️ 트랩이 걸리면 ESC 가 없는 모달에서 키보드 사용자는 카드 안 '닫기' 버튼까지
 *    Tab 으로 가야 한다(WCAG 2.1.2 는 만족하지만 번거롭다). 그래서 소비부에는
 *    `onClose` 가 있으면 `closeOnEsc` 를 함께 넘기는 것을 권한다.
 * ⚠️ `closeOnBackdrop` 의 backdrop 버튼은 **탭 순서에서 뺀다**(`tabIndex={-1}` +
 *    `aria-hidden`). 화면 전체를 덮는 투명 버튼이라 그대로 두면 트랩의 첫 정지점이
 *    되고, 스크린리더에는 정체를 알 수 없는 '닫기' 버튼으로 읽힌다.
 */
import { useEffect, useRef } from 'react';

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

interface ModalShellProps {
    /** 열림 여부. false 면 아무것도 렌더하지 않는다. */
    isOpen: boolean;
    children: React.ReactNode;
    /** ESC/backdrop 닫기를 사용할 때 호출된다. */
    onClose?: () => void;
    /** Tailwind max-width 클래스(완전한 클래스명). 기본 'max-w-lg' */
    maxWidthClass?: string;
    /** backdrop z-index 클래스. 중첩 모달은 'z-[80]' 'z-[100]' 등 지정. 기본 'z-50' */
    zIndexClass?: string;
    /** 카드 컨테이너에 추가할 클래스(높이 등). 예: 'h-[90vh]', 'max-h-[80vh]' */
    containerClassName?: string;
    /** backdrop 에 추가할 클래스 */
    backdropClassName?: string;
    /** backdrop(바깥 영역) 클릭 시 onClose 호출. 기본 false */
    closeOnBackdrop?: boolean;
    /** ESC 키 입력 시 onClose 호출. 기본 false */
    closeOnEsc?: boolean;
    /** 모달 제목을 읽어 주는 요소의 id. 헤더 `<h2 id="...">` 를 가리키면 좋다. */
    ariaLabelledBy?: string;
    /** 제목 요소에 id 를 달기 어려울 때 쓰는 대체 라벨 */
    ariaLabel?: string;
}

export default function ModalShell({
    isOpen,
    children,
    onClose,
    maxWidthClass = 'max-w-lg',
    zIndexClass = 'z-50',
    containerClassName = '',
    backdropClassName = '',
    closeOnBackdrop = false,
    closeOnEsc = false,
    ariaLabelledBy,
    ariaLabel,
}: ModalShellProps) {
    const cardRef = useRef<HTMLDivElement>(null);
    /** 모달을 연 요소. 닫힐 때 여기로 포커스를 되돌린다. */
    const openerRef = useRef<HTMLElement | null>(null);

    useEffect(() => {
        if (!isOpen || !closeOnEsc) return;
        const handler = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose?.();
        };
        document.addEventListener('keydown', handler);
        return () => document.removeEventListener('keydown', handler);
    }, [isOpen, closeOnEsc, onClose]);

    // 열릴 때 포커스 이동 + 닫힐 때 복귀.
    useEffect(() => {
        if (!isOpen) return;

        openerRef.current = document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;

        const card = cardRef.current;
        // children 이 그려진 뒤에 잡아야 한다 — 이 effect 는 커밋 후라 이미 그려져 있다.
        const first = card ? focusableWithin(card)[0] : undefined;
        (first ?? card)?.focus();

        return () => {
            // 열었던 요소가 화면에서 사라졌을 수도 있다(목록 항목 삭제 등) — 그때는 두고 온다.
            const opener = openerRef.current;
            if (opener && document.contains(opener)) opener.focus();
        };
    }, [isOpen]);

    // 포커스 트랩 — Tab 이 카드 밖으로 나가지 않게 양 끝에서 감싼다.
    useEffect(() => {
        if (!isOpen) return;
        const handler = (e: KeyboardEvent) => {
            if (e.key !== 'Tab') return;
            const card = cardRef.current;
            if (!card) return;

            const items = focusableWithin(card);
            if (items.length === 0) {
                // 포커스 대상이 없는 모달(안내문만 있는 경우) — 카드에 묶어 둔다.
                e.preventDefault();
                card.focus();
                return;
            }

            const firstItem = items[0];
            const lastItem = items[items.length - 1];
            const active = document.activeElement;

            // 카드 밖(또는 카드 자체)에 포커스가 있으면 양 끝으로 끌어온다.
            if (!(active instanceof HTMLElement) || !card.contains(active) || active === card) {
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
    }, [isOpen]);

    if (!isOpen) return null;

    return (
        <div
            className={`fixed inset-0 ${zIndexClass} flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-fade-in ${backdropClassName}`}
        >
            {closeOnBackdrop && (
                <button
                    type="button"
                    // 화면 전체를 덮는 투명 버튼이라 탭 순서·스크린리더에서 뺀다.
                    // 키보드 닫기는 closeOnEsc 와 카드 안 '닫기' 버튼이 담당한다.
                    tabIndex={-1}
                    aria-hidden="true"
                    className="absolute inset-0 cursor-default"
                    onClick={() => onClose?.()}
                />
            )}
            <div
                ref={cardRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={ariaLabelledBy}
                aria-label={ariaLabelledBy ? undefined : ariaLabel}
                // 포커스 대상이 없을 때 카드 자체가 포커스를 받는다(트랩의 최후 정지점).
                tabIndex={-1}
                className={`relative bg-white dark:bg-surface-900 rounded-2xl shadow-xl w-full ${maxWidthClass} overflow-hidden flex flex-col ${containerClassName}`}
            >
                {children}
            </div>
        </div>
    );
}
