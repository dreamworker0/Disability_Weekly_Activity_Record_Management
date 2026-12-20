/**
 * weeklyMaintenance — 매주 일요일 정비 배치 (Cloud Scheduler 작업 1개)
 *
 * 합치기 전에는 세 개의 개별 스케줄 함수였다(일요일 03:00 / 04:00 / 05:00).
 * 사유·트레이드오프는 `maintenanceRunner.ts`.
 *
 * ## 순서는 안전장치가 **아니다** — 선행 성공 조건이 안전장치다
 *
 * `autoPurgeOrgs` 는 기관과 소속 users 를 **영구 삭제**한다. 그래서 합치기 전에도
 * "03:00 전체 백업 이후"라고 시각을 어긋나게 잡아 뒀는데, 그건 두 스케줄이 각자
 * 제 시각에 제대로 돌기를 기대하는 관행일 뿐이었다(백업이 늦어지거나 실패하면 깨진다).
 * 합치면서 순서는 보장됐지만 **백업이 실패한 주에도 영구 삭제는 그대로 진행**됐다 —
 * 작업별 try/catch 격리가 그렇게 동작하고, 게다가 그때의 `backupFirestore` 는 export
 * *요청*만 보내고 성공으로 끝났으므로 애초에 "실패" 로 보이지도 않았다.
 *
 * 이제 `autoPurgeOrgs` 는 `requires: ["backupFirestore"]` 로 묶여 있고,
 * `backupFirestore` 는 LRO 완료를 확인해 `succeeded` 일 때만 통과시킨다
 * (`backupSucceeded`). 확인 못 한 주는 파기가 **보류**되고 ERROR 알림이 뜬다.
 * 배경은 `docs/decisions/0020-backup-verified-before-purge.md`.
 *
 * ## retryCount 를 1 로 둔 이유
 *
 * 새벽 배치와 반대로 여기는 재시도를 남긴다 — 주 1회 실행이라 실패하면 **다음 기회가
 * 일주일 뒤**이고, 그중 하나가 재해복구의 근거인 전체 백업이다. 세 작업 모두 재실행이
 * 안전하다: 백업은 같은 날짜 경로를 다시 쓰고, 파기는 이미 지운 것을 다시 찾지 못하며,
 * 고아 참조 점검은 읽기 전용이다. 대가는 실패 시 알림이 두 번 오는 것뿐이다
 * (OPERATIONS.md §4.2 의 "한 번의 실행에 두 건" 주의가 여기에 해당한다).
 */
import { onSchedule } from "firebase-functions/v2/scheduler";
import { runMaintenanceTasks, type MaintenanceTask } from "./maintenanceRunner";
import { runBackupFirestore, backupSucceeded } from "./backupFirestore";
import { runAutoPurgeOrgs } from "./autoPurgeOrgs";
import { runAuditOrphanReferences } from "./auditOrphanReferences";

/** 실행 순서대로. 백업 → 파기는 순서가 아니라 `requires` 로 묶여 있다는 것이 요점이다. */
export const WEEKLY_TASKS: readonly MaintenanceTask[] = [
    // 백업이 먼저다 — 아래 영구 삭제가 지우는 것을 되돌릴 수 있는 유일한 근거다.
    // `confirmSuccess` 가 LRO 완료 확인(succeeded)만 통과시킨다. 요청 접수는 성공이 아니다.
    { name: "backupFirestore", run: runBackupFirestore, confirmSuccess: backupSucceeded },
    // 백업이 확인되지 않은 주에는 **돌지 않는다.** 파기가 미뤄지는 것은 되돌릴 수 있고,
    // 백업 없는 영구 삭제는 되돌릴 수 없다.
    { name: "autoPurgeOrgs", run: runAutoPurgeOrgs, requires: ["backupFirestore"] },
    // 읽기 전용 점검이라 백업과 무관하게 계속 돈다 (작업별 실패 격리 유지).
    { name: "auditOrphanReferences", run: runAuditOrphanReferences },
];

export const weeklyMaintenance = onSchedule(
    {
        // Cloud Scheduler 는 cron 을 timeZone(KST) 기준으로 해석한다 — UTC 로 변환해 적지 말 것.
        schedule: "0 3 * * 0", // 매주 일요일 03:00 KST
        timeZone: "Asia/Seoul",
        retryCount: 1,
        // 백업 대기 480초(BACKUP_WAIT_BUDGET_MS) + 뒤 두 작업 240초. 스케줄 함수 상한은 1800초.
        timeoutSeconds: 720,
        memory: "512MiB",
    },
    async () => {
        await runMaintenanceTasks("weeklyMaintenance", WEEKLY_TASKS);
    },
);
