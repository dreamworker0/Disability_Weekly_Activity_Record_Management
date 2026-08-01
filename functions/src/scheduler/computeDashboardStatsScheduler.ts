/**
 * computeDashboardStats — 대시보드 통계 배치 계산 스케줄러
 * 실제 로직은 caching/computeDashboardStats.ts의 computeAllDashboardStats()에 위임.
 *
 * 주기 주의: 매 실행이 organizations/users/beneficiaries/activityRecords 를 **전체 기간**
 * 풀스캔한다 — 실행당 read 수가 활동기록 총량에 비례해 늘어난다(전체 기간 활동시간·기관
 * 랭킹을 정확히 내기 위해 30일 창을 걷어낸 결과. 활동시간은 startTime/endTime 문자열에서
 * 계산하므로 sum() 집계로 대체할 수 없다).
 * 활동기록이 1.2만 건을 넘으면 이 스케줄러만으로 Firestore 무료 읽기 한도(5만/일)에
 * 닿으므로 6시간 주기를 더 짧게 만들지 말 것. 총량이 커지면 전체 기간 집계를 하루 1회로
 * 분리하거나 durationMinutes 비정규화 + 카운터로 옮겨야 한다.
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
