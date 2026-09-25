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
import { useDialogFocus } from '../../hooks/useDialogFocus';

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
    useEffect(() => {
        if (!isOpen || !closeOnEsc) return;
        const handler = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose?.();
        };
        document.addEventListener('keydown', handler);
        return () => document.removeEventListener('keydown', handler);
    }, [isOpen, closeOnEsc, onClose]);

    // 포커스 이동·트랩·복귀 (PrintViewShell 과 공유)
    useDialogFocus(cardRef, isOpen);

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
