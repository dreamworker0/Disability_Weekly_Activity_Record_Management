/**
 * firebaseConfig — Firebase 웹 config 단일 정의 + 누락 검사
 *
 * 부수효과가 없는 순수 모듈이다. `initializeApp`/`getAuth` 를 호출하기 **전에**
 * config 완성 여부를 확인하는 용도로 안전하게 import 할 수 있다.
 *
 * 이 값들은 빌드 시 Vite 가 정적 치환하므로, 배포 산출물에는 리터럴이 박힌다.
 * 값을 채우는 주체는 CI 의 `ENV_FILE` 시크릿(.env 생성)이다.
 */

/** measurementId 는 GA 미연동 시 비어 있을 수 있어 필수에서 제외한다. */
const REQUIRED_KEYS = [
    'apiKey',
    'authDomain',
    'projectId',
    'storageBucket',
    'messagingSenderId',
    'appId',
] as const;

export const firebaseConfig = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
    measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
};

/** config 키 → 대응하는 환경변수 이름. 운영자가 무엇을 채워야 하는지 알려주기 위한 것. */
const ENV_VAR_NAMES: Record<string, string> = {
    apiKey: 'VITE_FIREBASE_API_KEY',
    authDomain: 'VITE_FIREBASE_AUTH_DOMAIN',
    projectId: 'VITE_FIREBASE_PROJECT_ID',
    storageBucket: 'VITE_FIREBASE_STORAGE_BUCKET',
    messagingSenderId: 'VITE_FIREBASE_MESSAGING_SENDER_ID',
    appId: 'VITE_FIREBASE_APP_ID',
};

/**
 * 비어 있는 필수 환경변수 이름 목록. 빈 배열이면 초기화를 진행해도 된다.
 *
 * 하나라도 비면 `getAuth()` 가 모듈 평가 시점에 `auth/invalid-api-key` 로 던지는데,
 * 그 시점엔 React 가 아직 마운트되지 않아 화면에 아무것도 그려지지 않는다.
 * 그래서 초기화 전에 미리 확인한다.
 */
export function getMissingFirebaseConfigKeys(): string[] {
    return REQUIRED_KEYS.filter((key) => !firebaseConfig[key]).map((key) => ENV_VAR_NAMES[key]);
}
