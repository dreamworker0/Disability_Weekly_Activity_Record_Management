/**
 * App Check 토큰 발급 상태 — 단일 저장소.
 *
 * ## 왜 필요한가 (2026-10-05, Sentry 91de4c6a)
 * 직원 '오늘' 화면에서 callable 이 전부 `FirebaseError: Unauthenticated` 로 거부됐다. 함수 로그는
 * `auth: VALID, app: MISSING` — 로그인은 멀쩡한데 **이 브라우저가 App Check 토큰을 받지 못했다**
 * (reCAPTCHA 가 광고 차단 확장·보안 소프트웨어·기관 방화벽에 막히는 경우). Firestore 와 주요
 * callable 은 App Check 를 강제하므로 이 상태면 앱 전체가 거부되는데, 화면은 그 이유를 몰라
 * 사용자 문서를 못 읽은 것을 "기관 미소속"으로 해석해 **이미 소속된 직원을 초대코드 화면으로**
 * 보내거나, 권한 오류 복구 경로가 로그아웃·캐시 삭제를 해 버린다.
 *
 * 그래서 토큰 발급 결과를 `firebase.ts` 에서 한 곳(`onTokenChanged`)으로 받아 여기 보관하고,
 * 화면·복구 경로는 "지금 App Check 가 막혀 있는가"를 이 값으로 판단한다.
 *
 * ## 판정
 * - 발급 실패 → blocked. 이후 SDK 가 백오프로 재시도해 성공하면 자동으로 풀린다.
 * - **오프라인이면 기록하지 않는다** — 그건 차단이 아니라 연결 문제이고 OfflineBanner 가 다룬다.
 * - reCAPTCHA 스크립트 자체가 막혀 토큰 요청이 **영영 끝나지 않는** 경우는 오류가 오지 않아
 *   여기서 잡히지 않는다(SDK 에 타임아웃이 없다). 이번 사례는 오류로 끝난 쪽이었다.
 *
 * 이 모듈은 의도적으로 **의존성이 없다** — `callable.ts`(비인증 경량 경로)도 읽기 때문이다.
 */

type Listener = () => void;

let blocked = false;
let failureCode: string | null = null;
const listeners = new Set<Listener>();

function emit() {
    listeners.forEach(listener => listener());
}

/**
 * 토큰 발급 실패를 기록한다.
 * @returns 이번 호출로 **새로** 차단 상태가 됐으면 true (보고를 한 번만 하려는 호출부용)
 */
export function reportAppCheckFailure(code: string): boolean {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    const changed = !blocked;
    blocked = true;
    failureCode = code;
    if (changed) emit();
    return changed;
}

/** 토큰 발급 성공 — 차단 상태였다면 해제한다. */
export function reportAppCheckSuccess(): void {
    if (!blocked) return;
    blocked = false;
    failureCode = null;
    emit();
}

export function isAppCheckBlocked(): boolean {
    return blocked;
}

/** 마지막 실패의 오류 코드(예: `appCheck/fetch-status-error`). 진단 표시용. */
export function getAppCheckFailureCode(): string | null {
    return failureCode;
}

export function subscribeAppCheckStatus(listener: Listener): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

/** 테스트 전용 — 모듈 상태를 초기값으로 되돌린다. */
export function __resetAppCheckStatusForTest(): void {
    blocked = false;
    failureCode = null;
    listeners.clear();
}
