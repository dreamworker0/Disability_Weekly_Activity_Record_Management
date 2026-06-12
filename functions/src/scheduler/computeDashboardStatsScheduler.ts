/**
 * computeDashboardStats — 매시간 대시보드 통계 배치 계산 스케줄러
 * 실제 로직은 caching/computeDashboardStats.ts의 computeAllDashboardStats()에 위임.
 */
import { onSchedule } from "firebase-functions/v2/scheduler";
import { computeAllDashboardStats } from "../caching/computeDashboardStats";

export const computeDashboardStats = onSchedule(
    {
        schedule: "every 1 hours",
        timeZone: "Asia/Seoul",
        retryCount: 1,
        memory: "512MiB",
        timeoutSeconds: 300,
    },
    async function () {
        await computeAllDashboardStats();
    }
);
