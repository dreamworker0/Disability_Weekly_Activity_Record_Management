/**
 * computeDashboardStats — 대시보드 통계 배치 계산 스케줄러
 * 실제 로직은 caching/computeDashboardStats.ts의 computeAllDashboardStats()에 위임.
 *
 * 주기 주의: 매 실행이 organizations/users/beneficiaries 전체 + 최근 30일
 * activityRecords/reservations 를 풀스캔한다(실행당 수만 read). 매시간 돌리면
 * 이 스케줄러만으로 Firestore 무료 읽기 한도(5만/일)를 초과하므로 6시간 주기로 유지한다.
 * 즉시 반영이 필요하면 superAdmin 이 refreshDashboardStats onCall 로 수동 갱신한다.
 */
import { onSchedule } from "firebase-functions/v2/scheduler";
import { computeAllDashboardStats } from "../caching/computeDashboardStats";

export const computeDashboardStats = onSchedule(
    {
        schedule: "every 6 hours",
        timeZone: "Asia/Seoul",
        retryCount: 1,
        memory: "512MiB",
        timeoutSeconds: 300,
    },
    async function () {
        await computeAllDashboardStats();
    }
);
