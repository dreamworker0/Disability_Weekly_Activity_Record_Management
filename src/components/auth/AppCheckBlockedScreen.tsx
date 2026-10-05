import { logout } from '../../lib/auth';

/**
 * App Check(Google 보안 확인)가 막혀 사용자 정보를 읽지 못할 때의 전체 화면.
 *
 * 이 상태에서 사용자 문서가 비어 보이는 것은 "기관 미소속"이 아니다 — 초대코드 화면으로 보내면
 * 이미 소속된 직원에게 가입을 다시 시키게 된다(2026-10-05 실사례, `lib/appCheckStatus.ts`).
 * 계정에는 문제가 없으므로 BlockedScreen(접속 거부 기록·기관 이동)과 달리 원인 안내와 재시도만 둔다.
 */
export default function AppCheckBlockedScreen() {
    return (
        <div className="min-h-screen bg-surface-50 dark:bg-surface-950 flex items-center justify-center p-4">
            <div role="alert" className="glass-card max-w-md w-full p-8 text-center">
                <div className="text-5xl mb-4" aria-hidden="true">🛡️</div>
                <h2 className="text-xl font-bold text-surface-900 dark:text-surface-100 mb-2">
                    보안 확인을 완료하지 못했습니다
                </h2>
                <p className="text-surface-500 dark:text-surface-400 text-sm mb-4">
                    이 브라우저에서 Google 보안 확인(reCAPTCHA)이 차단되어 서버에 연결할 수 없습니다.
                    <br />계정이나 소속 기관에는 문제가 없습니다.
                </p>
                <ul className="text-left text-sm text-surface-600 dark:text-surface-300 bg-surface-100 dark:bg-surface-800 rounded-xl p-4 mb-6 space-y-1.5 list-disc list-inside">
                    <li>광고 차단·보안 확장 프로그램을 이 사이트에서 꺼 주세요.</li>
                    <li>기관 네트워크(방화벽)에서 google.com 접속이 막혀 있는지 확인해 주세요.</li>
                    <li>다른 브라우저나 휴대폰 데이터로 접속해 보세요.</li>
                </ul>
                <div className="space-y-3">
                    <button
                        type="button"
                        onClick={() => window.location.reload()}
                        className="btn-primary w-full min-h-[48px]"
                        aria-label="페이지를 새로고침해 다시 시도"
                    >
                        다시 시도
                    </button>
                    <button
                        type="button"
                        onClick={() => { logout(); }}
                        className="btn-ghost w-full min-h-[48px] text-surface-500"
                        aria-label="로그아웃"
                    >
                        로그아웃
                    </button>
                </div>
            </div>
        </div>
    );
}
