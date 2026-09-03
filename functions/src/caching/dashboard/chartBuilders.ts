import {
    type OrgInfo,
    type OrgStats,
    type DashboardSourceDocument,
    monthKey,
    monthIndex,
    monthKeyFromIndex,
    toLocalDateKey,
} from "./types";

/** 최근 30일간 일별 기관 수 추세 산출 */
export function buildOrgDailySeries(
    allOrgList: OrgInfo[],
    orgHasEmployee: Set<string>,
    thirtyDaysAgo: Date,
) {
    const orgListFiltered = allOrgList.filter((org) => org.createdAt);
    let cumulativeActive = 0;
    let cumulativeInactive = 0;
    let cumulativeRejected = 0;
    let cumulativeDeleted = 0;

    orgListFiltered.forEach((org) => {
        if (!org.createdAt || org.createdAt >= thirtyDaysAgo) return;
        if (org.status === "rejected") cumulativeRejected++;
        else if (org.deletedAt) cumulativeDeleted++;
        else if (org.status === "approved" && orgHasEmployee.has(org.id)) {
            cumulativeActive++;
        } else if (org.status === "approved") cumulativeInactive++;
    });

    const dailyOrgData = [];
    for (let i = 0; i < 30; i++) {
        const date = new Date(thirtyDaysAgo);
        date.setDate(date.getDate() + i);
        const dayStart = new Date(
            date.getFullYear(),
            date.getMonth(),
            date.getDate(),
        );
        const dayEnd = new Date(
            date.getFullYear(),
            date.getMonth(),
            date.getDate(),
            23,
            59,
            59,
            999,
        );
        let dayActive = 0;
        let dayInactive = 0;
        let dayRejected = 0;
        let dayDeleted = 0;

        orgListFiltered
            .filter((org) =>
                org.createdAt
                && org.createdAt >= dayStart
                && org.createdAt <= dayEnd,
            )
            .forEach((org) => {
                if (org.status === "rejected") {
                    cumulativeRejected++;
                    dayRejected++;
                } else if (org.deletedAt) {
                    cumulativeDeleted++;
                    dayDeleted++;
                } else if (
                    org.status === "approved"
                    && orgHasEmployee.has(org.id)
                ) {
                    cumulativeActive++;
                    dayActive++;
                } else if (org.status === "approved") {
                    cumulativeInactive++;
                    dayInactive++;
                }
            });

        dailyOrgData.push({
            date: toLocalDateKey(date),
            active: cumulativeActive,
            inactive: cumulativeInactive,
            rejected: cumulativeRejected,
            deleted: cumulativeDeleted,
            dayActive,
            dayInactive,
            dayRejected,
            dayDeleted,
        });
    }

    return dailyOrgData;
}

/** 승인 후 최초 직원 등록까지 걸린 기간 관련 지표 산출 */
export function buildFirstEmployeeMetrics(
    firstEmpDaysList: { days: number; approvedAt: Date }[],
) {
    if (firstEmpDaysList.length === 0) {
        return {
            firstEmployeeStats: null,
            firstEmployeeDist: [] as { label: string; count: number; color: string }[],
            firstEmployeeTrend: [] as { month: string; avg: number }[],
        };
    }

    const dayValues = firstEmpDaysList.map(({ days }) => days).sort((a, b) => a - b);
    const total = dayValues.length;
    const average = Math.round(
        dayValues.reduce((sum, value) => sum + value, 0) / total * 10,
    ) / 10;
    const median = total % 2 === 0
        ? (dayValues[total / 2 - 1] + dayValues[total / 2]) / 2
        : dayValues[Math.floor(total / 2)];
    const sameDayCount = dayValues.filter((days) => days === 0).length;
    const firstEmployeeStats = {
        avg: average,
        median,
        sameDayRate: Math.round((sameDayCount / total) * 100),
        total,
    };

    const buckets = [
        { label: "당일", min: 0, max: 0, color: "#22c55e" },
        { label: "1일", min: 1, max: 1, color: "#3b82f6" },
        { label: "2~3일", min: 2, max: 3, color: "#6366f1" },
        { label: "4~7일", min: 4, max: 7, color: "#8b5cf6" },
        { label: "8~14일", min: 8, max: 14, color: "#f59e0b" },
        { label: "15~30일", min: 15, max: 30, color: "#f97316" },
        { label: "30일+", min: 31, max: Infinity, color: "#ef4444" },
    ];
    const firstEmployeeDist = buckets.map((bucket) => ({
        label: bucket.label,
        count: dayValues.filter(
            (days) => days >= bucket.min && days <= bucket.max,
        ).length,
        color: bucket.color,
    }));

    const monthAverageMap: Record<string, number[]> = {};
    firstEmpDaysList.forEach(({ days, approvedAt }) => {
        const key = `${approvedAt.getFullYear()}.${String(
            approvedAt.getMonth() + 1,
        ).padStart(2, "0")}`;
        monthAverageMap[key] ||= [];
        monthAverageMap[key].push(days);
    });
    const firstEmployeeTrend = Object.keys(monthAverageMap).sort().map((key) => ({
        month: key,
        avg: Math.round(
            monthAverageMap[key].reduce((sum, value) => sum + value, 0)
            / monthAverageMap[key].length * 10,
        ) / 10,
    }));

    return { firstEmployeeStats, firstEmployeeDist, firstEmployeeTrend };
}

/** 온보딩 4단계 퍼널 분석 데이터 산출 */
export function buildFunnelMetrics(topOrgs: OrgStats[], totalOrgsCount: number) {
    const funnelSteps = totalOrgsCount > 0
        ? [
            { label: "신청 기관", value: totalOrgsCount, icon: "📋", color: "#3b82f6", gradient: "from-blue-500 to-blue-600" },
            { label: "활성 기관 (직원 등록)", value: topOrgs.filter((org) => org.users > 0).length, icon: "👥", color: "#8b5cf6", gradient: "from-violet-500 to-violet-600" },
            { label: "수급자 등록", value: topOrgs.filter((org) => org.beneficiaries > 0).length, icon: "🧑‍🤝‍🧑", color: "#f59e0b", gradient: "from-amber-500 to-amber-600" },
            { label: "활동 기록 작성", value: topOrgs.filter((org) => org.records > 0).length, icon: "📝", color: "#22c55e", gradient: "from-emerald-500 to-emerald-600" },
        ]
        : [];

    return funnelSteps.map((step, index) => ({
        ...step,
        rate: Math.round((step.value / totalOrgsCount) * 100),
        dropoff: index > 0 ? funnelSteps[index - 1].value - step.value : 0,
        conversionFromPrev: index > 0 && funnelSteps[index - 1].value > 0
            ? Math.round((step.value / funnelSteps[index - 1].value) * 100)
            : 100,
    }));
}

/**
 * 승인 월 코호트 리텐션 산출 (최근 12개 코호트 × 6개월 유지율)
 * 미도달 구간(아직 그 달이 오지 않은 코호트)은 null 로 처리
 */
export function buildCohortRetention(
    allOrgList: OrgInfo[],
    orgActiveMonths: Map<string, Set<string>>,
    now: Date,
) {
    const RETENTION_MONTHS = 6;
    const RETENTION_COHORT_LIMIT = 12; // 페이로드 상한 (최근 12개 승인월)
    const currentMonthIndex = monthIndex(now);
    const cohortMap = new Map<string, { size: number; active: number[]; reached: number[] }>();

    allOrgList.forEach((org) => {
        if (!org.approvedAt || org.status !== "approved") return;
        const key = monthKey(org.approvedAt);
        let bucket = cohortMap.get(key);
        if (!bucket) {
            bucket = {
                size: 0,
                active: new Array(RETENTION_MONTHS).fill(0),
                reached: new Array(RETENTION_MONTHS).fill(0),
            };
            cohortMap.set(key, bucket);
        }
        bucket.size++;

        const base = monthIndex(org.approvedAt);
        const months = orgActiveMonths.get(org.id);
        for (let offset = 0; offset < RETENTION_MONTHS; offset++) {
            const target = base + offset;
            if (target > currentMonthIndex) break; // 아직 오지 않은 달
            bucket.reached[offset]++;
            if (months?.has(monthKeyFromIndex(target))) bucket.active[offset]++;
        }
    });

    return {
        months: RETENTION_MONTHS,
        cohorts: [...cohortMap.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .slice(-RETENTION_COHORT_LIMIT)
            .map(([cohort, bucket]) => ({
                cohort,
                size: bucket.size,
                // null = 아직 도달하지 않은 구간 (0% 와 구분해야 한다)
                rates: bucket.reached.map((reached, i) => (
                    reached > 0 ? Math.round((bucket.active[i] / reached) * 100) : null
                )),
            })),
    };
}

/** 자진 탈퇴 기관 사유 카테고리별 집계 */
export function buildWithdrawalReasons(allOrgList: OrgInfo[]) {
    const withdrawalReasonMap: Record<string, number> = {};
    allOrgList
        .filter((org) => org.status === "withdrawn")
        .forEach((org) => {
            const key = org.withdrawalReason || "unknown";
            withdrawalReasonMap[key] = (withdrawalReasonMap[key] || 0) + 1;
        });

    return Object.entries(withdrawalReasonMap)
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count);
}

/** 청구 예정 인원·금액 추세 집계 (최근 12개월) */
export function buildBillingTrends(
    billingSnapshots: DashboardSourceDocument[] | undefined,
    orgFilterId: string | null,
) {
    const billingMonthMap = new Map<string, { orgs: number; beneficiaries: number; amount: number }>();
    (billingSnapshots ?? []).forEach((data) => {
        const month = typeof data.billingMonth === "string" ? data.billingMonth : null;
        if (!month) return;
        if (orgFilterId && data.orgId !== orgFilterId) return;
        const bucket = billingMonthMap.get(month) ?? { orgs: 0, beneficiaries: 0, amount: 0 };
        bucket.orgs++;
        bucket.beneficiaries += typeof data.beneficiaryCount === "number" ? data.beneficiaryCount : 0;
        bucket.amount += typeof data.amount === "number" ? data.amount : 0;
        billingMonthMap.set(month, bucket);
    });

    return [...billingMonthMap.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(-12)
        .map(([month, bucket]) => ({ month, ...bucket }));
}
