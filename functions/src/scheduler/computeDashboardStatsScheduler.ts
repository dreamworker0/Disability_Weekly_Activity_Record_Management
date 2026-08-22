/**
 * computeDashboardStats — 대시보드 통계 배치 계산 스케줄러
 * 실제 로직은 caching/computeDashboardStats.ts의 computeAllDashboardStats()에 위임.
 *
 * 주기 주의: 활동기록 풀스캔은 **하루 1회만** 돈다(ADR-0007 안 A). 나머지 실행은
 * system/dashboardAllTime 캐시(20시간 유효)를 재사용하고 활동기록은 최근 90일 창만 읽는다.
 * 따라서 주기를 6시간보다 짧게 만들면 풀스캔이 늘지는 않지만 창 조회가 늘고, 무엇보다
 * 2026-06 에 read 폭증을 일으킨 설정으로 되돌아간다 — 짧게 만들지 말 것(R8).
 * 반대로 주기를 20시간보다 길게 늘리면 매 실행이 풀스캔이 되어 절감이 사라진다.
 * 남은 부채는 안 B(durationMinutes 비정규화 + sum() 집계)다 — 활동시간을
 * startTime/endTime 문자열에서 계산하는 한 그 1회의 풀스캔은 없어지지 않는다.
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
