/**
 * ConfirmModal — 범용 확인/입력 모달
 * - type="confirm": 단순 확인/취소 (삭제, 복원 등)
 * - type="input": 텍스트 입력 + 확인/취소 (폐차 사유 등)
 */
import { useState, useEffect, useRef, useCallback, useId } from 'react';

interface Props {
    open: boolean;
    title?: string;
    message?: string;
    type?: 'confirm' | 'input';
    inputLabel?: string;
    inputPlaceholder?: string;
    inputDefault?: string;
    confirmText?: string;
    cancelText?: string;
    confirmColor?: 'primary' | 'danger' | 'warning';
    onConfirm?: (value?: string) => void;
    onCancel?: () => void;
}

export default function ConfirmModal({
    open,
    title,
    message,
    type = 'confirm',
    inputLabel,
    inputPlaceholder = '',
    inputDefault = '',
    confirmText = '확인',
    cancelText = '취소',
    confirmColor = 'primary',
    onConfirm,
    onCancel,
}: Props) {
    const [inputValue, setInputValue] = useState(inputDefault);
    // label ↔ input 연결용 id. 전역에 하나만 마운트되는 컴포넌트지만, id 를 손으로 박으면
    // 두 개가 겹치는 순간 label 이 엉뚱한 input 을 가리킨다.
    const inputId = useId();
    const inputRef = useRef<HTMLInputElement>(null);
    const confirmBtnRef = useRef<HTMLButtonElement>(null);
    const dialogRef = useRef<HTMLDivElement>(null);

    // 모달 열릴 때 기본값 초기화 + 포커스
     
    // 닫힐 때 포커스를 연 요소로 되돌린다 — 안 하면 body 로 떨어져 키보드 사용자가
    // 처음부터 Tab 을 다시 눌러야 한다(ModalShell·useDialogFocus 와 같은 동작).
    useEffect(() => {
        if (!open) return;
        const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        return () => {
            if (opener && document.contains(opener)) opener.focus();
        };
    }, [open]);

    useEffect(() => {
        if (open) {
            setInputValue(inputDefault);
            // input 타입이면 다음 렌더 후 input 포커스, 아니면 확인 버튼 포커스
            setTimeout(() => {
                if (type === 'input') inputRef.current?.focus();
                else confirmBtnRef.current?.focus();
            }, 50);
        }
    }, [open, inputDefault, type]);
     

    // 포커스 트랩: Tab 키로 모달 내부에서만 순환
    const handleTrapFocus = useCallback((e: KeyboardEvent) => {
        if (e.key !== 'Tab' || !dialogRef.current) return;
        const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
            'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
            e.preventDefault(); last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault(); first.focus();
        }
    }, []);

    useEffect(() => {
        if (!open) return;
        window.addEventListener('keydown', handleTrapFocus);
        return () => window.removeEventListener('keydown', handleTrapFocus);
    }, [open, handleTrapFocus]);

    // ESC 키로 닫기
    useEffect(() => {
        if (!open) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onCancel?.();
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [open, onCancel]);

    if (!open) return null;

    const handleConfirm = () => {
        if (type === 'input') {
            onConfirm?.(inputValue);
        } else {
            onConfirm?.();
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') handleConfirm();
    };

    const btnColors = {
        primary: 'btn-primary',
        danger: 'bg-red-500 hover:bg-red-600 text-white dark:bg-red-600 dark:hover:bg-red-700',
        warning: 'bg-amber-500 hover:bg-amber-600 text-white dark:bg-amber-600 dark:hover:bg-amber-700',
    };

    return (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/40">
            <button type="button" aria-label="취소" className="absolute inset-0 cursor-default" onClick={onCancel} />
            <div ref={dialogRef} className="relative glass-card p-6 w-full max-w-sm animate-scale-in" role="dialog" aria-modal="true" aria-labelledby="confirm-modal-title" aria-describedby="confirm-modal-desc">
                {title && (
                    <h3 id="confirm-modal-title" className="text-lg font-semibold text-surface-900 dark:text-surface-100 mb-2">{title}</h3>
                )}
                {message && (
                    <p id="confirm-modal-desc" className="text-sm text-surface-600 dark:text-surface-300 mb-4 whitespace-pre-line">{message}</p>
                )}
                {type === 'input' && (
                    <div className="mb-4">
                        {/*
                            htmlFor ↔ id 로 실제 연결한다. 예전에는 <label> 이 어떤 input 도
                            가리키지 않아 스크린리더가 "편집, 빈 텍스트" 만 읽었다
                            (jest-axe 의 label 규칙에 잡힌 실제 위반이다).
                            inputLabel 이 없는 호출부(반려 사유 등)를 위해 title·message 를
                            대체 라벨로 쓴다 — 라벨 없는 입력칸을 남기지 않는다.
                        */}
                        {inputLabel && <label htmlFor={inputId} className="label">{inputLabel}</label>}
                        <input
                            id={inputId}
                            ref={inputRef}
                            type="text"
                            value={inputValue}
                            onChange={e => setInputValue(e.target.value)}
                            onKeyDown={handleKeyDown}
                            className="input"
                            placeholder={inputPlaceholder}
                            aria-label={inputLabel ? undefined : (title || message || '입력')}
                        />
                    </div>
                )}
                <div className="flex gap-3">
                    <button type="button" onClick={onCancel} className="btn-secondary flex-1">{cancelText}</button>
                    <button
                        ref={confirmBtnRef}
                        type="button"
                        onClick={handleConfirm}
                        className={`flex-1 px-4 py-2.5 rounded-xl font-medium transition-all ${btnColors[confirmColor] || btnColors.primary}`}
                    >
                        {confirmText}
                    </button>
                </div>
            </div>
        </div>
    );
}
