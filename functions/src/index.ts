import { initializeApp } from "firebase-admin/app";
import { setGlobalOptions } from "firebase-functions/v2";

// 시스템 전역 옵션 - 유휴 리소스 절감 및 불필요한 과금 방지
// concurrency: 가벼운 callable/trigger 기본값. 메모리 무거운 함수(OCR 등)는 개별 override.
setGlobalOptions({
    maxInstances: 50,
    memory: "256MiB",
    timeoutSeconds: 120,
    region: "asia-northeast3",
    concurrency: 15
});

// Firebase Admin 초기화 (모든 다른 모듈보다 먼저 실행되어야 함)
initializeApp();

// Sentry 에러 모니터링 초기화 (initializeApp 이후에 로드)
import "./utils/sentry";

// =======================
// 1. API (Callable / HTTP)
// =======================
export { ocrDocument } from "./api/ocrDocument";
export { holidayProxy } from "./api/holidayProxy";
export { disableUser } from "./api/disableUser";
export { restoreUser } from "./api/restoreUser";
export { reactivateUser } from "./api/reactivateUser";
export { joinOrganization } from "./api/joinOrganization";
// 위임받은 직원도 담당자 이름을 볼 수 있게 — 연락처를 뺀 기관 멤버 로스터
export { listOrgMembers } from "./api/listOrgMembers";
export { withdrawOrganization } from "./api/withdrawOrganization";
export { askAI } from "./api/askAI";
export { submitOrgApplication } from "./api/submitOrgApplication";
export { submitPublicFeedback } from "./api/submitPublicFeedback";
export { generateFeedbackDraft } from "./api/generateFeedbackDraft";
export { regenerateFeedbackDraft } from "./api/regenerateFeedbackDraft";
export { createOrder } from "./api/createOrder";
export { confirmPayment } from "./api/confirmPayment";
export { sendBulkReminder } from "./api/sendBulkReminder";
// 세션 접속기록 (ADR-0006 Phase 1) — IP·UA 는 서버만 알 수 있어 로그인 시 1회 호출
export { recordAuditSession } from "./api/recordAuditSession";

// =======================
// 2. Triggers (Firestore / Auth)
// =======================
export { setCustomClaims } from "./triggers/setCustomClaims";
export { trackFirstEmployee } from "./triggers/trackFirstEmployee";
export { onUserDelete } from "./triggers/onUserDelete";
export { notifyRoleChange } from "./triggers/notifyRoleChange";
export { autoApproveOrgApplication } from "./triggers/autoApproveOrgApplication";
// 개인정보 쓰기 감사 로그 (ADR-0006 Phase 1) — 행위자를 서버가 직접 기록하므로 위조 불가
export {
    auditBeneficiaryWrite,
    auditActivityRecordWrite,
    auditActivityPlanWrite,
    auditUserWrite,
    // 접근권한 변경(직원 메뉴 위임)만 골라 기록 — 3년 보관 트랙(고시 제5조)
    auditOrgPermissionWrite,
} from "./triggers/auditDataWrite";

// =======================
// 3. Scheduler
// =======================
export { syncHolidaysScheduled } from "./scheduler/syncHolidays";
export { backupFirestore } from "./scheduler/backupFirestore";
// 접속기록 월 1회 별도 아카이브 (고시 제8조 3항 위·변조 방지)
export { archiveAccessLogs } from "./scheduler/archiveAccessLogs";
export { autoPurgeOrgs } from "./scheduler/autoPurgeOrgs";
export { cleanupCertificateImages } from "./scheduler/cleanupCertificateImages";
export { sendInactiveOrgAlimtalkScheduled } from "./scheduler/sendInactiveOrgAlimtalkScheduled";
export { computeDashboardStats } from "./scheduler/computeDashboardStatsScheduler";
export { snapshotMonthlyBilling } from "./scheduler/snapshotMonthlyBilling";
// 예정 종결일이 지난 이용자의 isActive 를 매일 자정에 내린다
export { syncTerminatedBeneficiaries } from "./scheduler/syncTerminatedBeneficiaries";
// '차단됨'으로 표시된 계정이 실제로 잠겨 있는지 매일 대조 — 회수 누락은 눈에 띄지 않는다
export { reconcileRevokedAccess } from "./scheduler/reconcileRevokedAccess";
export { auditOrphanReferences } from "./scheduler/auditOrphanReferences";

// =======================
// 4. Utils (알림 및 공통 헬퍼)
// =======================
export { sendAdminNotice } from "./utils/sendAdminNotice";
export { sendApprovalEmail } from "./utils/sendApprovalEmail";
export { sendManualApprovalAlimtalk } from "./utils/sendManualApprovalAlimtalk";
export { sendManualRejectionAlimtalk } from "./utils/sendManualRejectionAlimtalk";
export { notifyNewApplication } from "./utils/notifyNewApplication";
export { sendFeedbackReply } from "./utils/sendFeedbackReply";

// =======================
// 5. Caching
// =======================
export { refreshDashboardStats } from "./caching/refreshDashboardStats";

