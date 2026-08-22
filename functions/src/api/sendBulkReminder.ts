/**
 * sendBulkReminder — 미활성 기관 일괄 알림톡 발송
 * onCall 함수: superAdmin이 멤버 없는 승인 기관에 리마인더 알림톡을 일괄 발송
 *
 * ## 두 가지를 반드시 지킨다
 *
 * 1. **기관별 중복 발송 금지** — 정기 스케줄러(`sendInactiveOrgAlimtalkScheduled`)와 대상이
 *    겹친다. 가드 없이 누르면 이번 주에 이미 안내받은 기관에 또 간다. 발송 직전에
 *    `claimReminderSlot` 으로 선점한다(사유: `utils/reminderDedup.ts`).
 * 2. **잘려도 이어서** — 발송은 프록시 레이트리밋 때문에 순차이고 건당 최대 8초다. 함수
 *    타임아웃(120초)에 그대로 걸리면 중간에서 잘리는데, 선점 기록이 남아 있으므로 다시
 *    호출하면 보낸 곳을 건너뛰고 이어서 보낸다. 잘리기 전에 스스로 멈춰 결과를 돌려준다 —
 *    타임아웃으로 죽으면 호출자는 어디까지 갔는지도 알 수 없다.
 */
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import { sendReminderAlimtalk } from "../utils/sendAlimtalk";
import { ALIMTALK_PROXY_TOKEN } from "../utils/secretParams";
import { checkRateLimitByUid } from "../utils/rateLimit";
import { getRateLimits } from "../utils/constants";
import { claimReminderSlot, releaseReminderSlot } from "../utils/reminderDedup";

const TIMEOUT_SECONDS = 120;

/**
 * 이 시각을 넘기면 새 발송을 시작하지 않고 정리하고 나온다.
 * 건당 최대 8초(`sendAlimtalk` 타임아웃)이므로 12초 여유면 진행 중인 한 건을 마치고
 * 결과를 직렬화해 돌려줄 시간이 남는다.
 */
const SOFT_DEADLINE_MS = (TIMEOUT_SECONDS - 12) * 1000;

export const sendBulkReminder = onCall(
    { region: "asia-northeast3", timeoutSeconds: TIMEOUT_SECONDS, enforceAppCheck: true, secrets: [ALIMTALK_PROXY_TOKEN] },
    async (request) => {
        if (!request.auth) throw new HttpsError("unauthenticated", "인증이 필요합니다.");
        if (request.auth.token.role !== "superAdmin") throw new HttpsError("permission-denied", "시스템 관리자만 사용할 수 있습니다.");

        // 알림톡은 건당 비용이 나가는 외부 발송이다. superAdmin 계정이 탈취되거나 버튼이
        // 연타되는 경우를 계정 단위에서 한 번 막는다(기관별 가드와 다른 층의 방어).
        const limit = await getRateLimits("sendBulkReminder");
        await checkRateLimitByUid("sendBulkReminder", request.auth.uid, limit.max, limit.windowSec);

        const startedAt = Date.now();
        const db = getFirestore();
        const orgsSnap = await db.collection("organizations").where("status", "==", "approved").get();

        // 멤버 존재 여부를 기관별 쿼리(N+1) 대신 users 1회 조회로 판별한다.
        // organizationId 필드만 select 해 페이로드를 줄인다.
        const usersSnap = await db.collection("users").select("organizationId").get();
        const orgsWithMembers = new Set<string>();
        usersSnap.docs.forEach(u => {
            const oid = u.get("organizationId");
            if (typeof oid === "string" && oid) orgsWithMembers.add(oid);
        });

        const results: { orgName: string; phone: string; success: boolean; message?: string }[] = [];
        let sentCount = 0; let failCount = 0; let noPhoneCount = 0; let skippedCount = 0;
        /** 소프트 데드라인에 걸려 손도 못 댄 기관 수. 호출자에게 "다시 눌러야 한다"를 알린다. */
        let remainingCount = 0;

        for (const orgDoc of orgsSnap.docs) {
            const org = orgDoc.data();
            if (orgsWithMembers.has(orgDoc.id)) continue; // 멤버 1명 이상이면 활성 기관 → 스킵

            const phone = org.applicantPhone || org.phone;
            if (!phone) { noPhoneCount++; results.push({ orgName: org.name, phone: "-", success: false, message: "전화번호 없음" }); continue; }

            const name = org.applicantName || org.name;
            const inviteCode = org.inviteCode || "";
            if (!inviteCode) { results.push({ orgName: org.name, phone, success: false, message: "초대코드 없음" }); failCount++; continue; }

            // 발송을 시작할 시간이 남았는지 먼저 본다. 선점부터 하면 보내지도 않은 기관을
            // 7일간 잠가 버린다.
            if (Date.now() - startedAt > SOFT_DEADLINE_MS) { remainingCount++; continue; }

            // 최근에 이미 안내받은 기관인지 확인하고 선점한다.
            if (!(await claimReminderSlot(orgDoc.id, "manual"))) {
                skippedCount++;
                results.push({ orgName: org.name, phone, success: false, message: "최근 발송됨 — 건너뜀" });
                continue;
            }

            try {
                const result = await sendReminderAlimtalk(phone, name, org.name, inviteCode);
                if (result.success) sentCount++; else { failCount++; await releaseReminderSlot(orgDoc.id); }
                results.push({ orgName: org.name, phone, success: result.success, message: result.message });
            } catch (err: unknown) {
                // 예외로 빠져도 선점은 반드시 되돌린다 — 남기면 실패한 기관이 7일간 잠긴다.
                failCount++;
                await releaseReminderSlot(orgDoc.id);
                results.push({ orgName: org.name, phone, success: false, message: (err as Error).message });
            }
        }

        console.log(`[BulkReminder] 완료: 성공 ${sentCount}, 실패 ${failCount}, 번호없음 ${noPhoneCount}, 건너뜀 ${skippedCount}, 남음 ${remainingCount}`);
        return { sentCount, failCount, noPhoneCount, skippedCount, remainingCount, results };
    }
);
