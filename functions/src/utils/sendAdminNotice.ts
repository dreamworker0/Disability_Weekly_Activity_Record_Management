/**
 * sendAdminNotice — 기관 소속 사용자가 전체에게 공지사항 전송
 */
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { wrapHandler } from "./helpers";
import { z } from "zod";
import { parseInput, docId, trimmed } from "./validateInput";
import { getFirestore } from "firebase-admin/firestore";
import { sendPushToOrg, createInAppNotificationForOrg } from "./sendNotification";
import { checkRateLimitByUid } from "./rateLimit";
import { getRateLimits } from "./constants";
import { assertCallerActive } from "./callerGuard";

const db = getFirestore();

const REQUIRED = "orgId, title, message는 필수입니다.";
// 제목·본문은 FCM 페이로드와 인앱 알림 문서에 그대로 들어간다 — 예전에는 상한이 없었다.
// FCM 메시지 전체 한도가 4KB 라 그 안에 들어가는 값으로 자른다.
const inputSchema = z.object({
    orgId: docId(REQUIRED),
    title: trimmed(REQUIRED, 100),
    message: trimmed(REQUIRED, 1000),
});

export const sendAdminNotice = onCall(
    { region: "asia-northeast3", enforceAppCheck: true },
    wrapHandler("sendAdminNotice", async (request: CallableRequest) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
        }

        const uid = request.auth.uid;

        // Rate Limiting: 사용자당 시간당 20회 (스팸 방지)
        const rl = await getRateLimits("sendAdminNotice");
        await checkRateLimitByUid("sendAdminNotice", uid, rl.max, rl.windowSec);

        const { orgId, title, message } = parseInput(inputSchema, request.data);

        const userDoc = await db.collection("users").doc(uid).get();
        if (!userDoc.exists) {
            throw new HttpsError("permission-denied", "사용자를 찾을 수 없습니다.");
        }

        const userData = userDoc.data()!;
        if (!["superAdmin", "admin", "employee"].includes(userData.role as string)) {
            throw new HttpsError("permission-denied", "기관 소속 사용자만 공지를 보낼 수 있습니다.");
        }

        if (userData.organizationId !== orgId) {
            throw new HttpsError("permission-denied", "자기 기관에만 공지를 보낼 수 있습니다.");
        }
        // 직원도 부를 수 있는 기관 전체 발송이다 — 비활성·퇴사 직후 남은 토큰(최대 1시간)으로
        // 기관 전원에게 공지를 보내지 못하게 한다(disableUser·withdrawOrganization 과 같은 가드).
        await assertCallerActive(request.auth, userData);

        try {
            const senderName = (userData.name as string) || (userData.email as string) || "관리자";

            await createInAppNotificationForOrg(
                orgId,
                "admin_notice",
                title,
                `${senderName}: ${message}`,
                null
            );

            await sendPushToOrg(
                orgId,
                {
                    title: `공지: ${title}`,
                    body: message,
                },
                uid
            );

            console.log(`Admin notice sent: org=${orgId}, title="${title}", by=${senderName}`);
            return { success: true };
        } catch (err: unknown) {
            console.error("Admin notice failed:", (err as Error).message);
            throw new HttpsError("internal", "공지 전송에 실패했습니다.");
        }
    })
);
