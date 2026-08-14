/**
 * dashboardCache — superAdmin 서비스 대시보드 캐시 문서 Zod 스키마
 *
 * Cloud Functions가 생성한 cache v2 문서를 안전하게 파싱한다. 버전 1
 * 문서는 이전 캐시 값을 변환하지 않고 0/빈 배열의 v2 폴백으로 렌더링한다.
 */
import { z } from 'zod';

const num = z.number().catch(0);
const str = z.string().catch('');
const schemaVersion = z.literal(2).catch(2);

export const CachedDashboardStatsSchema = z.object({
    schemaVersion,
    approvedOrgs: num,
    withdrawnOrgs: num,
    totalUsers: num,
    adminCount: num,
    employeeCount: num,
    totalRecords: num,
    totalActivityMinutes: num,
    pendingApps: num,
    weeklyActiveRate: z.object({
        active: num,
        total: num,
    }).catch({ active: 0, total: 0 }),
    monthlyGrowth: z.array(z.object({
        month: str,
        cumulative: num,
    })).catch([]),
    themeStats: z.object({
        dark: num,
        light: num,
        none: num,
    }).catch({ dark: 0, light: 0, none: 0 }),
    welcomeStats: z.object({
        dismissed: num,
        notDismissed: num,
        rate: num,
    }).optional().catch(undefined),
    monthlyStats: z.object({
        monthLabel: str,
        records: num,
        activityMinutes: num,
        activeUsers: num,
        prevRecords: num,
        prevActivityMinutes: num,
        prevActiveUsers: num,
    }).catch({
        monthLabel: '',
        records: 0,
        activityMinutes: 0,
        activeUsers: 0,
        prevRecords: 0,
        prevActivityMinutes: 0,
        prevActiveUsers: 0,
    }),
    firstEmployeeStats: z.object({
        avg: num,
        median: num,
        sameDayRate: num,
        total: num,
    }).nullable().catch(null),
    firstEmployeeDist: z.array(z.object({
        label: str,
        count: num,
        color: str,
    })).catch([]),
    firstEmployeeTrend: z.array(z.object({
        month: str,
        avg: num,
    })).catch([]),
    onboardingStats: z.object({
        total: num,
        completed: num,
        rate: num,
    }).catch({ total: 0, completed: 0, rate: 0 }),
    orgSizeDistribution: z.array(z.object({
        label: str,
        count: num,
        color: str,
    })).catch([]),
    // 탈퇴 사유 분포 — 배포 직후에는 캐시에 없으므로 .catch([]) 로 빈 값 폴백
    withdrawalReasons: z.array(z.object({
        reason: str,
        count: num,
    })).catch([]),
    lastUpdatedAt: str,
    computeDurationMs: num,
});

export const CachedDashboardTimeSeriesSchema = z.object({
    schemaVersion,
    dailyRecordStats: z.array(z.object({
        date: str,
        count: num,
    })).catch([]),
    dailyActiveUserStats: z.array(z.object({
        date: str,
        users: num,
    })).catch([]),
    dailyActiveOrgStats: z.array(z.object({
        date: str,
        active: num,
        inactive: num,
        rejected: num,
        deleted: num,
        dayActive: num,
        dayInactive: num,
        dayRejected: num,
        dayDeleted: num,
    })).catch([]),
    // 기관 코호트 리텐션 — rates 의 null 은 '아직 도달하지 않은 달'(0% 와 구분)
    cohortRetention: z.object({
        months: num,
        cohorts: z.array(z.object({
            cohort: str,
            size: num,
            rates: z.array(z.number().nullable().catch(null)).catch([]),
        })).catch([]),
    }).catch({ months: 0, cohorts: [] }),
    // 청구 예정 인원·금액 추세 (billingSnapshots 집계)
    billingTrend: z.array(z.object({
        month: str,
        orgs: num,
        beneficiaries: num,
        amount: num,
    })).catch([]),
    dailyAvgDuration: z.array(z.object({
        date: str,
        avg: num,
    })).catch([]),
    hourlyStats: z.array(z.object({
        hour: str,
        count: num,
    })).catch([]),
    hourlyAvgDuration: z.array(z.object({
        hour: str,
        avg: num,
    })).catch([]),
    heatmapData: z.object({
        items: z.array(z.object({
            dayIdx: num,
            hour: num,
            count: num,
        })).catch([]),
        maxCount: num,
    }).catch({ items: [], maxCount: 1 }),
    lastUpdatedAt: str,
});

export const CachedDashboardOrgRankingsSchema = z.object({
    schemaVersion,
    topOrgs: z.array(z.object({
        id: str,
        name: str,
        address: str,
        lat: num,
        lng: num,
        records: num,
        users: num,
        beneficiaries: num,
        activityMinutes: num,
        lastRecordDate: z.string().nullable().catch(null),
        totalDuration: num,
        durationCount: num,
    })).catch([]),
    orgAvgDuration: z.array(z.object({
        name: str,
        avg: num,
    })).catch([]),
    funnelData: z.array(z.object({
        label: str,
        value: num,
        icon: str,
        color: str,
        gradient: str,
        rate: num,
        dropoff: num,
        conversionFromPrev: num,
    })).catch([]),
    lastUpdatedAt: str,
});
