import { useEffect, useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useAppCheckBlocked } from '../../hooks/useAppCheckBlocked';

/**
 * 캐시된 화면은 떠 있지만 App Check 가 막혀 서버 요청이 거부되는 동안의 상단 안내.
 *
 * 사용자 정보까지 못 읽은 경우는 AuthGuard 가 `AppCheckBlockedScreen` 전체 화면으로 처리한다.
 * 이 배너는 그 앞 단계 — 화면은 보이는데 저장·조회가 조용히 실패하는 상태를 알린다
 * (배경: `src/lib/appCheckStatus.ts`). 로그인 전 화면에는 띄우지 않는다.
 * 오프라인이면 OfflineBanner 가 같은 자리를 쓰므로 양보한다.
 */
export default function AppCheckBlockedBanner() {
    const { user, userData } = useAuth();
    const blocked = useAppCheckBlocked();
    const [online, setOnline] = useState(() => navigator.onLine);

    useEffect(() => {
        const update = () => setOnline(navigator.onLine);
        window.addEventListener('online', update);
        window.addEventListener('offline', update);
        return () => {
            window.removeEventListener('online', update);
            window.removeEventListener('offline', update);
        };
    }, []);

    // 사용자 정보가 없으면 AuthGuard 의 전체 화면이 이미 같은 안내를 하고 있다.
    if (!blocked || !user || !userData || !online) return null;

    return (
        <div
            role="alert"
            aria-live="assertive"
            className="fixed top-0 left-0 right-0 z-[9999] bg-amber-500 dark:bg-amber-600 text-white text-center py-2 px-4 text-sm font-medium flex flex-wrap items-center justify-center gap-x-2 animate-fade-in"
        >
            <span>보안 확인(reCAPTCHA)이 차단되어 저장·조회가 되지 않습니다.</span>
            <span>광고 차단 확장 프로그램이나 기관 방화벽을 확인한 뒤</span>
            <button
                type="button"
                onClick={() => window.location.reload()}
                className="underline font-semibold min-h-[48px] px-2"
                aria-label="페이지를 새로고침해 다시 시도"
            >
                새로고침
            </button>
        </div>
    );
}
