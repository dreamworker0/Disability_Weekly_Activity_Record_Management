/**
 * sendManualApprovalAlimtalk — 수동 승인 시 알림톡 발송 (Callable Cloud Function)
 *
 * 프론트엔드에서 관리자가 수동 승인 버튼을 누를 때 호출됩니다.
 * 서버 환경변수(ALIMTALK_PROXY_URL/TOKEN)를 사용하여 알림톡을 발송합니다.
 */
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { wrapHandler } from "./helpers";
import { checkRateLimitByUid } from "./rateLimit";
import { getRateLimits } from "./constants";
import { getFirestore } from "firebase-admin/firestore";
import { sendApprovalAlimtalk } from "./sendAlimtalk";
import { sendApprovalEmailHelper } from "./sendApprovalEmail";
import { captureError, captureWarning } from "./sentry";
import { ALIMTALK_PROXY_TOKEN, GMAIL_APP_PASSWORD } from "./secretParams";
import { maskEmail } from "./maskPii";
import { z } from "zod";
import { parseInput, docId } from "./validateInput";

// docId 가 슬래시를 막는 것이 중요하다 — 아래 문서 경로를 템플릿으로 조립하므로
// "a/b/c" 같은 값이 오면 organizations 밖의 다른 문서를 가리킬 수 있었다.
const inputSchema = z.object({ orgId: docId("orgId가 필요합니다.") });

export const sendManualApprovalAlimtalk = onCall(
    // 알림톡 실패 시 이메일 폴백까지 가므로 두 시크릿 모두 필요
    { region: "asia-northeast3", secrets: [ALIMTALK_PROXY_TOKEN, GMAIL_APP_PASSWORD], enforceAppCheck: true },
    wrapHandler("sendManualApprovalAlimtalk", async (request: CallableRequest) => {
        // 인증 확인
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "인증이 필요합니다.");
        }
        // superAdmin 권한 확인
        if (request.auth.token.role !== "superAdmin") {
            throw new HttpsError("permission-denied", "시스템 관리자만 사용할 수 있습니다.");
        }

        // 유료·비멱등 발송 — 연타가 곧 신청자에게 중복 알림톡이다. 상한을 둔다.
        const rl = await getRateLimits("manualAlimtalk");
        await checkRateLimitByUid("sendManualApprovalAlimtalk", request.auth.uid, rl.max, rl.windowSec);

        const { orgId } = parseInput(inputSchema, request.data);

        const db = getFirestore();
        const orgDoc = await db.doc(`organizations/${orgId}`).get();

        if (!orgDoc.exists) {
            throw new HttpsError("not-found", "기관을 찾을 수 없습니다.");
        }

        const org = orgDoc.data()!;
        const phone = org.applicantPhone;
        const name = org.applicantName || org.name;
        const centerName = org.name;
        const inviteCode = org.inviteCode;

        if (!phone) {
            console.warn(`[ManualApproval] 전화번호 없음: ${centerName} (${orgId})`);
            return { success: false, message: "신청자 전화번호가 없습니다." };
        }

        if (!inviteCode) {
            console.warn(`[ManualApproval] 초대코드 없음: ${centerName} (${orgId})`);
            return { success: false, message: "초대코드가 없습니다." };
        }

        // 승인된 기관에만 보낸다 — 반려 알림톡(sendManualRejectionAlimtalk)과 같은 가드. 승인 이력이 있어
        // 초대코드가 남은 탈퇴·삭제·반려 기관에 "승인됐습니다 + 초대코드" 를 보내는 사고를 막는다.
        if (org.status !== "approved") {
            console.warn(`[ManualApproval] 승인 상태가 아님(${org.status}) → 발송 중단: ${centerName} (${orgId})`);
            return { success: false, message: "승인된 기관만 승인 안내를 보낼 수 있습니다." };
        }

        console.log(`[ManualApproval] 알림톡 발송 시작: ${centerName} (${orgId})`);
        const result = await sendApprovalAlimtalk(phone, name, centerName, inviteCode);

        if (!result.success) {
            // Sentry 경고 로깅
            captureWarning("Alimtalk delivery failed - triggering email fallback", {
                orgId,
                centerName,
                applicantPhone: phone,
                applicantEmail: org.applicantEmail || "N/A",
                alimtalkErrorCode: result.code,
                alimtalkErrorMessage: result.message,
            });

            // 이메일 Fallback
            if (org.applicantEmail) {
                console.log(`[ManualApproval] 알림톡 실패 -> 백업 이메일 발송: ${maskEmail(org.applicantEmail)}`);
                const emailResult = await sendApprovalEmailHelper(
                    org.applicantEmail,
                    centerName,
                    inviteCode,
                    name
                );

                if (emailResult.success) {
                    return {
                        success: true,
                        message: "알림톡 발송은 실패했으나, 신청자 이메일로 성공적으로 승인 이메일을 발송했습니다.",
                        fallbackUsed: "email",
                    };
                } else {
                    captureError(new Error("Alimtalk and Email Fallback both failed"), {
                        orgId,
                        centerName,
                        applicantEmail: org.applicantEmail,
                        emailErrorMessage: emailResult.message,
                    });
                    return {
                        success: false,
                        message: `알림톡 및 백업 이메일 전송에 모두 실패했습니다. (이메일 에러: ${emailResult.message})`,
                    };
                }
            } else {
                return {
                    success: false,
                    message: "알림톡 전송에 실패했으며, 이메일 백업을 발송할 신청자 이메일 정보가 없습니다.",
                };
            }
        }

        return {
            success: true,
            message: result.message || "알림톡이 성공적으로 발송되었습니다.",
        };
    })
);
