/**
 * callable — Cloud Functions callable 호출의 "만료 토큰" 거부를 한 번 복구한다.
 *
 * ## 왜 필요한가 (2026-09-02, Sentry ba4accfe)
 * 직원 '오늘' 화면에서 `listOrgMembers` 가 `FirebaseError: Unauthenticated` 로 거부됐다.
 * 함수 로그에는 같은 시각 `auth/id-token-expired` — 클라이언트가 **이미 만료된 ID 토큰**을 보냈다.
 *
 * Auth SDK 는 토큰 만료를 **기기 시계**로 판정한다. 시계가 뒤로 밀린 기기(또는 잠자기에서 깨어난
 * 탭)는 서버 기준으로 만료된 토큰을 아직 유효하다고 믿고 그대로 붙여 보낸다. Firestore 는 스트림이
 * 끊기면 스스로 강제 갱신해 재연결하지만, callable 은 **한 번 거부되면 그대로 끝**이라 이 차이가
 * 화면 결함(담당자 이름 누락)과 Sentry error 로 드러났다.
 *
 * ## 동작
 * 로그인 상태(`auth.currentUser`)에서 `functions/unauthenticated` 가 오면 표준 유틸 `refreshToken`
 * 으로 강제 갱신한 뒤 **한 번만** 다시 부른다. 로그아웃과 겹쳐 currentUser 가 없으면 예상된
 * 취소이므로 원래 오류를 그대로 던진다(호출부가 info 로 처리하는 관행을 유지한다).
 * 갱신 자체가 실패하면 **원래 오류**를 던진다 — 호출부의 코드 분기(`unauthenticated` 포함 여부)가
 * 깨지지 않게 하기 위함이다.
 *
 * ⚠️ `getIdToken(true)` 를 여기서 직접 부르지 않는다 — 네트워크 재시도·중복 갱신 방지가 든
 *    `tokenRefresh.ts` 가 유일한 공식 경로다(`handle-firebase-auth-stability` 스킬).
 * ⚠️ App Check 토큰 불량·누락도 같은 "Unauthenticated" 문구로 거부된다(함수 로그 `app: MISSING`,
 *    2026-10-05 실사례). 이건 ID 토큰을 갱신해도 풀리지 않으므로, `appCheckStatus` 가 차단 상태를
 *    알고 있으면 재시도 없이 원래 오류를 던진다. 차단을 아직 모르는 찰나라면 재시도 한 번이
 *    헛돌 뿐 해를 끼치지는 않는다.
 */
import type { Functions, HttpsCallableOptions, HttpsCallableResult } from 'firebase/functions';
// ⚠️ './firebase' 가 아니라 경량 모듈에서 가져온다 — 기관 신청 화면이 이 유틸을 쓰는데,
// 그건 비인증 경로다(firebaseAuth.ts 상단 주석 참고).
import { auth, firebaseFunctions } from './firebaseAuth';
import { refreshToken } from './tokenRefresh';
import { logger } from './logger';
import { isAppCheckBlocked } from './appCheckStatus';

/** callable SDK 는 코드를 `functions/unauthenticated` 로 붙인다 — 접미사로 판정한다. */
export function isUnauthenticatedError(err: unknown): boolean {
    const code = (err as { code?: unknown } | null)?.code;
    return typeof code === 'string' && code.endsWith('unauthenticated');
}

/**
 * callable 을 호출하되, 만료 토큰으로 거부되면 토큰을 갱신해 한 번 다시 시도한다.
 *
 * @param name     함수 이름 (예: 'listOrgMembers')
 * @param data     요청 본문
 * @param options  httpsCallable 옵션 (timeout 등)
 * @param functions 기본은 앱 공용 인스턴스(asia-northeast3, 에뮬레이터 연결 포함)
 */
export async function callWithTokenRefresh<Req, Res>(
    name: string,
    data: Req,
    options?: HttpsCallableOptions,
    functions: Functions = firebaseFunctions,
): Promise<HttpsCallableResult<Res>> {
    const { httpsCallable } = await import('firebase/functions');
    const call = httpsCallable<Req, Res>(functions, name, options);
    try {
        return await call(data);
    } catch (err) {
        const user = auth.currentUser;
        if (!isUnauthenticatedError(err) || !user || isAppCheckBlocked()) throw err;

        // 콘솔에만 남긴다(logger.info) — 복구가 되면 사건이 아니고, 안 되면 호출부가 보고한다.
        logger.info(`[callable] ${name} 이 만료 토큰으로 거부되어 갱신 후 다시 시도합니다.`);
        try {
            await refreshToken(user);
        } catch {
            throw err;
        }
        return await call(data);
    }
}
