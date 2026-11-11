import { useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { logger } from '../../lib/logger';
import { SW_CONTROLLER_CHANGED_EVENT } from '../../lib/pwaUpdate';

/** SW 업데이트 체크 간격 (10분) */
const SW_CHECK_INTERVAL = 10 * 60 * 1000;

/**
 * 새 버전 안내 — **사용자가 눌러야 적용된다** (registerType: 'prompt').
 *
 * ## 왜 자동 적용이 아닌가
 * 예전 설정(`autoUpdate` + injectManifest)에서는 새 SW 가 skipWaiting 을 하지 않아 `onNeedRefresh` 가
 * 불리지 않았고, 설치형 PWA 를 열어 둔 사용자에게는 **모든 창을 닫기 전까지 새 버전이 적용되지
 * 않았다.** 그렇다고 바로 활성화하면 `controllerchange` 새로고침이 살아나 활동기록·계획을 **작성하던
 * 중에 화면이 새로고침**된다. 그래서 새 버전이 오면 안내만 띄우고, 저장한 뒤 사용자가 누르게 한다.
 *
 * - [새로고침]: `updateSW(true)` → 대기 중인 SW 에 SKIP_WAITING(src/sw.ts) → 활성화되면 플러그인이
 *   **이 탭만** 새로고침한다.
 * - 다른 탭에서 먼저 적용해 이 탭의 SW 가 바뀐 경우(main.tsx 의 controllerchange)에는 자동으로
 *   새로고침하지 않고 같은 배너로 새로고침이 필요하다고만 알린다 — 그 탭에서 작성 중일 수 있다.
 */
export default function UpdatePrompt() {
    const [state, setState] = useState<'idle' | 'waiting' | 'activated'>('idle');
    const [dismissed, setDismissed] = useState(false);
    const updateRef = useRef<((reload?: boolean) => Promise<void>) | null>(null);

    useEffect(() => {
        let intervalId: ReturnType<typeof setInterval> | undefined;
        let registration: ServiceWorkerRegistration | undefined;

        updateRef.current = registerSW({
            onNeedRefresh() {
                logger.info('[PWA] 새 버전 감지 → 새로고침 안내');
                setState((s) => (s === 'activated' ? s : 'waiting'));
                setDismissed(false);
            },
            onOfflineReady() {
                logger.info('[PWA] 오프라인 사용 준비 완료');
            },
            onRegisteredSW(_swUrl, reg) {
                registration = reg;
                if (reg) {
                    // 10분마다 주기적 업데이트 체크
                    intervalId = setInterval(() => {
                        reg.update();
                    }, SW_CHECK_INTERVAL);
                }
            },
        });

        // 탭 복귀(visibility change) 시 즉시 SW 업데이트 체크 — 확인만 하고 적용은 사용자가 한다.
        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible' && registration) {
                registration.update();
            }
        };
        // 다른 탭이 새 버전을 적용해 이 탭의 SW 가 바뀌었다 — 이 탭의 화면은 옛 버전이다.
        const handleControllerChanged = () => {
            setState('activated');
            setDismissed(false);
        };
        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener(SW_CONTROLLER_CHANGED_EVENT, handleControllerChanged);

        return () => {
            if (intervalId) clearInterval(intervalId);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            window.removeEventListener(SW_CONTROLLER_CHANGED_EVENT, handleControllerChanged);
        };
    }, []);

    const handleRefresh = () => {
        if (state === 'activated' || !updateRef.current) {
            window.location.reload();
            return;
        }
        // updateSW(true)는 Promise를 반환 — 비동기 실패도 잡는다.
        Promise.resolve(updateRef.current(true)).catch(() => {
            // iOS Safari 에서 대기 중인 워커를 못 찾으면 InvalidStateError — 새로고침으로 대체
            logger.warn('[PWA] SW 업데이트 실패, 새로고침으로 대체');
            window.location.reload();
        });
    };

    if (state === 'idle' || dismissed) return null;

    return (
        <div
            role="status"
            aria-live="polite"
            className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[1000] w-[calc(100%-2rem)] max-w-md flex items-center gap-3 rounded-2xl bg-surface-900 dark:bg-surface-700 text-white shadow-xl px-4 py-3"
        >
            <p className="flex-1 text-sm leading-snug">
                {state === 'activated'
                    ? '새 버전이 적용되었습니다. 작성 중인 내용을 저장한 뒤 새로고침해 주세요.'
                    : '새 버전이 준비되었습니다. 작성 중인 내용을 저장한 뒤 새로고침해 주세요.'}
            </p>
            <button
                type="button"
                onClick={handleRefresh}
                className="min-h-[48px] shrink-0 rounded-xl bg-white text-primary-700 font-bold text-sm px-4 hover:bg-primary-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
                새로고침
            </button>
            <button
                type="button"
                onClick={() => setDismissed(true)}
                aria-label="새 버전 안내 닫기 (나중에 새로고침)"
                className="min-h-[48px] min-w-[48px] shrink-0 rounded-xl text-white/80 hover:text-white hover:bg-white/10 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            >
                나중에
            </button>
        </div>
    );
}
