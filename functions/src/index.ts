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
export { disableUser } from "./api/disableUser";
export { restoreUser } from "./api/restoreUser";
export { reactivateUser } from "./api/reactivateUser";
export { joinOrganization } from "./api/joinOrganization";
// 초대코드 재발급 — 값을 클라이언트가 정하면 남의 기관 코드를 복제할 수 있어 서버 전용이다
export { regenerateInviteCode } from "./api/regenerateInviteCode";
// 기관 수동 승인 — 승인 + 초대코드 발급을 한 트랜잭션으로. 코드를 클라이언트가 만들지 않는다
export { approveOrganization } from "./api/approveOrganization";
// 위임받은 직원도 담당자 이름을 볼 수 있게 — 연락처를 뺀 기관 멤버 로스터
export { listOrgMembers } from "./api/listOrgMembers";
export { withdrawOrganization } from "./api/withdrawOrganization";
// 슈퍼관리자 즉시 영구 삭제 — 자동 파기(autoPurgeOrgs)와 같은 범위. 클라이언트는 업무 데이터를 지울 수 없다
export { purgeOrganizationNow } from "./api/purgeOrganizationNow";
// 증빙서류 열람 — 다운로드 토큰 URL 대신 superAdmin 인가를 거쳐 파일을 내려준다
export { getOrgDocument } from "./api/getOrgDocument";
export { askAI } from "./api/askAI";
export { submitOrgApplication } from "./api/submitOrgApplication";
export { submitPublicFeedback } from "./api/submitPublicFeedback";
export { generateFeedbackDraft } from "./api/generateFeedbackDraft";
export { regenerateFeedbackDraft } from "./api/regenerateFeedbackDraft";
export { createOrder } from "./api/createOrder";
export { confirmPayment } from "./api/confirmPayment";
// 세션 접속기록 (ADR-0006 Phase 1) — IP·UA 는 서버만 알 수 있어 로그인 시 1회 호출
export { recordAuditSession } from "./api/recordAuditSession";

// =======================
// 2. Triggers (Firestore / Auth)
// =======================
export { setCustomClaims } from "./triggers/setCustomClaims";
export { trackFirstEmployee } from "./triggers/trackFirstEmployee";
// onUserDelete(1세대 Auth 트리거)는 2026-12 에 없앴다 — 익명화는 nightlyMaintenance 의
// anonymizeDeletedAuthUsers 가 한다(Gen1 이 nodejs24 를 막아서, R21).
export { notifyRoleChange } from "./triggers/notifyRoleChange";
export { autoApproveOrgApplication } from "./triggers/autoApproveOrgApplication";
// 개인정보 쓰기 감사 로그 (ADR-0006 Phase 1) — 행위자를 서버가 직접 기록하므로 위조 불가
export {
    auditBeneficiaryWrite,
    auditActivityRecordWrite,
    auditActivityPlanWrite,
    auditUserWrite,
    // 특이사항·축소사유가 있는 월별 활동, 이용자 성명이 있는 바우처 결제,
    // 급여량 변경 이력(서브컬렉션), 이용자↔담당인력 배정
    auditBeneficiaryMonthlyActivityWrite,
    auditVoucherPaymentWrite,
    auditClassMatchingWrite,
    auditHourHistoryWrite,
    // 접근권한 변경(직원 메뉴 위임)만 골라 기록 — 3년 보관 트랙(고시 제5조)
    auditOrgPermissionWrite,
} from "./triggers/auditDataWrite";

// =======================
// 3. Scheduler
// =======================
// onSchedule 함수 하나가 Cloud Scheduler 작업 하나이고, 작업 수는 실행 빈도와 무관한
// 고정비다(3개 무료, 이후 작업당 월 $0.10). 그래서 새벽·일요일 정비 배치는 개별 함수로
// 두지 않고 두 러너로 묶었다 — 사유·트레이드오프는 scheduler/maintenanceRunner.ts.
//
//   nightlyMaintenance = syncTerminatedBeneficiaries + reconcileRevokedAccess
//                        + cleanupCertificateImages + syncHolidays + auditReviewReminder(매월 1·8일)
//   weeklyMaintenance  = backupFirestore + autoPurgeOrgs + auditOrphanReferences
//
// 개별 작업을 되살릴 때는 여기 export 를 늘리기 전에 위 러너에서 빼야 한다 —
// 양쪽에 있으면 같은 작업이 하루에 두 번 돈다(파기·삭제 작업은 그게 사고다).
export { nightlyMaintenance } from "./scheduler/nightlyMaintenance";
export { weeklyMaintenance } from "./scheduler/weeklyMaintenance";
// 접속기록 월 1회 별도 아카이브 (고시 제8조 3항 위·변조 방지)
export { archiveAccessLogs } from "./scheduler/archiveAccessLogs";
export { computeDashboardStats } from "./scheduler/computeDashboardStatsScheduler";
export { snapshotMonthlyBilling } from "./scheduler/snapshotMonthlyBilling";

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

