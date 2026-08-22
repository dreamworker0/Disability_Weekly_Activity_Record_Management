import { computeDuration, toDate } from "./utils";

export interface DashboardSourceDocument {
    id: string;
    orgId?: string;
    organizationId?: string;
    name?: string;
    address?: string;
    aiVerifyDetail?: { address?: string };
    lat?: number;
    lng?: number;
    status?: string;
    deletedAt?: unknown;
    createdAt?: unknown;
    approvedAt?: unknown;
    timeToFirstEmployeeDays?: number;
    role?: string;
    theme?: string;
    welcomeDismissed?: boolean;
    createdBy?: string;
    date?: string;
    timestamp?: unknown;
    startTime?: unknown;
    endTime?: unknown;
    /** organizations — 자진 탈퇴 사유 카테고리 (탈퇴 사유 분포) */
    withdrawalReason?: unknown;
    /** billingSnapshots — 청구월('YYYY-MM')·재적 인원·청구액 (청구 추세) */
    billingMonth?: unknown;
    beneficiaryCount?: unknown;
    amount?: unknown;
}

/**
 * 전체 기간 집계 — 활동기록 **풀스캔에서만** 나오는 값들 (ADR-0007 안 A).
 *
 * 이 값들은 하루 1회 풀스캔에서 계산해 캐시하고, 나머지 실행은 최근 창(window) 문서만
 * 읽어 창 지표만 다시 계산한다. 캐시가 주어지면 빌더는 기록 순회에서 아래 누적을 **건너뛴다**.
 */
export interface AllTimeAggregate {
    /** 전체 기간 활동시간 합(분) */
    totalActivityMinutes: number;
    /** 전체 활동기록 수 */
    totalRecords: number;
    /** 기관별 전체 기간 누적 — topOrgs·orgAvgDuration·lastRecordDate 의 근거 */
    perOrg: Record<string, {
        records: number;
        activityMinutes: number;
        lastRecordDate: string | null;
        totalDuration: number;
        durationCount: number;
    }>;
    /** 기관별 '기록을 남긴 달'('YYYY-MM') — 코호트 리텐션의 분자 */
    orgActiveMonths: Record<string, string[]>;
}

export interface ParsedData {
    orgs: DashboardSourceDocument[];
    users: DashboardSourceDocument[];
    records: DashboardSourceDocument[];
    beneficiaries: DashboardSourceDocument[];
    /** 청구 추세용. 기관×청구월 1건씩이라 규모가 작다(ADR-0007 의 풀스캔 대상과 다르다). */
    billingSnapshots?: DashboardSourceDocument[];
    pendingAppsCount: number;
    totalRecordsCount?: number;
    /**
     * 있으면 `records` 는 **최근 창 부분집합**으로 간주하고, 전체 기간 값은 이 캐시를 쓴다.
     * 없으면 `records` 를 전체로 보고 종전처럼 전부 계산한다(하루 1회 풀스캔 경로).
     */
    allTimeCache?: AllTimeAggregate;
}

/** 'YYYY-MM' — 코호트·청구월 키. billingSnapshots.billingMonth 와 같은 형식이다. */
function monthKey(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** 연·월을 하나의 정수로 — 월 차이 계산과 '아직 도달하지 않은 달' 판정에 쓴다. */
function monthIndex(date: Date): number {
    return date.getFullYear() * 12 + date.getMonth();
}

/** monthIndex 의 역변환 */
function monthKeyFromIndex(index: number): string {
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

interface OrgInfo {
    id: string;
    name: string;
    address: string;
    lat: number;
    lng: number;
    status: string;
    deletedAt: unknown;
    createdAt: Date | null;
    approvedAt: Date | null;
    timeToFirstEmployeeDays: number | null;
    /** 자진 탈퇴 사유 카테고리 (withdrawOrganization 이 기록). 탈퇴가 아니면 null */
    withdrawalReason: string | null;
}

interface OrgStats {
    id: string;
    name: string;
    address: string;
    lat: number;
    lng: number;
    records: number;
    users: number;
    beneficiaries: number;
    activityMinutes: number;
    lastRecordDate: string | null;
    totalDuration: number;
    durationCount: number;
}

function toLocalDateKey(date: Date): string {
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0"),
    ].join("-");
}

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
    // (별도 조회 없음 — ADR-0007 의 풀스캔을 더 늘리지 않는다).
    const orgActiveMonths = new Map<string, Set<string>>();

    // 전체 기간 캐시가 있으면 누적을 처음부터 그 값으로 채워 두고, 아래 순회에서
    // 전체 기간 갱신을 건너뛴다. `records` 는 최근 창 부분집합이므로 순회로 다시 세면
    // 전체 기간 값이 창 크기만큼으로 쪼그라든다.
    const cache = parsed.allTimeCache;

    // 기관별 호출(orgFilterId)에서 전역 합계를 쓰면 그 기관 대시보드가 **전체 기관의 누적치**를
    // 보여준다(`system/dashboardStats_{orgId}` → superAdmin 기관 필터 화면). 그래서 캐시에서
    // 꺼내 쓸 값을 호출 범위에 맞춰 가른다.
    const scopedAgg = cache && orgFilterId ? cache.perOrg[orgFilterId] : undefined;

    // 기관별 호출은 **그 기관의 캐시 항목이 있을 때만** 캐시를 쓴다. 항목이 없다면 캐시를
    // 만든 뒤에 생긴 기관이고, 그런 기관의 기록은 전부 최근 창 안에 있으므로 순회로 세는 것이
    // 오히려 정확하다(캐시를 믿으면 다음 풀스캔까지 0 으로 보인다).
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
            if (!org) continue; // 캐시 이후 탈퇴·삭제된 기관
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

        // ── 전체 기간 누적 — 캐시를 쓰는 호출이면 이미 채워져 있으므로 건드리지 않는다 ──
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

    let firstEmployeeStats = null;
    let firstEmployeeDist: { label: string; count: number; color: string }[] = [];
    let firstEmployeeTrend: { month: string; avg: number }[] = [];
    if (firstEmpDaysList.length > 0) {
        const dayValues = firstEmpDaysList.map(({ days }) => days)
            .sort((a, b) => a - b);
        const total = dayValues.length;
        const average = Math.round(
            dayValues.reduce((sum, value) => sum + value, 0) / total * 10,
        ) / 10;
        const median = total % 2 === 0
            ? (dayValues[total / 2 - 1] + dayValues[total / 2]) / 2
            : dayValues[Math.floor(total / 2)];
        const sameDayCount = dayValues.filter((days) => days === 0).length;
        firstEmployeeStats = {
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
        firstEmployeeDist = buckets.map((bucket) => ({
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
        firstEmployeeTrend = Object.keys(monthAverageMap).sort().map((key) => ({
            month: key,
            avg: Math.round(
                monthAverageMap[key].reduce((sum, value) => sum + value, 0)
                / monthAverageMap[key].length * 10,
            ) / 10,
        }));
    }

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
    const funnelSteps = totalOrgsCount > 0
        ? [
            { label: "신청 기관", value: totalOrgsCount, icon: "📋", color: "#3b82f6", gradient: "from-blue-500 to-blue-600" },
            { label: "활성 기관 (직원 등록)", value: topOrgs.filter((org) => org.users > 0).length, icon: "👥", color: "#8b5cf6", gradient: "from-violet-500 to-violet-600" },
            { label: "수급자 등록", value: topOrgs.filter((org) => org.beneficiaries > 0).length, icon: "🧑‍🤝‍🧑", color: "#f59e0b", gradient: "from-amber-500 to-amber-600" },
            { label: "활동 기록 작성", value: topOrgs.filter((org) => org.records > 0).length, icon: "📝", color: "#22c55e", gradient: "from-emerald-500 to-emerald-600" },
        ]
        : [];
    const funnelData = funnelSteps.map((step, index) => ({
        ...step,
        rate: Math.round((step.value / totalOrgsCount) * 100),
        dropoff: index > 0 ? funnelSteps[index - 1].value - step.value : 0,
        conversionFromPrev: index > 0 && funnelSteps[index - 1].value > 0
            ? Math.round((step.value / funnelSteps[index - 1].value) * 100)
            : 100,
    }));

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
    // 증분 실행의 `records` 는 최근 창 부분집합이라 length 가 전체 수가 아니다.
    // 캐시(호출 범위에 맞는 값) → 호출부가 넘긴 count → (캐시를 안 쓸 때만) 배열 길이 순.
    // `?? ` 는 null·undefined 에서만 넘어가므로 캐시가 준 0 은 그대로 0 으로 남는다.
    const cachedRecordCount = useCache
        ? (scopedAgg ? scopedAgg.records : cache?.totalRecords)
        : undefined;
    const totalRecords = cachedRecordCount
        ?? parsed.totalRecordsCount
        ?? parsed.records.length;

    // === 기관 코호트 리텐션 ===
    // 승인 월 코호트가 N개월 뒤에도 활동기록을 남기는 비율.
    // 누적 기관 수는 한 번 오르면 내려가지 않아 "가입은 했는데 안 쓴다"를 못 잡는다.
    // 미도달 구간(아직 그 달이 오지 않은 코호트)은 분모에서 제외한다 —
    // 포함하면 최근 코호트가 항상 0% 로 보여 추세를 거꾸로 읽게 된다.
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

    const cohortRetention = {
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

    // === 탈퇴 사유 분포 ===
    // withdrawOrganization 이 카테고리를 저장하는데 지금까지 기관 카드에서 한 건씩만 볼 수 있었다.
    const withdrawalReasonMap: Record<string, number> = {};
    allOrgList
        .filter((org) => org.status === "withdrawn")
        .forEach((org) => {
            const key = org.withdrawalReason || "unknown";
            withdrawalReasonMap[key] = (withdrawalReasonMap[key] || 0) + 1;
        });
    const withdrawalReasons = Object.entries(withdrawalReasonMap)
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count);

    // === 청구 예정 인원·금액 추세 ===
    // 2027-01 유료 전환 전까지는 '만약 과금했다면' 값이다(무료 기간에도 스냅샷은 쌓인다).
    // 전환 시점의 매출·이탈 충격을 미리 보기 위한 지표.
    const billingMonthMap = new Map<string, { orgs: number; beneficiaries: number; amount: number }>();
    (parsed.billingSnapshots ?? []).forEach((data) => {
        const month = typeof data.billingMonth === "string" ? data.billingMonth : null;
        if (!month) return;
        if (orgFilterId && data.orgId !== orgFilterId) return;
        const bucket = billingMonthMap.get(month) ?? { orgs: 0, beneficiaries: 0, amount: 0 };
        bucket.orgs++;
        bucket.beneficiaries += typeof data.beneficiaryCount === "number" ? data.beneficiaryCount : 0;
        bucket.amount += typeof data.amount === "number" ? data.amount : 0;
        billingMonthMap.set(month, bucket);
    });
    const billingTrend = [...billingMonthMap.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(-12)
        .map(([month, bucket]) => ({ month, ...bucket }));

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
        /**
         * 이번 계산의 전체 기간 집계. 풀스캔 실행에서 호출부가 이 값을 캐시에 저장하고,
         * 이후 증분 실행이 `allTimeCache` 로 되돌려 넣는다. 캐시를 받아 계산했다면
         * 받은 값이 그대로 되돌아 나온다(무손실 왕복).
         */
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
