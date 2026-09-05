/**
 * `dashboardStats` 문서 조립 — 대시보드 첫 화면이 읽는 요약 숫자들.
 *
 * 시계열·랭킹과 달리 이 문서는 작고 자주 읽히므로 따로 저장한다.
 */
import { buildFirstEmployeeMetrics, buildWithdrawalReasons } from "./chartBuilders";
import type { ParsedData, OrgInfo } from "./types";
import type { OrgAggregate } from "./aggregateOrgs";
import type { RecordAggregate } from "./aggregateRecords";
import type { OrgRankingsResult } from "./buildOrgRankings";
import type { DateWindow } from "./dateWindow";

/** 승인 시각 목록 → 월별 누적 기관 수. 성장 곡선의 원천. */
function monthlyGrowthFrom(approvalList: { approvedAt: Date }[]) {
    const monthGrowthMap: Record<string, number> = {};
    approvalList
        .sort((a, b) => a.approvedAt.getTime() - b.approvedAt.getTime())
        .forEach(({ approvedAt }) => {
            const key = `${approvedAt.getFullYear()}.${String(
                approvedAt.getMonth() + 1,
            ).padStart(2, "0")}`;
            monthGrowthMap[key] = (monthGrowthMap[key] || 0) + 1;
        });
    let cumulative = 0;
    return Object.keys(monthGrowthMap).sort().map((key) => {
        cumulative += monthGrowthMap[key];
        return { month: key, cumulative };
    });
}

/** 0으로 나누기를 피한 백분율(정수). */
function percent(part: number, whole: number): number {
    return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

export function buildTotals(
    parsed: ParsedData,
    orgFilterId: string | null,
    orgs: OrgAggregate,
    records: RecordAggregate,
    rankings: OrgRankingsResult,
    win: DateWindow,
    startTime: number,
) {
    const { allOrgList } = orgs;
    const countStatus = (status: string) =>
        allOrgList.filter((org: OrgInfo) => org.status === status).length;

    const { firstEmployeeStats, firstEmployeeDist, firstEmployeeTrend } =
        buildFirstEmployeeMetrics(orgs.firstEmpDaysList);

    return {
        schemaVersion: 2,
        approvedOrgs: countStatus("approved"),
        withdrawnOrgs: countStatus("withdrawn"),
        totalUsers: orgs.totalUsers,
        adminCount: orgs.adminCount,
        employeeCount: orgs.employeeCount,
        totalRecords: records.totalRecords,
        totalActivityMinutes: records.totalActivityMinutes,
        // 기관 하나로 필터한 화면에서 전체 대기 신청 수를 보여 주면 오해를 부른다.
        pendingApps: orgFilterId ? 0 : parsed.pendingAppsCount,
        weeklyActiveRate: {
            active: records.weeklyActiveUsers.size,
            total: orgs.totalUsers,
        },
        monthlyGrowth: monthlyGrowthFrom(orgs.approvalList),
        themeStats: {
            dark: orgs.darkCount,
            light: orgs.lightCount,
            none: orgs.noneCount,
        },
        welcomeStats: {
            dismissed: orgs.welcomeDismissedCount,
            notDismissed: orgs.welcomeNotDismissedCount,
            rate: percent(orgs.welcomeDismissedCount, orgs.totalUsers),
        },
        monthlyStats: {
            monthLabel: `${win.year}년 ${win.month + 1}월`,
            records: records.monthRecords,
            activityMinutes: records.monthActivityMinutes,
            activeUsers: records.monthActiveUsers.size,
            prevRecords: records.prevRecords,
            prevActivityMinutes: records.prevActivityMinutes,
            prevActiveUsers: records.prevMonthActiveUsers.size,
        },
        firstEmployeeStats,
        firstEmployeeDist,
        firstEmployeeTrend,
        onboardingStats: {
            total: rankings.totalOrgsCount,
            completed: rankings.onboardingCompleted,
            rate: percent(rankings.onboardingCompleted, rankings.totalOrgsCount),
        },
        orgSizeDistribution: rankings.orgSizeDistribution,
        withdrawalReasons: buildWithdrawalReasons(allOrgList),
        lastUpdatedAt: new Date().toISOString(),
        computeDurationMs: Date.now() - startTime,
    };
}
