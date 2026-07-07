/**
 * authRevocation — 사용자 접근 권한 회수 공용 헬퍼
 *
 * firestore.rules 는 `users.status` 를 검사하지 않고 **Custom Claims(role/orgId)만** 신뢰한다.
 * 따라서 Firestore 문서의 status 플래그만 바꿔서는 접근이 회수되지 않는다.
 * 실제로 접근을 끊으려면 반드시 아래 세 가지를 함께 수행해야 한다:
 *   1) Custom Claims 초기화 — 신규 발급 ID 토큰에서 rules 통과 차단
 *   2) refresh token 폐기 — 이미 발급된 ID 토큰(최대 ~1h)도 다음 getIdToken(true) 시 무효
 *   3) (선택) Auth 계정 disable — 로그인 자체 차단 (soft-delete ↔ restore 대칭)
 */
import { getAuth } from "firebase-admin/auth";
import { log } from "./helpers";

/**
 * 대상 사용자의 접근 권한을 즉시 회수한다.
 *
 * @param uid 대상 사용자 UID
 * @param opts.disable true 면 Auth 계정을 disable 하여 로그인 자체를 차단한다
 *                     (disableUser soft-delete 용. restoreUser 가 disabled:false 로 복구).
 * @throws Auth 계정이 없는 문서-only 사용자는 조용히 건너뛰지만, 그 외 오류는 전파한다.
 */
export async function revokeUserAccess(
    uid: string,
    opts: { disable?: boolean } = {},
): Promise<void> {
    const auth = getAuth();
    try {
        // Claims 초기화 + refresh token 폐기 (rules 는 claims 만 보므로 둘 다 필수).
        // 서로 의존성 없는 독립 호출이라 병렬로 처리해 레이턴시를 줄인다.
        const tasks: Promise<unknown>[] = [
            auth.setCustomUserClaims(uid, {}),
            auth.revokeRefreshTokens(uid),
        ];
        if (opts.disable) {
            tasks.push(auth.updateUser(uid, { disabled: true }));
        }
        await Promise.all(tasks);
    } catch (err: unknown) {
        const code = (err as { code?: string }).code;
        if (code === "auth/user-not-found") {
            log("WARNING", "revokeUserAccess", "Auth 계정 없음 — 회수 스킵", { uid });
            return;
        }
        throw err;
    }
}

/**
 * 여러 사용자의 접근 권한을 병렬로 회수한다 (기관 탈퇴/영구삭제 등 일괄 처리용).
 * 일부 uid 회수가 실패해도 나머지는 계속 진행하고, 실패 건만 로깅한다
 * (문서 삭제 트리거가 claims 를 재차 초기화하므로 토큰 폐기는 best-effort 로 처리).
 */
export async function revokeManyUserAccess(uids: string[]): Promise<void> {
    const results = await Promise.allSettled(uids.map((uid) => revokeUserAccess(uid)));
    results.forEach((r, i) => {
        if (r.status === "rejected") {
            log("WARNING", "revokeManyUserAccess", "토큰 폐기 실패 — 문서 삭제 트리거로 claims 는 초기화됨", {
                uid: uids[i],
                error: String(r.reason),
            });
        }
    });
}
