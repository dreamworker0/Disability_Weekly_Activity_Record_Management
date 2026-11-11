/**
 * approveOrganization — superAdmin 의 기관 신청 수동 승인 (onCall)
 *
 * ## 왜 서버로 옮겼나
 * 예전에는 클라이언트(신청 관리 화면)가 `Math.random()` 으로 초대코드를 만들어
 * `updateDoc({ status:'approved', approvedAt, inviteCode })` 로 함께 썼다. 두 가지가 문제였다:
 *
 *  1. **예측 가능한 코드** — 초대코드는 "아는 사람은 누구나 그 기관 멤버가 된다"는 단일
 *     자격증명이고, 그 기관의 이용자 민감정보(장애유형·복약·특이사항) 전체를 여는 열쇠다.
 *     `Math.random()` 은 CSPRNG 가 아니다(utils/inviteCode.ts 주석).
 *  2. **중복 검사 없음** — 같은 코드가 두 기관에 발급되면 `joinOrganization` 의
 *     `where inviteCode == code, limit(1)` 이 어느 기관을 돌려줄지 보장되지 않아, 공격자 없이도
 *     직원이 남의 기관으로 가입한다.
 *
 * 이제 승인과 코드 발급을 **한 트랜잭션**으로 묶는다 — 승인됐는데 코드가 없거나, 코드만
 * 발급되고 승인이 안 된 중간 상태가 생기지 않는다.
 *
 * ## 경계
 * - superAdmin 전용. 자동 승인 경로는 트리거(`triggers/autoApproveOrgApplication.ts`)다.
 * - `status == 'pending'` 만 승인한다 — 자동 승인 트리거와 같은 가드다. 이미 승인된 건을 다시
 *   눌러도 초대코드가 덮어써지지 않는다(이미 배포된 코드가 조용히 무효화되는 사고 방지).
 * - **부수효과(알림·이메일·알림톡)는 하지 않는다.** 호출부(useOrgApplications)가 이미 하고
 *   있어서, 여기서 또 하면 신청자에게 중복 발송된다. 자동 승인 경로의 부수효과는
 *   `utils/sendApprovalSideEffects.ts` 가 담당한다.
 */
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { z } from "zod";
import { parseInput, docId } from "../utils/validateInput";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { checkRateLimitByUid } from "../utils/rateLimit";
import { getRateLimits } from "../utils/constants";
import { log, wrapHandler } from "../utils/helpers";
import { allocateInviteCode, inviteCodeFields } from "../utils/inviteCode";

const inputSchema = z.object({ orgId: docId("orgId가 필요합니다.") });

export const approveOrganization = onCall(
    {
        region: "asia-northeast3",
        enforceAppCheck: true,
    },
    wrapHandler("approveOrganization", async (request: CallableRequest) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
        }
        // 승인은 플랫폼 행위다 — claims 로 먼저 걸러 불필요한 문서 읽기를 줄인다.
        if (request.auth.token.role !== "superAdmin") {
            throw new HttpsError("permission-denied", "시스템 관리자만 기관을 승인할 수 있습니다.");
        }

        const rl = await getRateLimits("approveOrganization");
        await checkRateLimitByUid("approveOrganization", request.auth.uid, rl.max, rl.windowSec);

        const { orgId } = parseInput(inputSchema, request.data);

        const db = getFirestore();
        const orgRef = db.collection("organizations").doc(orgId);

        try {
            // 존재 확인은 트랜잭션 밖에서 — 안에서 throw 하면 SDK 가 감싸면서 "기관 없음"이
            // 일반 오류로 뭉개진다. 상태 재확인은 트랜잭션 안에서 다시 한다(경합 직렬화).
            const preSnap = await orgRef.get();
            if (!preSnap.exists) {
                throw new HttpsError("not-found", "기관을 찾을 수 없습니다.");
            }

            const outcome = await db.runTransaction(async (tx) => {
                const snap = await tx.get(orgRef);
                const status = snap.data()?.status;
                // 자동 승인 트리거와 동시에 눌렸거나 두 번 눌린 경우 — 코드를 덮어쓰지 않는다.
                if (status !== "pending") {
                    return { approved: false as const, status };
                }

                const code = await allocateInviteCode(
                    tx,
                    db.collection("organizations"),
                    orgId,
                );
                // 코드와 발급 시각은 항상 함께 쓴다(inviteCodeFields 주석)
                const fields = inviteCodeFields(code);
                tx.update(orgRef, {
                    status: "approved",
                    approvedAt: FieldValue.serverTimestamp(),
                    ...fields,
                });
                return {
                    approved: true as const,
                    inviteCode: fields.inviteCode,
                    inviteCodeIssuedAtMs: fields.inviteCodeIssuedAt.toMillis(),
                };
            });

            if (!outcome.approved) {
                log("WARNING", "approveOrganization", "pending 이 아니어서 승인하지 않았다", {
                    orgId,
                    status: String(outcome.status),
                });
                throw new HttpsError(
                    "failed-precondition",
                    "대기 중인 신청만 승인할 수 있습니다. 화면을 새로고침해 상태를 확인해주세요.",
                );
            }

            log("INFO", "approveOrganization", "기관 승인 완료", {
                orgId,
                callerUid: request.auth.uid,
            });
            return {
                inviteCode: outcome.inviteCode,
                inviteCodeIssuedAtMs: outcome.inviteCodeIssuedAtMs,
            };
        } catch (err: unknown) {
            if (err instanceof HttpsError) throw err;
            console.error("기관 승인 실패:", (err as Error).message);
            throw new HttpsError("internal", "기관 승인 처리 중 오류가 발생했습니다.");
        }
    }),
);
