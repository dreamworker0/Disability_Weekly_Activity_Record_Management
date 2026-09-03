import { computeDuration, toDate } from "./utils";
import {
    type DashboardSourceDocument,
    type AllTimeAggregate,
    type ParsedData,
    type OrgInfo,
    type OrgStats,
    monthKey,
    toLocalDateKey,
} from "./types";
import {
    buildOrgDailySeries,
    buildFirstEmployeeMetrics,
    buildFunnelMetrics,
    buildCohortRetention,
    buildWithdrawalReasons,
    buildBillingTrends,
} from "./chartBuilders";

// 기존 타입 export 하위 호환성 유지
export type { DashboardSourceDocument, AllTimeAggregate, ParsedData };

export function buildDashboardStats(
    parsed: ParsedData,
    orgFilterId: string | null,
    startTime: number,
) {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const thirtyDaysAgo = new Date(year, month, now.getDate() - 29);
    const sevenDaysAgo = new Date(year, month, now.getDate() - 6);
    const prevMonth = month === 0 ? 11 : month - 1;
    const prevYear = month === 0 ? year - 1 : year;

    const approvedOrgMap: Record<string, OrgStats> = {};
    const allOrgList: OrgInfo[] = [];
    const approvalList: { approvedAt: Date; name: string }[] = [];
    const firstEmpDaysList: { days: number; approvedAt: Date }[] = [];

    parsed.orgs.forEach((data) => {
        if (orgFilterId && data.id !== orgFilterId) return;
        const createdAt = toDate(data.createdAt);
        const approvedAt = toDate(data.approvedAt);

        allOrgList.push({
            id: data.id,
            name: data.name || "이름 없음",
            address: data.address || data.aiVerifyDetail?.address || "",
            lat: data.lat || 0,
            lng: data.lng || 0,
            status: data.status || "",
            deletedAt: data.deletedAt || null,
            createdAt,
            approvedAt,
            timeToFirstEmployeeDays: data.timeToFirstEmployeeDays ?? null,
            withdrawalReason: typeof data.withdrawalReason === "string"
                ? data.withdrawalReason
                : null,
        });

        if (data.deletedAt || data.status !== "approved") return;

        approvedOrgMap[data.id] = {
            id: data.id,
            name: data.name || "이름 없음",
            address: data.address || data.aiVerifyDetail?.address || "",
            lat: data.lat || 0,
            lng: data.lng || 0,
            records: 0,
            users: 0,
            beneficiaries: 0,
            activityMinutes: 0,
            lastRecordDate: null,
            totalDuration: 0,
            durationCount: 0,
        };

        if (approvedAt) {
            approvalList.push({ approvedAt, name: data.name || "이름 없음" });
            if (data.timeToFirstEmployeeDays != null) {
                firstEmpDaysList.push({
                    days: data.timeToFirstEmployeeDays,
                    approvedAt,
                });
            }
        }
    });

    let totalUsers = 0;
    let adminCount = 0;
    let employeeCount = 0;
    let darkCount = 0;
    let lightCount = 0;
    let noneCount = 0;
    let welcomeDismissedCount = 0;
    let welcomeNotDismissedCount = 0;
    const orgHasEmployee = new Set<string>();

    parsed.users.forEach((data) => {
        if (orgFilterId && data.organizationId !== orgFilterId) return;
        if (data.role === "superAdmin") return;

        totalUsers++;
        if (data.role === "admin") adminCount++;
        else if (data.role === "employee") employeeCount++;

        if (data.theme === "dark") darkCount++;
        else if (data.theme === "light") lightCount++;
        else noneCount++;

        if (data.welcomeDismissed === true) welcomeDismissedCount++;
        else welcomeNotDismissedCount++;

        if (data.organizationId) {
            orgHasEmployee.add(data.organizationId);
            if (approvedOrgMap[data.organizationId]) {
                approvedOrgMap[data.organizationId].users++;
            }
        }
    });

    let totalActivityMinutes = 0;
    let monthRecords = 0;
    let monthActivityMinutes = 0;
    let prevRecords = 0;
    let prevActivityMinutes = 0;
    const monthActiveUsers = new Set<string>();
    const prevMonthActiveUsers = new Set<string>();
    const dailyRecordMap: Record<string, number> = {};
    const dailyActiveUserMap: Record<string, Set<string>> = {};
    const dailyDurationMap: Record<string, number[]> = {};
    const hourMap: Record<string, number> = {};
    const hourDurationMap: Record<string, number[]> = {};
    const heatGrid = Array.from({ length: 7 }, () =>
        Array(24).fill(0) as number[],
    );
    const weeklyActiveUsers = new Set<string>();

    for (let i = 0; i < 30; i++) {
        const date = new Date(thirtyDaysAgo);
        date.setDate(date.getDate() + i);
        const key = toLocalDateKey(date);
        dailyRecordMap[key] = 0;
        dailyActiveUserMap[key] = new Set();
        dailyDurationMap[key] = [];
    }
    for (let hour = 0; hour < 24; hour++) {
        const key = `${hour.toString().padStart(2, "0")}시`;
        hourMap[key] = 0;
        hourDurationMap[key] = [];
    }

    // 기관별 '기록을 남긴 달' 집합 — 코호트 리텐션의 분자. 기록 순회에 얹어 계산한다
    const orgActiveMonths = new Map<string, Set<string>>();

    const cache = parsed.allTimeCache;
    const scopedAgg = cache && orgFilterId ? cache.perOrg[orgFilterId] : undefined;
    const useCache = Boolean(cache) && (!orgFilterId || Boolean(scopedAgg));

    if (cache && useCache) {
        totalActivityMinutes = scopedAgg ? scopedAgg.activityMinutes : cache.totalActivityMinutes;
        for (const [oid, months] of Object.entries(cache.orgActiveMonths)) {
            if (orgFilterId && oid !== orgFilterId) continue;
            orgActiveMonths.set(oid, new Set(months));
        }
        for (const [oid, agg] of Object.entries(cache.perOrg)) {
            if (orgFilterId && oid !== orgFilterId) continue;
            const org = approvedOrgMap[oid];
            if (!org) continue;
            org.records = agg.records;
            org.activityMinutes = agg.activityMinutes;
            org.lastRecordDate = agg.lastRecordDate;
            org.totalDuration = agg.totalDuration;
            org.durationCount = agg.durationCount;
        }
    }

    parsed.records.forEach((data) => {
        const orgId = data.organizationId || data.orgId;
        if (orgFilterId && orgId !== orgFilterId) return;

        const uid = data.createdBy;
        const recordDate = toDate(data.timestamp || data.createdAt || data.date);
        const duration = computeDuration(data.startTime, data.endTime);

        if (!useCache) {
            if (orgId && recordDate) {
                const set = orgActiveMonths.get(orgId);
                const key = monthKey(recordDate);
                if (set) set.add(key); else orgActiveMonths.set(orgId, new Set([key]));
            }

            totalActivityMinutes += duration;

            if (orgId && approvedOrgMap[orgId]) {
                const org = approvedOrgMap[orgId];
                org.records++;
                org.activityMinutes += duration;
                if (recordDate) {
                    const isoDate = recordDate.toISOString();
                    if (!org.lastRecordDate || isoDate > org.lastRecordDate) {
                        org.lastRecordDate = isoDate;
                    }
                }
                if (duration > 0) {
                    org.totalDuration += duration;
                    org.durationCount++;
                }
            }
        }

        if (!recordDate) return;
        if (recordDate.getFullYear() === year && recordDate.getMonth() === month) {
            monthRecords++;
            monthActivityMinutes += duration;
            if (uid) monthActiveUsers.add(uid);
        } else if (
            recordDate.getFullYear() === prevYear
            && recordDate.getMonth() === prevMonth
        ) {
            prevRecords++;
            prevActivityMinutes += duration;
            if (uid) prevMonthActiveUsers.add(uid);
        }

        if (recordDate < thirtyDaysAgo) return;
        const dateKey = typeof data.date === "string"
            && /^\d{4}-\d{2}-\d{2}$/.test(data.date)
            ? data.date
            : toLocalDateKey(recordDate);
        if (dailyRecordMap[dateKey] !== undefined) dailyRecordMap[dateKey]++;
        if (dailyActiveUserMap[dateKey] && uid) {
            dailyActiveUserMap[dateKey].add(uid);
        }
        if (duration > 0 && dailyDurationMap[dateKey]) {
            dailyDurationMap[dateKey].push(duration);
        }

        if (typeof data.startTime === "string") {
            const hour = Number.parseInt(data.startTime.split(":")[0], 10);
            if (!Number.isNaN(hour) && hour >= 0 && hour < 24) {
                const hourKey = `${hour.toString().padStart(2, "0")}시`;
                hourMap[hourKey]++;
                if (duration > 0) hourDurationMap[hourKey].push(duration);
                heatGrid[recordDate.getDay()][hour]++;
            }
        }

        if (recordDate >= sevenDaysAgo && uid) weeklyActiveUsers.add(uid);
    });

    parsed.beneficiaries.forEach((data) => {
        const orgId = data.organizationId || data.orgId;
        if (orgFilterId && orgId !== orgFilterId) return;
        if (orgId && approvedOrgMap[orgId]) {
            approvedOrgMap[orgId].beneficiaries++;
        }
    });

    // 1. 일별 기관 추세 산출
    const dailyOrgData = buildOrgDailySeries(allOrgList, orgHasEmployee, thirtyDaysAgo);

    // 2. 월별 성장률 산출
    const monthGrowthMap: Record<string, number> = {};
    approvalList
        .sort((a, b) => a.approvedAt.getTime() - b.approvedAt.getTime())
        .forEach(({ approvedAt }) => {
            const key = `${approvedAt.getFullYear()}.${String(
                approvedAt.getMonth() + 1,
            ).padStart(2, "0")}`;
            monthGrowthMap[key] = (monthGrowthMap[key] || 0) + 1;
        });
    let cumulativeGrowth = 0;
    const monthlyGrowth = Object.keys(monthGrowthMap).sort().map((key) => {
        cumulativeGrowth += monthGrowthMap[key];
        return { month: key, cumulative: cumulativeGrowth };
    });

    // 3. 최초 직원 등록 기간 산출
    const { firstEmployeeStats, firstEmployeeDist, firstEmployeeTrend } =
        buildFirstEmployeeMetrics(firstEmpDaysList);

    // 4. 기관 랭킹 및 퍼널 산출
    const topOrgs = Object.values(approvedOrgMap);
    const orgAvgDuration = topOrgs
        .filter((org) => org.durationCount >= 10)
        .map((org) => ({
            name: org.name,
            avg: Math.round(org.totalDuration / org.durationCount),
        }))
        .sort((a, b) => b.avg - a.avg)
        .slice(0, 15);
    const totalOrgsCount = topOrgs.length;
    const funnelData = buildFunnelMetrics(topOrgs, totalOrgsCount);

    // 5. 기관 규모 분포 및 온보딩 완료
    let small = 0;
    let medium = 0;
    let large = 0;
    topOrgs.forEach((org) => {
        if (org.users <= 2) small++;
        else if (org.users <= 10) medium++;
        else large++;
    });
    const orgSizeDistribution = [
        { label: "소규모 (1~2명)", count: small, color: "#60a5fa" },
        { label: "중규모 (3~10명)", count: medium, color: "#34d399" },
        { label: "대규모 (11명 이상)", count: large, color: "#f59e0b" },
    ];
    const onboardingCompleted = topOrgs.filter(
        (org) => org.users > 0 && org.beneficiaries > 0 && org.records > 0,
    ).length;

    // 6. 일별 / 시간대별 시계열 집계
    const dailyRecordStats = Object.entries(dailyRecordMap)
        .map(([date, count]) => ({ date, count }))
        .sort((a, b) => a.date.localeCompare(b.date));
    const dailyActiveUserStats = Object.entries(dailyActiveUserMap)
        .map(([date, users]) => ({ date, users: users.size }))
        .sort((a, b) => a.date.localeCompare(b.date));
    const dailyAvgDuration = Object.entries(dailyDurationMap)
        .map(([date, durations]) => ({
            date,
            avg: durations.length > 0
                ? Math.round(
                    durations.reduce((sum, value) => sum + value, 0)
                    / durations.length,
                )
                : 0,
        }))
        .sort((a, b) => a.date.localeCompare(b.date));
    const hourlyStats = Object.entries(hourMap)
        .map(([hour, count]) => ({ hour, count }));
    const hourlyAvgDuration = Object.entries(hourDurationMap)
        .map(([hour, durations]) => ({
            hour,
            avg: durations.length > 0
                ? Math.round(
                    durations.reduce((sum, value) => sum + value, 0)
                    / durations.length,
                )
                : 0,
        }));
    const heatItems = heatGrid.flatMap((row, dayIdx) =>
        row.map((count, hour) => ({ dayIdx, hour, count }))
            .filter(({ count }) => count > 0),
    );
    const approvedOrgs = allOrgList.filter(
        (org) => org.status === "approved",
    ).length;
    const withdrawnOrgs = allOrgList.filter(
        (org) => org.status === "withdrawn",
    ).length;

    const cachedRecordCount = useCache
        ? (scopedAgg ? scopedAgg.records : cache?.totalRecords)
        : undefined;
    const totalRecords = cachedRecordCount
        ?? parsed.totalRecordsCount
        ?? parsed.records.length;

    // 7. 코호트 리텐션 산출
    const cohortRetention = buildCohortRetention(allOrgList, orgActiveMonths, now);

    // 8. 탈퇴 사유 분포 산출
    const withdrawalReasons = buildWithdrawalReasons(allOrgList);

    // 9. 청구 예정 인원·금액 추세 산출
    const billingTrend = buildBillingTrends(parsed.billingSnapshots, orgFilterId);

    return {
        dashboardStats: {
            schemaVersion: 2,
            approvedOrgs,
            withdrawnOrgs,
            totalUsers,
            adminCount,
            employeeCount,
            totalRecords,
            totalActivityMinutes,
            pendingApps: orgFilterId ? 0 : parsed.pendingAppsCount,
            weeklyActiveRate: {
                active: weeklyActiveUsers.size,
                total: totalUsers,
            },
            monthlyGrowth,
            themeStats: {
                dark: darkCount,
                light: lightCount,
                none: noneCount,
            },
            welcomeStats: {
                dismissed: welcomeDismissedCount,
                notDismissed: welcomeNotDismissedCount,
                rate: totalUsers > 0
                    ? Math.round((welcomeDismissedCount / totalUsers) * 100)
                    : 0,
            },
            monthlyStats: {
                monthLabel: `${year}년 ${month + 1}월`,
                records: monthRecords,
                activityMinutes: monthActivityMinutes,
                activeUsers: monthActiveUsers.size,
                prevRecords,
                prevActivityMinutes,
                prevActiveUsers: prevMonthActiveUsers.size,
            },
            firstEmployeeStats,
            firstEmployeeDist,
            firstEmployeeTrend,
            onboardingStats: {
                total: totalOrgsCount,
                completed: onboardingCompleted,
                rate: totalOrgsCount > 0
                    ? Math.round((onboardingCompleted / totalOrgsCount) * 100)
                    : 0,
            },
            orgSizeDistribution,
            withdrawalReasons,
            lastUpdatedAt: new Date().toISOString(),
            computeDurationMs: Date.now() - startTime,
        },
        dashboardTimeSeries: {
            schemaVersion: 2,
            dailyRecordStats,
            dailyActiveUserStats,
            dailyActiveOrgStats: dailyOrgData,
            cohortRetention,
            billingTrend,
            dailyAvgDuration,
            hourlyStats,
            hourlyAvgDuration,
            heatmapData: {
                items: heatItems,
                maxCount: Math.max(1, ...heatItems.map(({ count }) => count)),
            },
            lastUpdatedAt: new Date().toISOString(),
        },
        dashboardOrgRankings: {
            schemaVersion: 2,
            topOrgs,
            orgAvgDuration,
            funnelData,
            lastUpdatedAt: new Date().toISOString(),
        },
        allTimeAggregate: {
            totalActivityMinutes,
            totalRecords,
            perOrg: Object.fromEntries(
                topOrgs.map((org) => [org.id, {
                    records: org.records,
                    activityMinutes: org.activityMinutes,
                    lastRecordDate: org.lastRecordDate,
                    totalDuration: org.totalDuration,
                    durationCount: org.durationCount,
                }]),
            ),
            orgActiveMonths: Object.fromEntries(
                [...orgActiveMonths].map(([oid, months]) => [oid, [...months]]),
            ),
        } satisfies AllTimeAggregate,
    };
}
