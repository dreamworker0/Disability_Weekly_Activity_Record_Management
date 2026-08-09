/**
 * firebaseAuth.ts — Auth 전용 경량 모듈
 *
 * main.tsx와 lightEntry.tsx에서 사용하는 최소한의 Firebase Auth 초기화.
 * firebase.ts와 달리 Firestore, Storage, Analytics, AppCheck를 로드하지 않음.
 *
 * ⚠️ 이 모듈은 경량 경로(비인증 사용자)에서만 사용해야 함.
 * 인증 후 전체 앱에서는 반드시 firebase.ts의 auth를 사용할 것.
 *
 * ⚠️ setPersistence(browserLocalPersistence) 호출이 필수.
 * 이를 호출하지 않으면 main.tsx에서 authReady가 즉시 resolve되어
 * onAuthStateChanged 첫 콜백 시점에 IndexedDB 세션 복원이 완료되지 않아
 * user=null로 판단 → 새 탭에서 로그아웃되는 버그가 발생한다.
 * iOS Safari ITP 대응도 이 호출로 처리된다.
 */
import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, browserLocalPersistence, setPersistence, connectAuthEmulator } from 'firebase/auth';
import { firebaseConfig } from './firebaseConfig';

// ⚠️ 아래 getAuth 는 모듈 평가 시점에 동기적으로 실행된다. config 가 비어 있으면
// 여기서 auth/invalid-api-key 가 던져지고, main.tsx 는 이 모듈을 import 한 뒤에야
// 렌더링하므로 화면에 아무것도 그려지지 않는다(흰 화면). 그래서 main.tsx 는 이
// 모듈을 정적 import 하지 않고, getMissingFirebaseConfigKeys() 로 먼저 확인한 뒤
// 동적으로 불러온다. 이 파일을 정적 import 하는 코드를 추가할 때 같은 함정을 주의할 것.

// 이미 초기화된 앱이 있으면 재사용 (appEntry에서 firebase.ts 로드 시 충돌 방지)
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
// E2E 에뮬레이터 모드: 이 모듈이 firebase.ts보다 먼저 평가되는 경량 진입 경로에서
// 세션 복원 네트워크 호출이 나가기 전에 에뮬레이터에 연결해야 한다.
// (firebase.ts의 connectAuthEmulator와 중복 호출돼도 동일 설정이면 무해하다)
// 프로덕션 빌드에서는 조건이 상수 false 가 되어 번들에서 제거된다.
if (import.meta.env.VITE_USE_EMULATORS === 'true' && typeof window !== 'undefined') {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
}
// setPersistence 완료를 기다려야 새 탭에서 IndexedDB 세션 복원이 보장됨
export const authReady = setPersistence(auth, browserLocalPersistence).catch((err) => {
    console.warn('[Auth] persistence 설정 실패:', err);
});

