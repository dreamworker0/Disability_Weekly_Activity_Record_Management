/**
 * sendManualRejectionAlimtalk — 기관 신청 반려 시 알림톡 발송 (Callable Cloud Function)
 *
 * superAdmin 이 신청 관리 화면에서 '거절'을 누를 때 호출된다.
 * 반려 사유는 클라이언트가 보낸 값을 믿지 않고 **문서에 저장된 rejectionReason 을 읽어** 쓴다
 * (사유는 승인/거절 기록이므로 문서가 단일 진실 공급원이며, 알림톡 내용과 기록이 어긋나면 안 된다).
 *
 * ⚠️ 승인 알림톡(sendManualApprovalAlimtalk)과 달리 **이메일 폴백이 없다.**
 *    반려 안내 이메일 템플릿이 아직 없어서, 실패 시에는 실패를 그대로 반환해 운영자가 알 수 있게 한다.
 * ⚠️ 발송은 비멱등이다 — 이 함수를 재호출하면 신청자에게 반려 알림톡이 중복 발송된다.
 *    자동 재시도를 붙이지 말 것 (cloud-functions 룰 §7 주의사항 5).
 */
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { wrapHandler } from "./helpers";
import { checkRateLimitByUid } from "./rateLimit";
import { getRateLimits } from "./constants";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { sendRejectionAlimtalk } from "./sendAlimtalk";
import { captureWarning } from "./sentry";
import { ALIMTALK_PROXY_TOKEN } from "./secretParams";
import { z } from "zod";
import { parseInput, docId } from "./validateInput";

/** 신청일자 표기 — 알림톡 #{신청일자} 변수. 서버는 UTC 라 반드시 KST 로 변환한다. */
function formatAppliedDate(createdAt: unknown): string {
    const date =
        createdAt instanceof Timestamp ? createdAt.toDate()
            : createdAt instanceof Date ? createdAt
                : null;
    if (!date) return "확인 불가";
    // ko-KR + Asia/Seoul → "2026. 7. 28." → 점·공백 정리해 "2026.07.28"
    const parts = new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).formatToParts(date);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    return `${get("year")}.${get("month")}.${get("day")}`;
}

// 승인 알림톡과 같은 이유로 슬래시를 막는다(문서 경로를 템플릿으로 조립한다).
const inputSchema = z.object({ orgId: docId("orgId가 필요합니다.") });

export const sendManualRejectionAlimtalk = onCall(
    { region: "asia-northeast3", secrets: [ALIMTALK_PROXY_TOKEN], enforceAppCheck: true },
    wrapHandler("sendManualRejectionAlimtalk", async (request: CallableRequest) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "인증이 필요합니다.");
        }
        if (request.auth.token.role !== "superAdmin") {
            throw new HttpsError("permission-denied", "시스템 관리자만 사용할 수 있습니다.");
        }

        // 유료·비멱등 발송 — 연타가 곧 신청자에게 중복 알림톡이다. 상한을 둔다.
        const rl = await getRateLimits("manualAlimtalk");
        await checkRateLimitByUid("sendManualRejectionAlimtalk", request.auth.uid, rl.max, rl.windowSec);

        const { orgId } = parseInput(inputSchema, request.data);

        const db = getFirestore();
        const orgDoc = await db.doc(`organizations/${orgId}`).get();
        if (!orgDoc.exists) {
            throw new HttpsError("not-found", "기관을 찾을 수 없습니다.");
        }

        const org = orgDoc.data()!;
        const orgName = (org.name as string) || "신청 기관";
        const phone = org.applicantPhone as string | undefined;
        const name = (org.applicantName as string) || orgName;
        const reason = (org.rejectionReason as string | undefined)?.trim();

        // 반려되지 않은 건에 반려 알림톡을 보내는 사고 방지
        if (org.status !== "rejected") {
            console.warn(`[ManualRejection] 반려 상태가 아님 → 발송 중단: ${orgName} (${orgId})`);
            return { success: false, message: "반려 상태인 기관만 반려 안내를 보낼 수 있습니다." };
        }
        if (!phone) {
            console.warn(`[ManualRejection] 전화번호 없음: ${orgName} (${orgId})`);
            return { success: false, message: "신청자 전화번호가 없습니다." };
        }
        // 빈 변수는 알리고가 거부한다 — 사유 없이 발송을 시도하지 않는다.
        if (!reason) {
            console.warn(`[ManualRejection] 반려 사유 없음: ${orgName} (${orgId})`);
            return { success: false, message: "반려 사유가 저장되어 있지 않아 발송하지 않았습니다." };
        }

        const appliedDate = formatAppliedDate(org.createdAt);
        console.log(`[ManualRejection] 반려 알림톡 발송 시작: ${orgName} (${orgId})`);
        const result = await sendRejectionAlimtalk(phone, name, orgName, appliedDate, reason);

        if (!result.success) {
            // 승인과 달리 폴백 경로가 없으므로 운영자가 수동 연락해야 한다 — 경고로 남긴다.
            captureWarning("Rejection alimtalk delivery failed (no fallback)", {
                orgId,
                orgName,
                alimtalkErrorCode: result.code,
                alimtalkErrorMessage: result.message,
            });
            return {
                success: false,
                message: result.message || "반려 안내 알림톡 발송에 실패했습니다.",
            };
        }

        return { success: true, message: result.message || "반려 안내 알림톡을 발송했습니다." };
    })
);
