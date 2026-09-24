/**
 * `dashboardTimeSeries` 문서 조립 — 일별/시간대별 시계열, 히트맵, 코호트, 청구 추세.
 *
 * 통계 문서와 따로 저장하는 이유는 크기다. 시계열은 30일 × 여러 계열이라 통계 문서보다
 * 훨씬 크고, 대시보드 첫 화면이 필요로 하는 것은 통계 쪽뿐이다.
 */
import {
    buildOrgDailySeries,
    buildCohortRetention,
    buildBillingTrends,
} from "./chartBuilders";
import type { ParsedData, OrgInfo } from "./types";
import type { RecordAggregate } from "./aggregateRecords";
import type { DateWindow } from "./dateWindow";

/** 날짜별 값 맵을 날짜 오름차순 배열로. 그래프 x축이 정렬을 전제한다. */
function byDate<T, R>(
    map: Record<string, T>,
    project: (date: string, value: T) => R & { date: string },
): R[] {
    return Object.entries(map)
        .map(([date, value]) => project(date, value))
        .sort((a, b) => a.date.localeCompare(b.date));
}

/** 표본이 없으면 0. 있으면 반올림한 평균. */
function avg(durations: number[]): number {
    if (durations.length === 0) return 0;
    return Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length);
}

export function buildTimeSeries(
    parsed: ParsedData,
    orgFilterId: string | null,
    agg: RecordAggregate,
    allOrgList: OrgInfo[],
    orgHasEmployee: Set<string>,
    win: DateWindow,
) {
    const dailyOrgData = buildOrgDailySeries(allOrgList, orgHasEmployee, win.thirtyDaysAgo);

    // ⚠️ dailyRecordStats 는 **현재 그리는 화면이 없다**(2026-09-17 확인).
    // 캐시 문서와 `useDashboardCacheState` 의 state 까지는 오지만 `useServiceDashboard` 가
    // 재수출하지 않아 컴포넌트에서 접근할 방법 자체가 없다. 죽은 계산처럼 보이지만 **비용이
    // 거의 없어서 남겨 둔다** — 값은 이미 다른 통계 때문에 도는 기록 순회 안에서 카운터만
    // 하나 올리는 것이고(aggregateRecords.ts), 문서에 더해지는 크기도 30일치 1KB 안쪽이다.
    // 즉 빼도 Firestore 읽기는 한 건도 줄지 않는다.
    //
    // 기관 수가 수십 곳이 되면 "일별 기록 추이" 차트로 바로 쓸 수 있다. 다만 지금처럼 한
    // 기관이 전체의 90% 를 차지하는 동안에는 그 기관의 업무 리듬만 보이는 선이라 값이 없다.
    // 조용해진 기관을 찾는 용도라면 활성도 표의 '최근 기록' 열이 이미 더 실행 가능하다.
    const dailyRecordStats = byDate(agg.dailyRecordMap, (date, count) => ({ date, count }));
    const dailyActiveUserStats = byDate(agg.dailyActiveUserMap, (date, users) => ({ date, users: users.size }));
    const dailyAvgDuration = byDate(agg.dailyDurationMap, (date, durations) => ({ date, avg: avg(durations) }));

    const hourlyStats = Object.entries(agg.hourMap)
        .map(([hour, count]) => ({ hour, count }));
    const hourlyAvgDuration = Object.entries(agg.hourDurationMap)
        .map(([hour, durations]) => ({ hour, avg: avg(durations) }));

    // 0 인 칸은 빼서 문서 크기를 줄인다 — 히트맵은 값이 있는 칸만 칠하면 된다.
    const heatItems = agg.heatGrid.flatMap((row, dayIdx) =>
        row.map((count, hour) => ({ dayIdx, hour, count }))
            .filter(({ count }) => count > 0),
    );

    return {
        schemaVersion: 2,
        dailyRecordStats,
        dailyActiveUserStats,
        dailyActiveOrgStats: dailyOrgData,
        cohortRetention: buildCohortRetention(allOrgList, agg.orgActiveMonths, win.now),
        billingTrend: buildBillingTrends(parsed.billingSnapshots, orgFilterId),
        dailyAvgDuration,
        hourlyStats,
        hourlyAvgDuration,
        heatmapData: {
            items: heatItems,
            // 최소 1 — 0 으로 나누는 색상 스케일을 막는다.
            maxCount: Math.max(1, ...heatItems.map(({ count }) => count)),
        },
        lastUpdatedAt: new Date().toISOString(),
    };
}
