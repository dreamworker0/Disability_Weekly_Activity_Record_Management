/**
 * sendBulkReminder — 미활성 기관 일괄 알림톡 발송
 * onCall 함수: superAdmin이 멤버 없는 승인 기관에 리마인더 알림톡을 일괄 발송
 */
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import { sendReminderAlimtalk } from "../utils/sendAlimtalk";
import { ALIMTALK_PROXY_TOKEN } from "../utils/secretParams";

export const sendBulkReminder = onCall(
    { region: "asia-northeast3", timeoutSeconds: 120, enforceAppCheck: true, secrets: [ALIMTALK_PROXY_TOKEN] },
    async (request) => {
        if (!request.auth) throw new HttpsError("unauthenticated", "인증이 필요합니다.");
        if (request.auth.token.role !== "superAdmin") throw new HttpsError("permission-denied", "시스템 관리자만 사용할 수 있습니다.");
        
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
        let sentCount = 0; let failCount = 0; let noPhoneCount = 0;

        for (const orgDoc of orgsSnap.docs) {
            const org = orgDoc.data();
            if (orgsWithMembers.has(orgDoc.id)) continue; // 멤버 1명 이상이면 활성 기관 → 스킵

            const phone = org.applicantPhone || org.phone;
            if (!phone) { noPhoneCount++; results.push({ orgName: org.name, phone: "-", success: false, message: "전화번호 없음" }); continue; }

            const name = org.applicantName || org.name;
            const inviteCode = org.inviteCode || "";
            if (!inviteCode) { results.push({ orgName: org.name, phone, success: false, message: "초대코드 없음" }); failCount++; continue; }

            const result = await sendReminderAlimtalk(phone, name, org.name, inviteCode);
            if (result.success) sentCount++; else failCount++;
            results.push({ orgName: org.name, phone, success: result.success, message: result.message });
        }
        console.log(`[BulkReminder] 완료: 성공 ${sentCount}, 실패 ${failCount}, 번호없음 ${noPhoneCount}`);
        return { sentCount, failCount, noPhoneCount, results };
    }
);
