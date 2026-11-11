/**
 * main.tsx — 경량 진입점
 *
 * Firebase Auth 상태만 최소한으로 확인한 뒤, 인증 여부에 따라
 * 서로 다른 엔트리포인트를 동적으로 로드한다.
 *
 * - 인증 사용자: appEntry.tsx  (전체 앱 — AuthProvider, Sentry 등 포함)
 * - 비인증 사용자: lightEntry.tsx (Landing/Login만 — 경량)
 *
 * 이를 통해 비인증 사용자의 초기 번들 크기를 ~300KB 절감하여
 * Lighthouse Performance 점수를 개선한다.
 */

// Zod v4 JIT 비활성화 — CSP script-src 'unsafe-eval' 위반 방지.
// 반드시 첫 번째 import 여야 한다(아래 import 들보다 먼저 평가되어야 하므로).
// 이유는 zodConfig.ts 주석 참고.
import './lib/zodConfig';

// ⚠️ './lib/firebaseAuth' 는 정적 import 하지 않는다. 그 모듈은 평가 시점에
// getAuth() 를 동기 호출하는데, Firebase config 가 비어 있으면 여기서 던져
// 아래 렌더링 코드가 한 줄도 실행되지 못한다(흰 화면). config 를 먼저 확인한 뒤
// 동적으로 불러온다.
import { getMissingFirebaseConfigKeys } from './lib/firebaseConfig';
import { initInstallPromptCapture } from './lib/pwaInstall';
import { forwardServiceWorkerControllerChange } from './lib/pwaUpdate';
import './index.css';
import { logger } from './lib/logger';

// PWA 설치 이벤트 전역 캡처. beforeinstallprompt 는 페이지당 한 번뿐이고 아래의
// Auth 확인이 끝나야 React 가 뜨므로, 화면이 아니라 여기서 붙잡아 둔다.
// 화면은 usePwaInstall() 로 구독한다 — 늦게 마운트돼도 값을 그대로 받는다.
initInstallPromptCapture();

// --- 앱 진입점: 초대 코드 등 중요 URL 파라미터 우선 캡처 ---
// React Router나 기타 로직이 실행되어 URL이 변경되기 전에 가장 먼저 가로채어 보관함
const params = new URLSearchParams(window.location.search);
const inviteCode = params.get('code');
if (inviteCode) {
  // 공백 제거, 대문자 변환 후 최대 6자리 추출
  const cleanCode = inviteCode.replace(/\s/g, '').toUpperCase().slice(0, 6);
  if (cleanCode) {
    localStorage.setItem('pendingInviteCode', cleanCode);
  }
  params.delete('code');
  const newUrl = params.toString()
    ? `${window.location.pathname}?${params}`
    : window.location.pathname;
  window.history.replaceState({}, '', newUrl);
}
// --------------------------------------------------------

// 로딩 표시 (Auth 상태 확인 중)
const root = document.getElementById('root')!;
root.innerHTML = `
  <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#4f46e5 0%,#3730a3 100%)">
    <div style="text-align:center">
      <div style="width:48px;height:48px;border:3px solid rgba(255,255,255,.3);border-top-color:#fff;border-radius:50%;margin:0 auto 16px;animation:spin 1s linear infinite"></div>
      <p style="color:rgba(255,255,255,.8);font-family:system-ui,sans-serif;font-size:14px">로딩 중...</p>
    </div>
  </div>
  <style>@keyframes spin{to{transform:rotate(360deg)}}</style>
`;

// 기존 SW가 있으면 즉시 업데이트 체크 (구버전 캐시 방지)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.ready.then((reg) => {
    reg.update().catch(() => { /* 네트워크 에러 무시 */ });
  });
  // 새 SW 로 바뀌어도 여기서 새로고침하지 않는다 — 다른 탭이 새 버전을 적용했을 때 이 탭에서
  // 작성 중인 내용이 사라질 수 있다. 신호만 넘기고 UpdatePrompt 가 새로고침을 안내한다(lib/pwaUpdate.ts).
  forwardServiceWorkerControllerChange();
}

/**
 * 설정 누락·초기화 실패 시 원인을 알려주는 화면.
 *
 * 이게 없으면 흰 화면만 남아 사용자도 운영자도 원인을 알 수 없다.
 * React 마운트 전에도 그려져야 하므로 인라인 스타일로 직접 그린다.
 */
function renderStartupError(detail: string) {
    root.innerHTML = `
      <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#f8fafc">
        <div role="alert" style="max-width:520px;text-align:center;font-family:system-ui,sans-serif;color:#0f172a">
          <div style="font-size:40px;line-height:1;margin-bottom:16px" aria-hidden="true">⚠️</div>
          <h1 style="font-size:20px;font-weight:700;margin:0 0 12px">서비스를 시작할 수 없습니다</h1>
          <p style="font-size:14px;line-height:1.7;color:#475569;margin:0 0 20px">
            서버 설정에 문제가 있어 앱을 불러오지 못했습니다.<br />
            잠시 후 다시 시도해 주시고, 계속 같은 화면이 보이면 담당자에게 알려 주세요.
          </p>
          <p style="font-size:12px;line-height:1.6;color:#64748b;background:#f1f5f9;border:1px solid #e2e8f0;border-radius:8px;padding:12px;margin:0;word-break:break-all">
            ${detail}
          </p>
        </div>
      </div>
    `;
}

const missingConfigKeys = getMissingFirebaseConfigKeys();

if (missingConfigKeys.length > 0) {
    // 배포 시 .env 가 비어 있으면(예: ENV_FILE 시크릿 누락) 여기로 온다.
    logger.error('[main] Firebase 설정 누락', missingConfigKeys.join(', '));
    renderStartupError(`환경 설정 누락: ${missingConfigKeys.join(', ')}`);
} else {
    // persistence 설정 완료를 기다린 뒤 Auth 상태 확인
    import('./lib/firebaseAuth')
        .then(async ({ auth, authReady }) => {
            // ⚠️ E2E 에뮬레이터 모드에서만 `lib/firebase` 를 미리 깨운다.
            //
            // 테스트 로그인 훅(`window.__E2E__`)과 Firestore 에뮬레이터 연결은 그 모듈의
            // **부수효과**로 설치된다. 2026-09-05 에 랜딩 번들에서 Firestore SDK 를 걷어내며
            // `lib/auth`·`lib/callable` 을 경량 모듈로 옮겼는데, 그 둘이 초기 경로에서
            // `firebase.ts` 를 import 하던 **마지막 두 곳**이었다 — 즉 번들 최적화가 성공한
            // 바로 그 이유로 훅이 설치되지 않아 인증 E2E 22건 중 21건이 로그인에서 죽었다.
            //
            // 이 조건은 프로덕션 빌드에서 상수 false 라 import 자체가 제거된다(랜딩 클로저 무영향).
            // `firebaseAuth.ts` 안이 아니라 **여기**에 두는 이유: 그쪽에 두면
            // firebaseAuth → firebase → firebaseAuth 순환이 생긴다(`npm run check:circular`).
            if (import.meta.env.VITE_USE_EMULATORS === 'true') {
                await import('./lib/firebase');
            }

            const { onAuthStateChanged } = await import('firebase/auth');
            await authReady;

            const unsubscribe = onAuthStateChanged(auth, async (user) => {
                unsubscribe();

                if (user && !user.isAnonymous) {
                    // 인증 사용자 → 전체 앱 로드
                    const { renderFullApp } = await import('./appEntry');
                    renderFullApp();
                } else {
                    // 비인증 사용자 → 경량 앱 로드
                    const { renderLightApp } = await import('./lightEntry');
                    renderLightApp();
                }
            });
        })
        .catch((err) => {
            logger.error('[main] Firebase 초기화 실패', err);
            renderStartupError(err instanceof Error ? err.message : String(err));
        });
}
