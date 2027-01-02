import { toast } from './notify';
import { withSentry, type SentryApi } from './sentryLazy';
import { scrubSentryEvent } from './scrubPii';
import { isExpectedUserErrorName } from './expectedUserError';

const SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN;

const PII_HEADER_DENY = ['forwarded', '-ip', 'remote-', 'via', '-user'];

/**
 * Sentry(국외 수탁자)로 보내는 데이터 범위 — **비워 두면 안 된다.**
 * Sentry 11 부터 이 옵션을 비우면 사용자 정보(IP)·쿠키·HTTP 요청/응답 본문까지 기본으로 수집한다
 * (v10 은 비워 두면 수집하지 않았다). 그래서 v10 범위를 명시한다.
 * functions/src/utils/sentry.ts 도 같은 이유로 같은 값을 쓴다 — 바꿀 때 함께 바꿀 것.
 */
export const SENTRY_DATA_COLLECTION = {
    userInfo: false,
    cookies: false,
    httpHeaders: { request: { deny: PII_HEADER_DENY }, response: { deny: PII_HEADER_DENY } },
    httpBodies: [],
    urlQueryParams: { deny: PII_HEADER_DENY },
    genAI: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    graphQL: { document: false, variables: false },
} satisfies NonNullable<NonNullable<Parameters<SentryApi['init']>[0]>['dataCollection']>;

export function initSentry() {
    if (!SENTRY_DSN) return;

    withSentry(Sentry => {
    Sentry.init({
        dsn: SENTRY_DSN,
        environment: import.meta.env.MODE,
        dataCollection: SENTRY_DATA_COLLECTION,
        // 프로덕션에서만 100% 샘플링, 개발 시 0%
        // 프로덕션 100% 수집은 이 규모에서 불필요하게 쿼터를 태운다(성능 추이는 표본으로 충분).
        // 에러는 이 값과 무관하게 전건 전송되므로, 낮춰도 놓치는 오류는 없다.
        tracesSampleRate: import.meta.env.PROD ? 0.2 : 0,
        // 브라우저 성능 및 라우팅 트레이싱 활성화 (Web Vitals 도 이 통합이 자동으로 수집한다)
        integrations: [
            Sentry.browserTracingIntegration(),
        ],
        // 노이즈 에러 필터링
        ignoreErrors: [
            'ResizeObserver loop',
            'Non-Error promise rejection',
            'Network request failed',
            /is not a function or its return value is not iterable/,
            'Failed to get document because the client is offline',
            /FirebaseError.*unavailable/,
            // 자동 복구가 terminate() 로 Firestore 를 의도적으로 내린 뒤 곧바로 새로고침하는데,
            // 그 사이 남아 있던 구독이 내는 에러다. 앱 버그가 아니라 예상된 정리 과정이며,
            // 이 문자열은 terminate() 이후에만 발생하므로 필터링해도 진짜 버그를 가리지 않는다.
            // (resetFirestoreCache — src/lib/firebase.ts)
            'Firestore shutting down',
            /is not a valid JavaScript MIME type/,
            // 배포 후 구버전 청크 로드 에러
            'ChunkLoadError',
            /Loading chunk .* failed/,
            /Failed to fetch dynamically imported module/,
            /Importing a module script failed/,
            // 브라우저/PWA 관련 무해한 에러
            'AbortError',
            /Object Not Found Matching Id/,
            // iOS 인앱 브라우저 IndexedDB 연결 끊김 (환경 제한, 앱 버그 아님)
            /Connection to Indexed Database server lost/,
            // Facebook 인앱 브라우저 WebView 내부 에러 (앱 버그 아님)
            /Java object is gone/,
            // Facebook iOS 인앱 브라우저 IndexedDB 에러 (WebView 환경 제한)
            /Object store cannot be found/,
            // Firebase Auth 내부 assertion (iOS Safari ITP 환경에서 redirect 인증 시 발생, 앱 버그 아님)
            /Pending promise was never set/,
            // Service Worker 로드 실패 (배포 후 캐시 불일치, iOS 네트워크 제한 등 환경 이슈)
            /Script .* load failed/,
            // Service Worker 업데이트 경합 에러 (배포 후 SW 교체 시 환경 이슈, 앱 버그 아님)
            /Failed to update a ServiceWorker/,
            // vite-plugin-pwa registerSW 내부에서 iOS Safari SW lifecycle 타이밍 이슈로 발생 (앱 버그 아님)
            /newestWorker is null/,
            // Facebook 인앱 브라우저 네이티브 브릿지 에러 (WebView 내부 이슈, 앱 버그 아님)
            /webkit\.messageHandlers/,
            // Facebook 인앱 브라우저 DOMException (WebView 호환성 이슈, 앱 버그 아님)
            /The object does not support the operation or argument/,
            // iOS Safari IndexedDB 삭제 에러 (사용자 데이터 삭제 또는 iOS 저장공간 자동 정리, 앱 버그 아님)
            /Database deleted by request of the user/,
            // Firestore IndexedDB 내부 캐시 손상 (Firebase SDK 버그, 앱 버그 아님)
            /INTERNAL ASSERTION FAILED/,
            /Unexpected state/,
            // IndexedDB 용량 초과 (사용자 기기 저장공간 부족, 앱 버그 아님)
            /QuotaExceededError/,
            /Encountered full disk/,
            /exceeded the quota/i,
            // 브라우저 비밀번호 관리자/확장이 크로스오리진 프레임 접근 시 발생 (앱 버그 아님)
            /Blocked a frame with origin/,
            // App Check reCAPTCHA Enterprise 타임아웃 (구형 브라우저·느린 네트워크 환경 이슈, 앱 버그 아님)
            /reCAPTCHA.*(Timeout|timeout)/,
            // Whale 브라우저 비밀번호 관리자가 DOM 스캔 중 SecurityError 발생 (브라우저 내부 동작, 앱 버그 아님)
            /hasPasswordField_/,
            // App Check / recaptcha 토큰 실패 에러 제외
            // ⚠️ 이 패턴을 `/AppCheck/` 처럼 넓히지 말 것 — firebase.ts 가 올리는
            //    "[AppCheck] 프로덕션 빌드에서 App Check 가 비활성 상태입니다" 배포 오설정
            //    알림까지 함께 삼킨다. 그건 노이즈가 아니라 반드시 봐야 하는 신호다.
            /AppCheck: .*/,
            /reCAPTCHA token is invalid/,
            // React Hydration 에러 제외 (사용자 환경의 번역기 플러그인 등으로 발생)
            /Hydration failed because the initial UI does not match what was rendered on the server/,
            /Text content does not match server-rendered HTML/,
            // Firestore 권한 부족 에러 (앱 내에서 catch 되어 정상 처리되는 케이스 억제)
            /Missing or insufficient permissions/,
            // 브라우저 확장 프로그램(번역기 등)의 중복 Custom Element 선언 에러 억제
            /has already been defined/,
            /A custom element with name 'mce-autosize-textarea' has already been defined/,
            // App Check 500 등 인프라 에러 억제
            /AppCheck.*500/,
            // 의도된 비즈니스 로직 에러 (글로벌 바운더리로 전파되는 노이즈 방지)
            // 구버전 클라이언트 캐시가 보내는 undefined 필드값 Firestore 저장 시도 에러 억제
            /Unsupported field value: undefined/,
        ],
        // 브라우저 확장 프로그램 에러 제외
        denyUrls: [
            /extensions\//i,
            /^chrome:\/\//i,
            /^chrome-extension:\/\//i,
            /^moz-extension:\/\//i,
        ],
        beforeSend(event) {
            // 개발 환경에서는 전송하지 않음
            if (import.meta.env.DEV) return null;

            // 가드가 규칙대로 막은 "예상된 사용자 오류"는 보고하지 않는다. logger.error 에서 이미
            // 한 번 거르지만, ErrorBoundary·전역 unhandledrejection 처럼 logger 를 거치지 않는
            // 경로가 있어 이그레스에서 이름으로 한 번 더 막는다. 메시지에 수급자 이름이 들어가는
            // 종류라 뚫리면 개인정보 국외 이전이 된다. (목록: src/lib/expectedUserError.ts)
            if (isExpectedUserErrorName(event.exception?.values?.[0]?.type)) return null;

            // Firebase SDK 번들 내부 에러 필터링 (Vite 빌드: firebase-{hash}.js)
            const frames = event.exception?.values?.[0]?.stacktrace?.frames;
            if (frames?.some(f =>
                f.filename?.includes('/firebase-') ||
                f.filename?.includes('recaptcha')
            )) {
                return null;
            }

            // 모든 브라우저의 DOM NotFoundError (DOMException code 8) 필터링
            // React virtual DOM과 브라우저 내부 동작(확장 프로그램, 자동완성, 콘텐츠 차단 등)의
            // 충돌로 발생하는 환경적 노이즈 (앱 버그 아님)
            // - Chrome/Samsung: "The node to be removed is not a child of this node"
            // - Safari/iOS:     "The object can not be found here"
            const errorMsg = event.exception?.values?.[0]?.value || '';
            if (/removeChild|The node to be removed is not a child|The object can not be found here/i.test(errorMsg)) {
                return null;
            }

            // 국외 이전 직전 마지막 게이트: extra·contexts·breadcrumb·예외 메시지에서 개인정보를 가린다.
            // captureError(context)·captureMessage(extra)·logger.error(args)·스키마 파싱 실패의 rawData 가
            // 전부 이 지점을 지나므로, 호출부가 실수로 수급자 문서를 담아도 여기서 걸러진다.
            return scrubSentryEvent(event);
        },
    });
    });
}

/**
 * 인증된 사용자 정보를 Sentry 컨텍스트에 설정한다.
 * 에러 발생 시 어떤 사용자/역할/기관에서 발생했는지 추적할 수 있다.
 *
 * Sentry(Functional Software, Inc.)는 국외 수탁자이므로 이메일 주소는 보내지 않는다.
 * UID 만으로 users 문서를 조회하면 대상자를 특정할 수 있어 추적성은 유지된다.
 * @param {{ uid: string, role?: string, organizationId?: string }} userInfo
 */
export function setSentryUser(userInfo: { uid: string; role?: string; organizationId?: string } | null) {
    if (!SENTRY_DSN) return;
    withSentry(Sentry => {
        if (userInfo) {
            Sentry.setUser({
                id: userInfo.uid,
            });
            Sentry.setTag('user.role', userInfo.role || 'unknown');
            if (userInfo.organizationId) {
                Sentry.setTag('organizationId', userInfo.organizationId);
            }
        } else {
            Sentry.setUser(null);
        }
    });
}

export function captureError(error: unknown, context: Record<string, unknown> = {}) {
    // logger.error를 거치면 내부의 captureException과 겹쳐 같은 에러가 Sentry에 2건 보고된다.
    // 여기서는 콘솔 출력 + 컨텍스트를 담은 단일 보고만 수행한다.
    console.error(error);
    if (SENTRY_DSN) {
        withSentry(Sentry => Sentry.captureException(error, { extra: context }));
    }
    toast.error('오류가 발생했습니다.');
}
