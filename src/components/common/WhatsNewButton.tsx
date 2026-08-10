/**
 * WhatsNewButton — 헤더의 '새 소식' 진입점 + 안 본 소식 배지.
 *
 * 업데이트 소식은 로그인 전 화면(LoginPage 푸터·PublicNav)에서만 닿아 있어,
 * 매일 앱을 쓰는 관리자·직원에게는 사실상 전달되지 않았다. 여기가 그 다리다.
 *
 * 발송 행위가 없다는 것이 이 방식의 핵심이다 — 릴리스 노트를 쓰는 것 자체가
 * 공지가 되므로 "배포는 했는데 공지를 깜빡함"이 생기지 않는다.
 */
import { Suspense, lazy, useState } from 'react';
import { useNewReleaseNotice } from '../../hooks/useNewReleaseNotice';

// 릴리스 본문(RELEASE_NOTES)은 계속 쌓이므로 열었을 때만 받는다.
const ReleaseNotesModal = lazy(() => import('./ReleaseNotesModal'));

export default function WhatsNewButton() {
    const { hasUnseen, markSeen } = useNewReleaseNotice();
    const [isOpen, setIsOpen] = useState(false);

    const open = () => {
        setIsOpen(true);
        // 열자마자 확인 처리한다 — 닫기까지 기다리면 강제 종료·새로고침 때
        // 같은 소식이 계속 다시 뜬다.
        void markSeen();
    };

    return (
        <>
            <button
                type="button"
                onClick={open}
                title="업데이트 소식"
                aria-label={hasUnseen ? '업데이트 소식 — 새로운 소식이 있습니다' : '업데이트 소식'}
                className="btn-icon relative text-surface-500 dark:text-surface-400 hover:text-primary-600 dark:hover:text-primary-400"
            >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 7.5h1.5m-1.5 3h1.5m-7.5 3h7.5m-7.5 3h7.5m3-9h3.375c.621 0 1.125.504 1.125 1.125V18a2.25 2.25 0 0 1-2.25 2.25M16.5 7.5V18a2.25 2.25 0 0 0 2.25 2.25M16.5 7.5V4.875c0-.621-.504-1.125-1.125-1.125H4.125C3.504 3.75 3 4.254 3 4.875V18a2.25 2.25 0 0 0 2.25 2.25h13.5M6 7.5h3v3H6v-3Z" />
                </svg>
                {hasUnseen && (
                    <span
                        aria-hidden="true"
                        className="absolute top-1 right-1 w-2 h-2 rounded-full bg-red-500 ring-2 ring-white dark:ring-surface-900"
                    />
                )}
            </button>

            {isOpen && (
                <Suspense fallback={null}>
                    <ReleaseNotesModal isOpen={isOpen} onClose={() => setIsOpen(false)} />
                </Suspense>
            )}
        </>
    );
}
