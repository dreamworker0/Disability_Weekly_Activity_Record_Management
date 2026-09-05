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
