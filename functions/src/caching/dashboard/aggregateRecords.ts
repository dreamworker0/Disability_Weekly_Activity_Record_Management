/**
 * 활동기록 순회 — 이 파일이 대시보드에서 가장 비싼 곳이다(전기간 풀스캔, ADR-0007).
 *
 * `buildDashboardStats` 의 기록 패스를 그대로 옮긴 것이다(동작 변경 없음).
 * 부수효과가 있다: `approvedOrgMap` 의 기관별 누산기를 **제자리에서** 갱신한다.
 * 그래서 `aggregateOrgs` 다음에 돌아야 한다.
 *
 * ⚠️ 전기간 캐시(`parsed.allTimeCache`)가 있으면 전기간 합계는 **순회하지 않고** 캐시에서
 * 가져온다. 30일·시간대 시계열은 캐시와 무관하게 매번 순회한다 — 캐시가 담지 않는
 * 창(window) 단위 값이기 때문이다. 이 분기를 놓치면 합계만 조용히 틀려진다.
 */
import { computeDuration, toDate } from "./utils";
import { type ParsedData, type OrgStats, monthKey, toLocalDateKey } from "./types";
import type { DateWindow } from "./dateWindow";

export interface RecordAggregate {
    totalActivityMinutes: number;
    totalRecords: number;
    monthRecords: number;
    monthActivityMinutes: number;
    monthActiveUsers: Set<string>;
    prevRecords: number;
    prevActivityMinutes: number;
    prevMonthActiveUsers: Set<string>;
    weeklyActiveUsers: Set<string>;
    /** 기관 id → 기록을 남긴 달('YYYY-MM') 집합. 코호트 리텐션의 분자. */
    orgActiveMonths: Map<string, Set<string>>;
    dailyRecordMap: Record<string, number>;
    dailyActiveUserMap: Record<string, Set<string>>;
    dailyDurationMap: Record<string, number[]>;
    hourMap: Record<string, number>;
    hourDurationMap: Record<string, number[]>;
    /** [요일][시] 격자. 히트맵의 원천. */
    heatGrid: number[][];
}

export function aggregateRecords(
    parsed: ParsedData,
    orgFilterId: string | null,
    approvedOrgMap: Record<string, OrgStats>,
    win: DateWindow,
): RecordAggregate {
    const { year, month, prevYear, prevMonth, thirtyDaysAgo, sevenDaysAgo } = win;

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

    // 빈 날/빈 시간대도 0 으로 자리를 잡아 둔다 — 그래야 그래프에 구멍이 생기지 않는다.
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

    const cachedRecordCount = useCache
        ? (scopedAgg ? scopedAgg.records : cache?.totalRecords)
        : undefined;
    const totalRecords = cachedRecordCount
        ?? parsed.totalRecordsCount
        ?? parsed.records.length;

    return {
        totalActivityMinutes,
        totalRecords,
        monthRecords,
        monthActivityMinutes,
        monthActiveUsers,
        prevRecords,
        prevActivityMinutes,
        prevMonthActiveUsers,
        weeklyActiveUsers,
        orgActiveMonths,
        dailyRecordMap,
        dailyActiveUserMap,
        dailyDurationMap,
        hourMap,
        hourDurationMap,
        heatGrid,
    };
}
