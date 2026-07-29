import { create } from 'zustand';

export type ToastType = 'info' | 'success' | 'warning' | 'error';

export interface ToastOptions {
    duration?: number;
    actionLabel?: string;
    onAction?: () => void;
    /**
     * 같은 key 로 다시 띄우면 기존 토스트를 **교체**한다(쌓이지 않는다).
     * 자동 저장처럼 반복 발생하는 알림에 쓴다.
     */
    key?: string;
}

export interface ToastItem {
    id: number;
    message: string;
    type: ToastType;
    actionLabel: string | null;
    onAction: (() => void) | null;
    /** 교체 기준 키 (없으면 매번 새로 쌓인다) */
    key: string | null;
}

interface ToastState {
    toasts: ToastItem[];
    showToast: (message: string, type?: ToastType, options?: number | ToastOptions) => void;
    removeToast: (id: number) => void;
}

export const useToastStore = create<ToastState>((set) => ({
    toasts: [],
    showToast: (message, type = 'info', options = 3000) => {
        const id = Date.now() + Math.random();
        const config: Required<Pick<ToastOptions, 'duration'>> & ToastOptions =
            typeof options === 'number'
                ? { duration: options }
                : { duration: 5000, ...options };

        const key = config.key ?? null;
        set((state) => ({
            // 같은 key 의 기존 토스트는 걷어내고 새 것만 남긴다 → 반복 알림이 쌓이지 않는다.
            toasts: [...(key ? state.toasts.filter(t => t.key !== key) : state.toasts), {
                id,
                message,
                type,
                actionLabel: config.actionLabel || null,
                onAction: config.onAction || null,
                key,
            }]
        }));

        setTimeout(() => {
            set((state) => ({
                toasts: state.toasts.filter(t => t.id !== id)
            }));
        }, config.duration);
    },
    removeToast: (id) => set((state) => ({
        toasts: state.toasts.filter(t => t.id !== id)
    })),
}));
