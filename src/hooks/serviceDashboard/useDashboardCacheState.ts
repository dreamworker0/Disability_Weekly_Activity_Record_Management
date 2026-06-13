import { useState, useCallback } from 'react';
import { getDoc } from 'firebase/firestore';
import type { OrgStat } from './types';
import {
    CachedDashboardStatsSchema,
    CachedDashboardTimeSeriesSchema,
    CachedDashboardOrgRankingsSchema,
} from '../../schemas/dashboardCache';

export function useDashboardCacheState() {
    const [stats, setStats] = useState<{
        approvedOrgs: number; withdrawnOrgs?: number; totalUsers: number; adminCount: number; employeeCount: number;
        totalLogs: number; totalDistance: number; pendingApps: number;
        themeStats?: { dark: number; light: number; none: number };
        welcomeStats?: { dismissed: number; notDismissed: number; rate: number };
    } | null>(null);
    const [monthlyStats, setMonthlyStats] = useState<{
        monthLabel: string; logs: number; distance: number; activeUsers: number;
        prevLogs: number; prevDistance: number; prevActiveUsers: number;
    } | null>(null);
    const [topOrgs, setTopOrgs] = useState<OrgStat[]>([]);

    const [inputMethodStats, setInputMethodStats] = useState<{ date: string; ocr: number; manual: number }[]>([]);

    // 바로 운행 vs 사전 예약 통계
    const [quickDriveStats, setQuickDriveStats] = useState<{ date: string; regular: number; quick: number }[]>([]);
    const [quickDriveRatio, setQuickDriveRatio] = useState<{ total: number; quick: number; regular: number; rate: number }>({ total: 0, quick: 0, regular: 0, rate: 0 });

    // 추천 예약 통계
    const [recommendationStats, setRecommendationStats] = useState<{ date: string; recommendation: number; normal: number }[]>([]);
    const [recommendationRatio, setRecommendationRatio] = useState<{ total: number; recommendation: number; normal: number; rate: number }>({ total: 0, recommendation: 0, normal: 0, rate: 0 });

    // 예약 유형별(하루/다일/반복) 통계
    const [reservationTypeStats, setReservationTypeStats] = useState<{ date: string; single: number; multiDay: number; recurring: number }[]>([]);
    const [reservationTypeRatio, setReservationTypeRatio] = useState<{ total: number; single: number; multiDay: number; recurring: number; singleRate: number; multiDayRate: number; recurringRate: number }>({ total: 0, single: 0, multiDay: 0, recurring: 0, singleRate: 0, multiDayRate: 0, recurringRate: 0 });

    // 목적지 즐겨찾기 통계
    const [favoriteUserRatio, setFavoriteUserRatio] = useState<{ total: number; withFavorite: number; rate: number }>({ total: 0, withFavorite: 0, rate: 0 });
    const [favoriteLogRatio, setFavoriteLogRatio] = useState<{ total: number; favorite: number; normal: number; rate: number }>({ total: 0, favorite: 0, normal: 0, rate: 0 });
    const [favoriteStats, setFavoriteStats] = useState<{ date: string; favorite: number; normal: number }[]>([]);

    // 고도화 state
    const [_dailyDriveStats, setDailyDriveStats] = useState<{ date: string; count: number }[]>([]);
    const [dailyActiveUserStats, setDailyActiveUserStats] = useState<{ date: string; users: number }[]>([]);
    const [dailyActiveOrgStats, setDailyActiveOrgStats] = useState<{ date: string; active: number; inactive: number; rejected: number; deleted: number; dayActive: number; dayInactive: number; dayRejected: number; dayDeleted: number }[]>([]);
    const [hourlyStats, setHourlyStats] = useState<{ hour: string; count: number }[]>([]);
    const [hipassRatio, setHipassRatio] = useState<{ withHipass: number; withoutHipass: number }>({ withHipass: 0, withoutHipass: 0 });
    const [hipassTopOrgs, setHipassTopOrgs] = useState<{ name: string; count: number }[]>([]);
    const [weeklyActiveRate, setWeeklyActiveRate] = useState<{ active: number; total: number }>({ active: 0, total: 0 });
    const [monthlyGrowth, setMonthlyGrowth] = useState<{ month: string; cumulative: number }[]>([]);

    // 히트맵 state
    const [heatmapData, setHeatmapData] = useState<{ grid: number[][]; maxCount: number }>({ grid: Array.from({ length: 7 }, () => Array(24).fill(0)), maxCount: 1 });

    // 평균 주행시간 state
    const [dailyAvgDuration, setDailyAvgDuration] = useState<{ date: string; avg: number }[]>([]);
    const [hourlyAvgDuration, setHourlyAvgDuration] = useState<{ hour: string; avg: number }[]>([]);
    const [orgAvgDuration, setOrgAvgDuration] = useState<{ name: string; avg: number }[]>([]);

    // 첫 직원 등록 소요시간 통계
    const [firstEmployeeStats, setFirstEmployeeStats] = useState<{
        avg: number; median: number; sameDayRate: number; total: number;
    } | null>(null);
    const [firstEmployeeDist, setFirstEmployeeDist] = useState<{ label: string; count: number; color: string }[]>([]);
    const [firstEmployeeTrend, setFirstEmployeeTrend] = useState<{ month: string; avg: number }[]>([]);

    // 기관 규모별 분포
    const [orgSizeDistribution, setOrgSizeDistribution] = useState<{ label: string; count: number; color: string }[]>([]);

    // 온보딩 완료율
    const [onboardingStats, setOnboardingStats] = useState<{ total: number; completed: number; rate: number }>({ total: 0, completed: 0, rate: 0 });

    // 퍼널 데이터
    const [funnelData, setFunnelData] = useState<{ label: string; value: number; icon: string; color: string; gradient: string; rate: number; dropoff: number; conversionFromPrev: number }[]>([]);

    const [lastCacheUpdated, setLastCacheUpdated] = useState<string | null>(null);

    const applyCacheDocuments = useCallback((
        statsSnap: Awaited<ReturnType<typeof getDoc>>,
        timeSeriesSnap: Awaited<ReturnType<typeof getDoc>>,
        orgRankingsSnap: Awaited<ReturnType<typeof getDoc>> | null,
    ) => {
        if (statsSnap && statsSnap.exists()) {
            const parsed = CachedDashboardStatsSchema.safeParse(statsSnap.data());
            if (!parsed.success) {
                console.warn('[dashboardCache] dashboardStats 파싱 실패 — 건너뜀', parsed.error);
            } else {
            const s = parsed.data;
            setStats({
                approvedOrgs: s.approvedOrgs,
                withdrawnOrgs: s.withdrawnOrgs,
                totalUsers: s.totalUsers,
                adminCount: s.adminCount,
                employeeCount: s.employeeCount,
                totalLogs: s.totalLogs,
                totalDistance: s.totalDistance,
                pendingApps: s.pendingApps,
                themeStats: s.themeStats,
                welcomeStats: s.welcomeStats,
            });
            setMonthlyStats(s.monthlyStats);
            setFavoriteUserRatio(s.favoriteUserRatio);
            setWeeklyActiveRate(s.weeklyActiveRate);
            setMonthlyGrowth(s.monthlyGrowth);
            setFirstEmployeeStats(s.firstEmployeeStats);
            setFirstEmployeeDist(s.firstEmployeeDist);
            setFirstEmployeeTrend(s.firstEmployeeTrend);
            setOnboardingStats(s.onboardingStats);
            setOrgSizeDistribution(s.orgSizeDistribution);
            setHipassRatio(s.hipassRatio);
            setHipassTopOrgs(s.hipassTopOrgs);
            setLastCacheUpdated(s.lastUpdatedAt);
            }
        }

        if (timeSeriesSnap && timeSeriesSnap.exists()) {
            const parsed = CachedDashboardTimeSeriesSchema.safeParse(timeSeriesSnap.data());
            if (!parsed.success) {
                console.warn('[dashboardCache] dashboardTimeSeries 파싱 실패 — 건너뜀', parsed.error);
            } else {
            const ts = parsed.data;
            setInputMethodStats(ts.inputMethodStats);
            setDailyDriveStats(ts.dailyDriveStats);
            setDailyActiveUserStats(ts.dailyActiveUserStats);
            setDailyActiveOrgStats(ts.dailyActiveOrgStats);
            setFavoriteStats(ts.favoriteStats);
            setFavoriteLogRatio(ts.favoriteLogRatio);
            setHourlyStats(ts.hourlyStats);
            setDailyAvgDuration(ts.dailyAvgDuration);
            setHourlyAvgDuration(ts.hourlyAvgDuration);
            // items(flat) → grid(2D) 변환
            const grid = Array.from({ length: 7 }, () => Array(24).fill(0) as number[]);
            if (ts.heatmapData?.items) {
                ts.heatmapData.items.forEach(({ dayIdx, hour, count }) => { grid[dayIdx][hour] = count; });
                setHeatmapData({ grid, maxCount: ts.heatmapData.maxCount });
            }

            if (ts.quickDriveStats) setQuickDriveStats(ts.quickDriveStats);
            if (ts.quickDriveRatio) setQuickDriveRatio(ts.quickDriveRatio);
            if (ts.recommendationStats) setRecommendationStats(ts.recommendationStats);
            if (ts.recommendationRatio) setRecommendationRatio(ts.recommendationRatio);
            if (ts.reservationTypeStats) setReservationTypeStats(ts.reservationTypeStats);
            if (ts.reservationTypeRatio) setReservationTypeRatio(ts.reservationTypeRatio);
            }
        }

        if (orgRankingsSnap && orgRankingsSnap.exists()) {
            const parsed = CachedDashboardOrgRankingsSchema.safeParse(orgRankingsSnap.data());
            if (!parsed.success) {
                console.warn('[dashboardCache] dashboardOrgRankings 파싱 실패 — 건너뜀', parsed.error);
            } else {
            const r = parsed.data;
            const orgs: OrgStat[] = r.topOrgs.map(o => ({
                ...o,
                lastDriveDate: o.lastDriveDate ? new Date(o.lastDriveDate) : null,
            }));
            setTopOrgs(orgs);
            setOrgAvgDuration(r.orgAvgDuration);
            setFunnelData(r.funnelData);
            }
        }
    }, []);

    return {
        stats,
        monthlyStats,
        topOrgs,
        inputMethodStats,
        quickDriveStats,
        quickDriveRatio,
        recommendationStats,
        recommendationRatio,
        reservationTypeStats,
        reservationTypeRatio,
        favoriteUserRatio,
        favoriteLogRatio,
        favoriteStats,
        _dailyDriveStats,
        dailyActiveUserStats,
        dailyActiveOrgStats,
        hourlyStats,
        hipassRatio,
        hipassTopOrgs,
        weeklyActiveRate,
        monthlyGrowth,
        heatmapData,
        dailyAvgDuration,
        hourlyAvgDuration,
        orgAvgDuration,
        firstEmployeeStats,
        firstEmployeeDist,
        firstEmployeeTrend,
        orgSizeDistribution,
        onboardingStats,
        funnelData,
        lastCacheUpdated,
        applyCacheDocuments,
    };
}
