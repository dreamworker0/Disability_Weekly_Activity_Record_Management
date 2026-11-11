/**
 * auditReviewReminder — 지난달 접속기록 점검을 남기지 않은 기관의 관리자에게 알림.
 *
 * 고시 제8조 2항·내부관리계획 7.4 는 **월 1회 점검**을 요구한다. 점검 화면이 있어도 매달
 * 열어 보지 않으면 의무가 조용히 비고, 감사 때에야 드러난다. 그래서 매월 1일과 8일 새벽에
 * "지난달 점검 기록(auditReviews)이 없는 기관"을 골라 그 기관 관리자에게 앱 내 알림 + 푸시를 보낸다.
 * 8일은 1일 알림을 놓친 경우의 재알림이다 — 점검을 남기면 그 뒤로는 오지 않는다.
 *
 * 별도 스케줄 함수가 아니라 nightlyMaintenance 의 작업이다(스케줄러 작업 수 = 고정비).
 * 매일 돌지만 KST 1일·8일이 아니면 바로 끝난다 — 읽기 0건.
 */
import { getFirestore } from "firebase-admin/firestore";
import { createInAppNotification, sendPushToUser } from "../utils/sendNotification";
import { log } from "../utils/helpers";
import { isRevokedStatus } from "../utils/customClaims";
import { previousYearMonthKst } from "./archiveAccessLogs";

/** 알림을 보내는 날(KST 일자) */
export const REMINDER_DAYS: readonly number[] = [1, 8];
export const AUDIT_REVIEW_REMINDER_TYPE = "audit_review_reminder";
const APP_LOGS_URL = "https://disability-record-app.web.app/admin/logs";

export function kstDayOfMonth(now: Date): number {
    return new Date(now.getTime() + 9 * 60 * 60 * 1000).getUTCDate();
}

/** '2026-09' → '2026년 9월' */
export function formatYearMonthKo(yearMonth: string): string {
    const [y, m] = yearMonth.split("-");
    return `${y}년 ${Number(m)}월`;
}

/**
 * 알림을 받을 관리자인가 — 비활성·퇴사·승인 대기 계정은 뺀다.
 *
 * 실제로 접근을 회수하는 상태값은 `disabled`(비활성)·`resigned`(퇴사)다(utils/customClaims.ts 의
 * isRevokedStatus — 회수·claims 동기화와 같은 판정). 예전에는 쓰이지 않는 `"inactive"` 만 걸러,
 * 비활성·퇴사한 관리자에게도 점검 알림 푸시가 갔다. `"inactive"` 는 옛 데이터를 위해 계속 거른다.
 */
export function isActiveAdmin(data: Record<string, unknown>): boolean {
    if (data.role !== "admin") return false;
    if (data.isActive === false) return false;
    if (isRevokedStatus(data.status)) return false;
    return data.status !== "inactive" && data.status !== "pending";
}

export interface ReminderResult {
    skipped?: string;
    yearMonth?: string;
    orgsChecked: number;
    orgsReminded: number;
    adminsNotified: number;
}

export async function runAuditReviewReminder(now: Date = new Date()): Promise<ReminderResult> {
    const day = kstDayOfMonth(now);
    if (!REMINDER_DAYS.includes(day)) {
        return { skipped: `KST ${day}일 — 알림일 아님`, orgsChecked: 0, orgsReminded: 0, adminsNotified: 0 };
    }

    const db = getFirestore();
    const yearMonth = previousYearMonthKst(now);
    const label = formatYearMonthKo(yearMonth);
    const orgs = await db.collection("organizations").where("status", "==", "approved").select().get();

    const result: ReminderResult = { yearMonth, orgsChecked: orgs.size, orgsReminded: 0, adminsNotified: 0 };

    for (const org of orgs.docs) {
        const orgId = org.id;
        try {
            const [reviews, logCount] = await Promise.all([
                db.collection(`organizations/${orgId}/auditReviews`)
                    .where("targetYearMonth", "==", yearMonth).limit(1).get(),
                db.collection(`organizations/${orgId}/accessLogs`)
                    .where("yearMonth", "==", yearMonth).count().get(),
            ]);
            // 이미 점검했거나, 그 달 기록이 하나도 없으면(가입 전 등) 보낼 이유가 없다
            if (!reviews.empty || logCount.data().count === 0) continue;

            const admins = await db.collection("users").where("organizationId", "==", orgId).where("role", "==", "admin").get();
            const targets = admins.docs.filter(d => isActiveAdmin(d.data()));
            if (targets.length === 0) continue;

            const title = `${label} 접속기록 점검을 남겨 주세요`;
            const message = `${label} 접속기록 점검 기록이 아직 없습니다. 개인정보 보호 기준상 매월 점검이 필요합니다. `
                + `기록 관리 → 접속기록 점검에서 '점검 초안 만들기'로 1분 안에 남길 수 있습니다. ${APP_LOGS_URL}`;
            for (const admin of targets) {
                await createInAppNotification(admin.id, AUDIT_REVIEW_REMINDER_TYPE, title, message, orgId);
                await sendPushToUser(admin.id, { title, body: "기록 관리 → 접속기록 점검에서 남길 수 있습니다." }, { link: APP_LOGS_URL });
            }
            result.orgsReminded += 1;
            result.adminsNotified += targets.length;
        } catch (err) {
            // 한 기관 실패가 다른 기관 알림을 막지 않는다. 러너가 실패 신호를 따로 모으지 않으므로 로그로 남긴다.
            log("ERROR", "auditReviewReminder", `기관 ${orgId} 알림 실패`, { err: String(err) });
        }
    }

    log("INFO", "auditReviewReminder", `${yearMonth} 점검 알림`, { ...result });
    return result;
}
