/**
 * dashboardCache — superAdmin 서비스 대시보드 캐시 문서 Zod 스키마
 *
 * Cloud Functions(caching/dashboard)가 생성한 system/dashboard* 문서를
 * 클라이언트에서 안전하게 파싱하기 위한 스키마. 모든 필드에 .catch() 폴백을
 * 부여해, 캐시 문서가 일부 손상돼도 렌더가 깨지지 않도록 한다. (AI_RULES.md)
 */
import { z } from 'zod';

// ── 공통 서브 스키마 ──
const num = z.number().catch(0);
const str = z.string().catch('');

const RatioPair = z.object({ withHipass: num, withoutHipass: num }).catch({ withHipass: 0, withoutHipass: 0 });

// ── system/dashboardStats ──
export const CachedDashboardStatsSchema = z.object({
    approvedOrgs: num,
    withdrawnOrgs: num,
    totalUsers: num,
    adminCount: num,
    employeeCount: num,
    totalLogs: num,
    totalDistance: num,
    pendingApps: num,
    hipassRatio: RatioPair,
    hipassTopOrgs: z.array(z.object({ name: str, count: num })).catch([]),
    favoriteUserRatio: z.object({ total: num, withFavorite: num, rate: num }).catch({ total: 0, withFavorite: 0, rate: 0 }),
    weeklyActiveRate: z.object({ active: num, total: num }).catch({ active: 0, total: 0 }),
    monthlyGrowth: z.array(z.object({ month: str, cumulative: num })).catch([]),
    themeStats: z.object({ dark: num, light: num, none: num }).catch({ dark: 0, light: 0, none: 0 }),
    welcomeStats: z.object({ dismissed: num, notDismissed: num, rate: num }).optional().catch(undefined),
    monthlyStats: z.object({
        monthLabel: str, logs: num, distance: num, activeUsers: num,
        prevLogs: num, prevDistance: num, prevActiveUsers: num,
    }).catch({ monthLabel: '', logs: 0, distance: 0, activeUsers: 0, prevLogs: 0, prevDistance: 0, prevActiveUsers: 0 }),
    firstEmployeeStats: z.object({ avg: num, median: num, sameDayRate: num, total: num }).nullable().catch(null),
    firstEmployeeDist: z.array(z.object({ label: str, count: num, color: str })).catch([]),
    firstEmployeeTrend: z.array(z.object({ month: str, avg: num })).catch([]),
    onboardingStats: z.object({ total: num, completed: num, rate: num }).catch({ total: 0, completed: 0, rate: 0 }),
    orgSizeDistribution: z.array(z.object({ label: str, count: num, color: str })).catch([]),
    lastUpdatedAt: str,
    computeDurationMs: num,
});

// ── system/dashboardTimeSeries ──
export const CachedDashboardTimeSeriesSchema = z.object({
    dailyDriveStats: z.array(z.object({ date: str, count: num })).catch([]),
    dailyActiveUserStats: z.array(z.object({ date: str, users: num })).catch([]),
    dailyActiveOrgStats: z.array(z.object({
        date: str, active: num, inactive: num, rejected: num, deleted: num,
        dayActive: num, dayInactive: num, dayRejected: num, dayDeleted: num,
    })).catch([]),
    inputMethodStats: z.array(z.object({ date: str, ocr: num, manual: num })).catch([]),
    favoriteStats: z.array(z.object({ date: str, favorite: num, normal: num })).catch([]),
    dailyAvgDuration: z.array(z.object({ date: str, avg: num })).catch([]),
    hourlyStats: z.array(z.object({ hour: str, count: num })).catch([]),
    hourlyAvgDuration: z.array(z.object({ hour: str, avg: num })).catch([]),
    heatmapData: z.object({
        items: z.array(z.object({ dayIdx: num, hour: num, count: num })).catch([]),
        maxCount: num,
    }).catch({ items: [], maxCount: 1 }),
    favoriteLogRatio: z.object({ total: num, favorite: num, normal: num, rate: num }).catch({ total: 0, favorite: 0, normal: 0, rate: 0 }),
    quickDriveStats: z.array(z.object({ date: str, regular: num, quick: num })).optional().catch(undefined),
    quickDriveRatio: z.object({ total: num, quick: num, regular: num, rate: num }).optional().catch(undefined),
    recommendationStats: z.array(z.object({ date: str, recommendation: num, normal: num })).optional().catch(undefined),
    recommendationRatio: z.object({ total: num, recommendation: num, normal: num, rate: num }).optional().catch(undefined),
    reservationTypeStats: z.array(z.object({ date: str, single: num, multiDay: num, recurring: num })).optional().catch(undefined),
    reservationTypeRatio: z.object({
        total: num, single: num, multiDay: num, recurring: num,
        singleRate: num, multiDayRate: num, recurringRate: num,
    }).optional().catch(undefined),
    lastUpdatedAt: str,
});

// ── system/dashboardOrgRankings ──
export const CachedDashboardOrgRankingsSchema = z.object({
    topOrgs: z.array(z.object({
        id: str, name: str, address: str, lat: num, lng: num,
        logs: num, users: num, distance: num,
        lastDriveDate: z.string().nullable().catch(null),
        totalDuration: num, durationCount: num,
    })).catch([]),
    orgAvgDuration: z.array(z.object({ name: str, avg: num })).catch([]),
    funnelData: z.array(z.object({
        label: str, value: num, icon: str, color: str, gradient: str,
        rate: num, dropoff: num, conversionFromPrev: num,
    })).catch([]),
    lastUpdatedAt: str,
});
