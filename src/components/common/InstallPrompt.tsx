import { useState, useEffect, useRef } from 'react';
import { getAnalyticsInstance } from '../../lib/firebase';
import { usePwaInstall } from '../../hooks/usePwaInstall';

// BeforeInstallPromptEvent·Navigator.standalone 타입은 src/vite-env.d.ts 에 있다.

/**
 * PWA 설치 유도 배너 (안드로이드 Chrome 전용).
 *
 * beforeinstallprompt 캡처는 진입점(`src/lib/pwaInstall.ts`)이 맡고 이 컴포넌트는
 * 그 상태를 구독만 한다 — 여기서 직접 리스너를 걸면 마운트가 이벤트보다 늦은 경우
 * (main.tsx 가 Auth 확인 후에야 React 를 띄우므로 흔하다) 배너가 영영 뜨지 않는다.
 *
 * standalone 모드이거나 이미 설치된 경우 표시하지 않는다.
 *
 * Firebase Analytics 이벤트:
 * - pwa_install_prompt_shown : 설치 프롬프트가 사용자에게 표시됨
 * - pwa_install_accepted     : 사용자가 설치 버튼을 눌러 설치 완료
 * - pwa_install_dismissed    : 사용자가 설치를 거절(네이티브 프롬프트에서)
 * - pwa_install_banner_closed: 사용자가 배너 닫기(✕) 클릭
 * - pwa_installed             : 브라우저가 앱 설치 완료를 알림
 */
const DISMISS_KEY = 'pwa-install-dismissed-at';
const TWO_WEEKS_MS = 14 * 24 * 60 * 60 * 1000; // 2주(밀리초)

/** Analytics에 이벤트를 안전하게 전송 (인스턴스 미초기화 시 무시) */
function logPwaEvent(name: string) {
    try {
        const analytics = getAnalyticsInstance();
        if (!analytics) return;
        import('firebase/analytics').then(({ logEvent }) => {
            logEvent(analytics, name);
        });
    } catch { /* Analytics 미사용 환경 무시 */ }
}

/** 이미 설치돼 앱처럼 실행 중이면 배너를 띄울 이유가 없다. */
function isStandalone(): boolean {
    if (window.matchMedia?.('(display-mode: standalone)')?.matches) return true;
    return Boolean(navigator.standalone); // iOS standalone
}

/** 2주 이내에 닫기를 누른 적이 있으면 다시 띄우지 않는다. */
function isRecentlyDismissed(): boolean {
    const dismissedAt = localStorage.getItem(DISMISS_KEY);
    return Boolean(dismissedAt && Date.now() - Number(dismissedAt) < TWO_WEEKS_MS);
}

export default function InstallPrompt() {
    const { canInstall, installed, promptInstall } = usePwaInstall();
    // 마운트 시점에 한 번만 판정한다 — 렌더마다 localStorage 를 읽지 않기 위해서다.
    const [dismissed, setDismissed] = useState(isRecentlyDismissed);
    const shownLoggedRef = useRef(false);
    const installedLoggedRef = useRef(false);

    const show = canInstall && !dismissed && !isStandalone();

    // 배너가 실제로 보인 순간에 한 번만 기록한다(토글될 때마다 중복 전송 방지).
    useEffect(() => {
        if (show && !shownLoggedRef.current) {
            shownLoggedRef.current = true;
            logPwaEvent('pwa_install_prompt_shown');
        }
    }, [show]);

    useEffect(() => {
        if (installed && !installedLoggedRef.current) {
            installedLoggedRef.current = true;
            logPwaEvent('pwa_installed');
        }
    }, [installed]);

    const handleInstall = async () => {
        const outcome = await promptInstall();
        if (outcome === 'accepted') {
            logPwaEvent('pwa_install_accepted');
        } else if (outcome === 'dismissed') {
            logPwaEvent('pwa_install_dismissed');
        }
        // 'unavailable' 은 기록하지 않는다 — 사용자의 선택이 아니라 프롬프트 부재다.
        // 어느 경우든 프롬프트는 소비돼 canInstall 이 false 가 되므로 배너는 닫힌다.
    };

    const handleDismiss = () => {
        logPwaEvent('pwa_install_banner_closed');
        localStorage.setItem(DISMISS_KEY, String(Date.now()));
        setDismissed(true);
    };

    if (!show) return null;

    return (
        <div
            style={{
                position: 'fixed',
                bottom: '4.5rem',
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 9998,
                background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
                color: 'white',
                borderRadius: '0.875rem',
                boxShadow: '0 8px 30px rgba(37, 99, 235, 0.35)',
                padding: '0.875rem 1.25rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.75rem',
                maxWidth: '92vw',
                width: 'max-content',
                animation: 'installSlideUp 0.35s ease-out',
            }}
        >
            <span style={{ fontSize: '1.5rem', lineHeight: 1 }}>📲</span>
            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: '0.875rem', fontWeight: 600 }}>
                    홈 화면에 추가
                </div>
                <div style={{ fontSize: '0.75rem', opacity: 0.85, marginTop: '0.125rem' }}>
                    앱처럼 빠르게 실행할 수 있습니다
                </div>
            </div>
            <button
                onClick={handleInstall}
                style={{
                    backgroundColor: 'white',
                    color: '#1d4ed8',
                    border: 'none',
                    borderRadius: '0.5rem',
                    padding: '0.4rem 0.875rem',
                    fontSize: '0.8rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                }}
            >
                설치
            </button>
            <button
                onClick={handleDismiss}
                style={{
                    background: 'none',
                    border: 'none',
                    color: 'rgba(255,255,255,0.7)',
                    cursor: 'pointer',
                    fontSize: '1rem',
                    padding: '0.25rem',
                    lineHeight: 1,
                    flexShrink: 0,
                }}
                aria-label="닫기"
            >
                ✕
            </button>
            <style>{`
                @keyframes installSlideUp {
                    from { opacity: 0; transform: translateX(-50%) translateY(1rem); }
                    to   { opacity: 1; transform: translateX(-50%) translateY(0); }
                }
            `}</style>
        </div>
    );
}
