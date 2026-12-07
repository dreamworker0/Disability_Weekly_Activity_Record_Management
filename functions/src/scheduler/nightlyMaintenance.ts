/**
 * nightlyMaintenance — 매일 새벽 정비 배치 (Cloud Scheduler 작업 1개)
 *
 * 2026-10 에 접속기록 점검 알림(auditReviewReminder)을 다섯 번째 작업으로 더했다 — 새 스케줄러 작업을 만들지 않으려고.
 * 2026-12 에 탈퇴 사용자 익명화(anonymizeDeletedAuthUsers)를 여섯 번째로 더했다 — 1세대 Auth 트리거
 * `onUserDelete` 를 대신한다(Gen1 이 nodejs24 를 막아서 — R21).
 *
 * 합치기 전에는 네 개의 개별 스케줄 함수였다(00:05 / 03:20 / 04:00 / 06:00).
 * 작업 수가 곧 고정비라 하나로 묶었다 — 사유·트레이드오프는 `maintenanceRunner.ts`.
 *
 * ## 실행 시각을 00:05 로 잡은 이유
 *
 * 합치면 시각이 하나로 통일되는데, **가장 이른 시각**을 고른다. 늦추면 종결 처리
 * (`syncTerminatedBeneficiaries`)가 그만큼 늦게 반영되어, 그 사이에 종결된 이용자의
 * 활동기록이 입력될 수 있다. 나머지 세 작업(권한 대조·보존기간 파기·공휴일 동기화)은
 * 새벽 어느 시각이든 무관하므로, 제약이 있는 쪽에 맞춘다.
 *
 * ## retryCount 를 0 으로 둔 이유
 *
 * 합치기 전 `cleanupCertificateImages` 만 1 이었다. 묶인 뒤의 재시도는 **성공한 작업까지
 * 다시 돌리므로**, 이득(보존기간 파기 하루 앞당김)보다 대가(중복 실행·알림 배증)가 크다.
 * 파기 규칙은 30일 기준이라 하루 밀려도 무해하고, 공휴일 동기화는 애초에 "다음 날 실행이
 * 따라잡는다"가 재시도 전략이다.
 */
import { onSchedule } from "firebase-functions/v2/scheduler";
import { runMaintenanceTasks, type MaintenanceTask } from "./maintenanceRunner";
import { runSyncTerminatedBeneficiaries } from "./syncTerminatedBeneficiaries";
import { runReconcileRevokedAccess } from "./reconcileRevokedAccess";
import { runAnonymizeDeletedAuthUsers } from "./anonymizeDeletedAuthUsers";
import { runCleanupCertificateImages } from "./cleanupCertificateImages";
import { runSyncHolidays } from "./syncHolidays";
import { runAuditReviewReminder } from "./auditReviewReminder";

/** 실행 순서대로. 테스트가 주간 목록과 겹치지 않는지 대조한다. */
export const NIGHTLY_TASKS: readonly MaintenanceTask[] = [
    // 종결 반영이 먼저다 — 뒤 작업들이 이용 상태를 읽는다.
    { name: "syncTerminatedBeneficiaries", run: runSyncTerminatedBeneficiaries },
    { name: "reconcileRevokedAccess", run: runReconcileRevokedAccess },
    // Auth 계정이 삭제된 사용자의 users 문서 익명화 — 예전 1세대 onUserDelete 트리거의 대체
    { name: "anonymizeDeletedAuthUsers", run: runAnonymizeDeletedAuthUsers },
    { name: "cleanupCertificateImages", run: runCleanupCertificateImages },
    { name: "syncHolidays", run: runSyncHolidays },
    // 매월 1·8일만 실제로 동작한다(그 외 날은 읽기 0건으로 끝남) — 지난달 접속기록 점검 독촉
    { name: "auditReviewReminder", run: () => runAuditReviewReminder() },
];

export const nightlyMaintenance = onSchedule(
    {
        // Cloud Scheduler 는 cron 을 timeZone(KST) 기준으로 해석한다 — UTC 로 변환해 적지 말 것.
        schedule: "5 0 * * *", // 매일 00:05 KST
        timeZone: "Asia/Seoul",
        retryCount: 0,
        // 네 작업이 순차로 돌므로 개별 예산(각 300s)의 합보다 넉넉히 잡는다.
        timeoutSeconds: 540,
        memory: "512MiB",
    },
    async () => {
        await runMaintenanceTasks("nightlyMaintenance", NIGHTLY_TASKS);
    },
);
