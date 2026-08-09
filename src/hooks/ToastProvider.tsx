import { ReactNode } from 'react';
import { useToastStore, type ToastItem } from '../store/useToastStore';

export function ToastProviderWrapper({ children }: { children: ReactNode }) {
    const toasts = useToastStore(state => state.toasts);
    const removeToast = useToastStore(state => state.removeToast);

    const handleAction = (toast: ToastItem) => {
        removeToast(toast.id);
        if (toast.onAction) toast.onAction();
    };

    return (
        <>
            {children}
            {/*
              토스트는 alert()가 ESLint로 금지된 이 앱의 유일한 피드백 채널이다. 따라서 스크린리더에
              반드시 읽혀야 한다. 컨테이너를 항상 렌더해 라이브 리전을 미리 확보하고(내용이 삽입되는
              순간과 리전 생성이 겹치면 낭독이 누락된다), 오류는 assertive(role=alert), 나머지는
              polite(role=status)로 긴급도를 구분한다. 메시지 텍스트에는 aria-label 을 걸지 않는다 —
              걸면 라벨이 실제 메시지 내용을 덮어써 "알림 닫기"만 읽히고 정작 내용이 낭독되지 않는다.
            */}
            <div
                className="fixed right-4 z-[9999] flex flex-col gap-2 max-w-sm pointer-events-none"
                style={{ top: 'calc(1rem + env(safe-area-inset-top, 0px))' }}
                aria-live="polite"
                aria-atomic="false"
            >
                {toasts.map(toast => (
                    <div
                        key={toast.id}
                        role={toast.type === 'error' ? 'alert' : 'status'}
                        aria-live={toast.type === 'error' ? 'assertive' : 'polite'}
                        className={`
                            pointer-events-auto
                            px-4 py-3 rounded-lg shadow-lg text-white text-sm font-medium
                            animate-slide-in flex items-center gap-2
                            ${toast.type === 'error' ? 'bg-red-500' :
                                toast.type === 'success' ? 'bg-green-500' :
                                    toast.type === 'warning' ? 'bg-yellow-500 text-gray-900' :
                                        'bg-blue-500'}
                        `}
                    >
                        <span className="shrink-0" aria-hidden="true">
                            {toast.type === 'error' ? '❌' :
                                toast.type === 'success' ? '✅' :
                                    toast.type === 'warning' ? '⚠️' : 'ℹ️'}
                        </span>
                        <span className="flex-1">
                            {toast.message}
                        </span>
                        {toast.actionLabel && (
                            <button
                                onClick={() => handleAction(toast)}
                                className={`
                                    shrink-0 px-2 py-1 rounded text-xs font-bold
                                    transition-colors duration-150
                                    ${toast.type === 'warning'
                                        ? 'bg-gray-800 text-white hover:bg-gray-700'
                                        : 'bg-white/20 hover:bg-white/30'}
                                `}
                            >
                                {toast.actionLabel}
                            </button>
                        )}
                        <button
                            type="button"
                            aria-label="알림 닫기"
                            onClick={() => removeToast(toast.id)}
                            className={`
                                shrink-0 w-6 h-6 flex items-center justify-center rounded
                                text-base leading-none transition-colors duration-150
                                ${toast.type === 'warning'
                                    ? 'text-gray-800 hover:bg-black/10'
                                    : 'text-white/80 hover:text-white hover:bg-white/20'}
                            `}
                        >
                            <span aria-hidden="true">×</span>
                        </button>
                    </div>
                ))}
            </div>
        </>
    );
}
