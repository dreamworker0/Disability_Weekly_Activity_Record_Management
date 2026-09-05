/**
 * Firebase Analytics 접근점 — **`lib/firebase.ts` 와 분리해 둔다.**
 *
 * ## 왜 별도 파일인가
 *
 * `lib/firebase.ts` 는 3행에서 `firebase/firestore` 를 **정적 import** 한다(그래야 한다 —
 * `initializeFirestore` 로 오프라인 퍼시스턴스를 켜야 하고, 그건 지연시킬 수 없다).
 * 그래서 이 파일에서 무언가를 가져오는 순간 **Firestore SDK 전체가 그 청크로 끌려온다**
 * (`firebase-db-*.js`, 537 KB raw / 157 KB gzip).
 *
 * `InstallPrompt.tsx` 가 정확히 그 경로였다: 랜딩(`lightEntry.tsx` → `LandingPage` →
 * `InstallPrompt`)이 PWA 설치 배너의 이벤트 로깅 하나 때문에 Firestore SDK 를 통째로
 * 내려받고 있었다. **로그인도 하지 않은 방문자**가 낸 비용이다.
 *
 * 이 파일에는 firebase 정적 import 가 **하나도 없다**. Analytics 인스턴스는 `lib/firebase.ts`
 * 가 초기화한 뒤 여기 넣어 주고(`setAnalyticsInstance`), 소비자는 `logAnalyticsEvent` 만 쓴다.
 * `firebase/analytics` 자체도 이벤트를 실제로 보낼 때 동적 import 한다.
 *
 * ⚠️ 이 파일에 firebase 정적 import 를 추가하지 말 것. 추가하는 순간 위 문제가 되살아난다.
 *    (`src/__tests__/lightEntryBundle.test.ts` 가 랜딩 청크에 Firestore 가 없는지 고정한다.)
 */

/** `firebase/analytics` 의 Analytics 인스턴스. 타입만 참조하므로 런타임 import 가 없다. */
type AnalyticsInstance = Parameters<typeof import('firebase/analytics').logEvent>[0];

let _analytics: AnalyticsInstance | null = null;

/** `lib/firebase.ts` 의 지연 초기화가 끝나면 인스턴스를 여기 넣는다. */
export function setAnalyticsInstance(instance: AnalyticsInstance | null): void {
    _analytics = instance;
}

/** 초기화 전이면 `null`. 대부분의 소비자는 `logAnalyticsEvent` 를 쓰면 된다. */
export function getAnalyticsInstance(): AnalyticsInstance | null {
    return _analytics;
}

/**
 * Analytics 이벤트를 안전하게 보낸다 — 초기화 전이거나 로드가 실패하면 조용히 무시한다.
 * 계측이 기능을 막아서는 안 된다.
 */
export function logAnalyticsEvent(name: string, params?: Record<string, unknown>): void {
    const analytics = _analytics;
    if (!analytics) return;
    import('firebase/analytics')
        .then(({ logEvent }) => logEvent(analytics, name, params))
        .catch(() => { /* Analytics 로드 실패는 무시 */ });
}
