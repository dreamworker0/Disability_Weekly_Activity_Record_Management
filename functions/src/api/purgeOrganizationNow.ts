/**
 * purgeOrganizationNow — 슈퍼관리자의 기관 즉시 영구 삭제 (onCall)
 *
 * "삭제된 기관" 화면의 [영구 삭제] 버튼이 부른다. 30일을 기다리지 않을 뿐, 지우는 범위와 순서는
 * 주간 자동 파기(`autoPurgeOrgs`)와 **같은 함수**(utils/purgeOrganization.ts)다.
 *
 * ## 왜 서버로 옮겼나
 * 예전에는 클라이언트(`permanentDeleteOrganization`)가 기관 문서와 소속 users 만 지웠다.
 *  - 업무 데이터(이용자·활동기록·계획·바우처 …)와 Storage 증빙서류가 **영구히** 남았다. 기관 문서가
 *    사라지니 자동 파기의 조회(`status + deletedAt`)에도 다시는 걸리지 않았다.
 *  - 게다가 superAdmin 은 업무 데이터를 읽지 못하므로(firestore.rules) 클라이언트로는 지울 수도 없다.
 *  - superAdmin 계정까지 함께 지웠고(utils/orgMembers.ts 의 예외 우회), 세션 토큰도 회수하지 않았다.
 *
 * ## 경계
 * - superAdmin 전용. claims 로 먼저 거르고, 문서 역할·계정 상태(assertCallerActive)를 다시 본다 —
 *   되돌릴 수 없는 작업이라 강등·비활성 직후의 남은 토큰으로 부를 수 없어야 한다.
 * - `status` 가 `deleted`/`withdrawn` 인 기관만 — 운영 중인 기관을 한 번에 지울 수 없게 반드시
 *   soft delete(복구 가능 단계)를 먼저 거친다. 화면도 "삭제된 기관" 카드에만 버튼을 둔다.
 * - 중간에 실패하면 기관 문서가 남는다 → 화면 목록에 그대로 있고 다시 누르면 남은 것만 지운다.
 *   그대로 둬도 30일이 지나면 자동 파기가 마저 지운다.
 * - 백업 확인(ADR-0020)은 걸지 않는다. 그 게이트는 "아무도 보지 않는 자동 삭제"를 위한 것이고,
 *   이 경로는 사람이 두 번 확인하고 누르는 명시적 요청이다(처리방침 제4조 "완전한 삭제 요청").
 *   주간 백업(90일 보존, ADR-0014)에는 직전 일요일 시점의 사본이 남는다.
 */
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { z } from "zod";
import { getFirestore } from "firebase-admin/firestore";
import { parseInput, docId } from "../utils/validateInput";
import { checkRateLimitByUid } from "../utils/rateLimit";
import { getRateLimits } from "../utils/constants";
import { assertCallerActive } from "../utils/callerGuard";
import { purgeOrganization } from "../utils/purgeOrganization";
import { ALREADY_REPORTED, log, wrapHandler } from "../utils/helpers";

const inputSchema = z.object({ orgId: docId("orgId가 필요합니다.") });

/** 영구 삭제할 수 있는 상태 — soft delete(운영자 삭제) 또는 자진 탈퇴를 거친 기관만 */
export const PURGEABLE_STATUSES: ReadonlySet<string> = new Set(["deleted", "withdrawn"]);

export const purgeOrganizationNow = onCall(
    {
        region: "asia-northeast3",
        enforceAppCheck: true,
        // 큰 기관은 수천 건을 지운다 — 백업/아카이빙 작업과 같은 등급(.agent/rules/cloud-functions.md)
        memory: "1GiB",
        timeoutSeconds: 540,
    },
    wrapHandler("purgeOrganizationNow", async (request: CallableRequest) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
        }
        if (request.auth.token.role !== "superAdmin") {
            throw new HttpsError("permission-denied", "시스템 관리자만 기관을 영구 삭제할 수 있습니다.");
        }
        const uid = request.auth.uid;

        // 되돌릴 수 없는 작업이라 저장소 장애 시에도 상한을 우회시키지 않는다(failClosed).
        const rl = await getRateLimits("purgeOrganizationNow");
        await checkRateLimitByUid("purgeOrganizationNow", uid, rl.max, rl.windowSec, { failClosed: true });

        const { orgId } = parseInput(inputSchema, request.data);
        const db = getFirestore();

        // claims 는 최대 1시간 늦을 수 있다 — 문서 역할과 계정 상태를 다시 본다.
        const callerData = (await db.collection("users").doc(uid).get()).data();
        if (callerData?.role !== "superAdmin") {
            throw new HttpsError("permission-denied", "시스템 관리자만 기관을 영구 삭제할 수 있습니다.");
        }
        await assertCallerActive(request.auth, callerData);

        const orgRef = db.collection("organizations").doc(orgId);
        const orgSnap = await orgRef.get();
        if (!orgSnap.exists) {
            throw new HttpsError("not-found", "기관을 찾을 수 없습니다. 이미 영구 삭제되었을 수 있습니다.");
        }
        if (!PURGEABLE_STATUSES.has(orgSnap.get("status"))) {
            throw new HttpsError(
                "failed-precondition",
                "삭제되었거나 탈퇴한 기관만 영구 삭제할 수 있습니다. 먼저 기관을 삭제해 주세요.",
            );
        }

        try {
            const result = await purgeOrganization(orgRef, { actorUid: uid, actorRole: "superAdmin" });
            log("INFO", "purgeOrganizationNow", `기관 즉시 영구 삭제 (${orgId}) — ${result.text}`, {
                orgId,
                actorUid: uid,
                revokedUsers: result.revokedUsers,
            });
            return { success: true, purgedCount: result.total, revokedUsers: result.revokedUsers };
        } catch (err: unknown) {
            log("ERROR", "purgeOrganizationNow", `기관 영구 삭제 실패 (${orgId}): ${(err as Error).message}`, {
                orgId,
                stack: (err as Error).stack,
            });
            throw new HttpsError(
                "internal",
                "영구 삭제 중 일부를 지우지 못했습니다. 기관은 목록에 남아 있으니 다시 시도해 주세요.",
                ALREADY_REPORTED, // 바로 위 log("ERROR") 로 보고했다
            );
        }
    }),
);
