import { computeDistance, computeDuration, toDate } from './utils';

export interface ParsedData {
    orgs: any[];
    users: any[];
    logs: any[];
    beneficiaries: any[];
    hipassCards: any[];
    favorites: any[];
    reservations: any[];
    pendingAppsCount: number;
    totalLogsCount?: number;
}

export function buildDashboardStats(parsed: ParsedData, orgFilterId: string | null, startTime: number) {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const thirtyDaysAgo = new Date(year, month, now.getDate() - 29);
    const sevenDaysAgo = new Date(year, month, now.getDate() - 6);
    const prevMonth = month === 0 ? 11 : month - 1;
    const prevYear = month === 0 ? year - 1 : year;

    // ── 2. 기관 기초 데이터 ──
    interface OrgInfo {
        id: string; name: string; address: string; lat: number; lng: number;
        status: string; deletedAt: unknown; createdAt: Date | null; approvedAt: Date | null;
        timeToFirstEmployeeDays: number | null;
    }

    const approvedOrgMap: Record<string, {
        id: string; name: string; address: string; lat: number; lng: number;
        logs: number; users: number; beneficiaries: number; distance: number;
        lastDriveDate: string | null; totalDuration: number; durationCount: number;
    }> = {};

    const allOrgList: OrgInfo[] = [];
    const approvalList: { approvedAt: Date; name: string }[] = [];
    const firstEmpDaysList: { days: number; approvedAt: Date }[] = [];

    parsed.orgs.forEach(data => {
        if (orgFilterId && data.id !== orgFilterId) return;
        const createdAt = toDate(data.createdAt);

        allOrgList.push({
            id: data.id,
            name: data.name || "이름 없음",
            address: data.address || data.aiVerifyDetail?.address || "",
            lat: data.lat || 0,
            lng: data.lng || 0,
            status: data.status as string,
            deletedAt: data.deletedAt || null,
            createdAt,
            approvedAt: toDate(data.approvedAt),
            timeToFirstEmployeeDays: data.timeToFirstEmployeeDays ?? null,
        });

        if (data.deletedAt || data.status !== "approved") return;

        approvedOrgMap[data.id] = {
            id: data.id,
            name: data.name || "이름 없음",
            address: data.address || data.aiVerifyDetail?.address || "",
            lat: data.lat || 0, lng: data.lng || 0,
            logs: 0, users: 0, beneficiaries: 0, distance: 0,
            lastDriveDate: null, totalDuration: 0, durationCount: 0,
        };

        const approvedAt = toDate(data.approvedAt);
        if (approvedAt) {
            approvalList.push({ approvedAt, name: data.name || "이름 없음" });
        }
        if (data.timeToFirstEmployeeDays != null && approvedAt) {
            firstEmpDaysList.push({ days: data.timeToFirstEmployeeDays, approvedAt });
        }
    });

    // ── 3. 유저 집계 ──
    let totalUsers = 0, adminCount = 0, employeeCount = 0;
    let darkCount = 0, lightCount = 0, noneCount = 0;
    let welcomeDismissedCount = 0, welcomeNotDismissedCount = 0;
    const orgHasEmployee = new Set<string>();

    parsed.users.forEach(data => {
        if (orgFilterId && data.organizationId !== orgFilterId) return;
        if (data.role === "superAdmin") return;
        
        totalUsers++;
        if (data.role === "admin") adminCount++;
        else if (data.role === "employee") employeeCount++;
        
        if (data.theme === 'dark') darkCount++;
        else if (data.theme === 'light') lightCount++;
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

    // ── 4. 즐겨찾기 집계 ──
    const userFavoritesMap = new Map<string, Set<string>>();
    parsed.favorites.forEach(data => {
        if (data.userId) {
            if (!userFavoritesMap.has(data.userId)) {
                userFavoritesMap.set(data.userId, new Set());
            }
            if (data.name) userFavoritesMap.get(data.userId)!.add(data.name);
            if (data.address) userFavoritesMap.get(data.userId)!.add(data.address);
        }
    });

    let withFavCount = 0;
    parsed.users.forEach(data => {
        if (orgFilterId && data.organizationId !== orgFilterId) return;
        if (data.role !== "superAdmin" && userFavoritesMap.has(data.id)) withFavCount++;
    });

    // ── 5. 활동기록 집계 ──
    let totalDistance = 0;
    const dailyInputMap: Record<string, { ocr: number; manual: number }> = {};
    const dailyDriveMap: Record<string, number> = {};
    const dailyActiveUserMap: Record<string, Set<string>> = {};
    const dailyFavoriteMap: Record<string, { favorite: number; normal: number }> = {};
    const dailyDurMap: Record<string, number[]> = {};
    const hourMap: Record<string, number> = {};
    const hourDurMap: Record<string, number[]> = {};
    const heatGrid = Array.from({ length: 7 }, () => Array(24).fill(0) as number[]);
    const wauSet = new Set<string>();

    let monthLogs = 0, monthDistance = 0, prevLogs = 0, prevDistance = 0;
    const monthActiveUsers = new Set<string>();
    const prevMonthActiveUsers = new Set<string>();

    for (let i = 0; i < 30; i++) {
        const d = new Date(thirtyDaysAgo);
        d.setDate(d.getDate() + i);
        const key = d.toISOString().split("T")[0];
        dailyInputMap[key] = { ocr: 0, manual: 0 };
        dailyDriveMap[key] = 0;
        dailyActiveUserMap[key] = new Set();
        dailyFavoriteMap[key] = { favorite: 0, normal: 0 };
        dailyDurMap[key] = [];
    }
    for (let h = 0; h < 24; h++) {
        const hKey = `${h.toString().padStart(2, "0")}시`;
        hourMap[hKey] = 0;
        hourDurMap[hKey] = [];
    }

    parsed.logs.forEach(data => {
        const orgId = data.organizationId || data.orgId;
        const uid = data.driverUid || data.createdBy;
        const tsData = data.timestamp || data.createdAt || data.date;

        if (orgFilterId && orgId !== orgFilterId) return;
        const dist = computeDistance(data);
        totalDistance += dist;

        if (orgId && approvedOrgMap[orgId]) {
            const org = approvedOrgMap[orgId];
            org.logs++;
            org.distance += dist;
            const ts = toDate(tsData);
            if (ts) {
                if (!org.lastDriveDate || ts.toISOString() > org.lastDriveDate) {
                    org.lastDriveDate = ts.toISOString();
                }
            }
            const dur = computeDuration(data.startTime, data.endTime);
            if (dur > 0) {
                org.totalDuration += dur;
                org.durationCount++;
            }
        }

        const ts = toDate(tsData);
        if (ts) {
            if (ts.getFullYear() === year && ts.getMonth() === month) {
                monthLogs++;
                monthDistance += dist;
                if (uid) monthActiveUsers.add(uid);
            } else if (ts.getFullYear() === prevYear && ts.getMonth() === prevMonth) {
                prevLogs++;
                prevDistance += dist;
                if (uid) prevMonthActiveUsers.add(uid);
            }
        }

        if (!ts || ts < thirtyDaysAgo) return;
        const dateKey = ts.toISOString().split("T")[0];

        if (dailyInputMap[dateKey]) {
            if (data.inputMethod === "ocr") dailyInputMap[dateKey].ocr++;
            else dailyInputMap[dateKey].manual++;
        }

        if (dailyDriveMap[dateKey] !== undefined) dailyDriveMap[dateKey]++;

        if (dailyActiveUserMap[dateKey] && uid) dailyActiveUserMap[dateKey].add(uid);

        if (dailyFavoriteMap[dateKey]) {
            const isFav = uid && data.destination && userFavoritesMap.get(uid)?.has(data.destination);
            if (isFav) dailyFavoriteMap[dateKey].favorite++;
            else dailyFavoriteMap[dateKey].normal++;
        }

        const dur = computeDuration(data.startTime, data.endTime);
        if (data.startTime && typeof data.startTime === "string") {
            const hourInt = parseInt(data.startTime.split(":")[0], 10);
            if (!isNaN(hourInt) && hourInt >= 0 && hourInt < 24) {
                const hKey = `${hourInt.toString().padStart(2, "0")}시`;
                if (hourMap[hKey] !== undefined) hourMap[hKey]++;
                if (dur > 0 && hourDurMap[hKey]) hourDurMap[hKey].push(dur);
                heatGrid[ts.getDay()][hourInt]++;
            }
        }

        if (dur > 0 && dailyDurMap[dateKey]) dailyDurMap[dateKey].push(dur);
        if (ts >= sevenDaysAgo && uid) wauSet.add(uid);
    });

    // ── 5.5. 예약 (활동/일정) 집계 ──
    const dailyResMap: Record<string, { regular: number; quick: number; recommendation: number; normal: number; single: number; multiDay: number; recurring: number }> = {};
    for (let i = 0; i < 30; i++) {
        const d = new Date(thirtyDaysAgo);
        d.setDate(d.getDate() + i);
        const key = `${d.getMonth() + 1}/${d.getDate()}`;
        dailyResMap[key] = { regular: 0, quick: 0, recommendation: 0, normal: 0, single: 0, multiDay: 0, recurring: 0 };
    }

    let qTotal = 0, qQuick = 0, qRegular = 0;
    let recTotal = 0, recRecommendation = 0, recNormal = 0;
    let rtSingle = 0, rtMultiDay = 0, rtRecurring = 0;
    const processedCalendarEvents = new Set<string>();

    parsed.reservations.forEach(data => {
        if (orgFilterId && data.organizationId !== orgFilterId) return;
        if (data.status === "cancelled") return;

        if (data.calendarEventId) {
            const dedupeKey = `${data.calendarEventId}_${data.date || ""}`;
            if (processedCalendarEvents.has(dedupeKey)) return;
            processedCalendarEvents.add(dedupeKey);
        }

        const dStr = data.date as string;
        if (!dStr) return;
        const [y, m, dd] = dStr.split("-").map(Number);
        const parsedDate = new Date(y, m - 1, dd);
        
        if (parsedDate >= thirtyDaysAgo) {
            const key = `${parsedDate.getMonth() + 1}/${parsedDate.getDate()}`;
            qTotal++; recTotal++;

            if (data.isQuickDrive) { qQuick++; if (dailyResMap[key]) dailyResMap[key].quick++; }
            else { qRegular++; if (dailyResMap[key]) dailyResMap[key].regular++; }

            if (data.source === "recommendation") { recRecommendation++; if (dailyResMap[key]) dailyResMap[key].recommendation++; }
            else { recNormal++; if (dailyResMap[key]) dailyResMap[key].normal++; }

            if (data.recurringGroupId) { rtRecurring++; if (dailyResMap[key]) dailyResMap[key].recurring++; }
            else if (data.groupId) { rtMultiDay++; if (dailyResMap[key]) dailyResMap[key].multiDay++; }
            else { rtSingle++; if (dailyResMap[key]) dailyResMap[key].single++; }
        }
    });

    const quickDriveRatio = { total: qTotal, quick: qQuick, regular: qRegular, rate: qTotal > 0 ? Math.round((qQuick / qTotal) * 100) : 0 };
    const recommendationRatio = { total: recTotal, recommendation: recRecommendation, normal: recNormal, rate: recTotal > 0 ? Math.round((recRecommendation / recTotal) * 100) : 0 };
    const quickDriveStats = Object.entries(dailyResMap).map(([date, counts]) => ({ date, regular: counts.regular, quick: counts.quick }));
    const recommendationStats = Object.entries(dailyResMap).map(([date, counts]) => ({ date, recommendation: counts.recommendation, normal: counts.normal }));
    const rtTotal = rtSingle + rtMultiDay + rtRecurring;
    const reservationTypeRatio = {
        total: rtTotal, single: rtSingle, multiDay: rtMultiDay, recurring: rtRecurring,
        singleRate: rtTotal > 0 ? Math.round((rtSingle / rtTotal) * 100) : 0,
        multiDayRate: rtTotal > 0 ? Math.round((rtMultiDay / rtTotal) * 100) : 0,
        recurringRate: rtTotal > 0 ? Math.round((rtRecurring / rtTotal) * 100) : 0,
    };
    const reservationTypeStats = Object.entries(dailyResMap).map(([date, counts]) => ({ date, single: counts.single, multiDay: counts.multiDay, recurring: counts.recurring }));

    // ── 6. 수급자 집계 ──
    parsed.beneficiaries.forEach(data => {
        const orgId = data.organizationId || data.orgId;
        if (orgFilterId && orgId !== orgFilterId) return;
        if (orgId && approvedOrgMap[orgId]) {
            approvedOrgMap[orgId].beneficiaries++;
        }
    });

    // ── 7. 하이패스/차량 (레거시 더미화) ──
    // 차량운행일지 도메인 잔재 처리: 모두 0 또는 빈 배열로 반환하여 에러 방지
    const hipassWithCount = 0;
    const hipassTotalCount = 0;
    const orgHipassMap: Record<string, number> = {};

    // ── 8. 일별 기관 추이 ──
    const orgListFiltered = allOrgList.filter(o => o.createdAt);
    let cumActive = 0, cumInactive = 0, cumRejected = 0, cumDeleted = 0;
    orgListFiltered.forEach(o => {
        if (orgFilterId && o.id !== orgFilterId) return;
        if (!o.createdAt || o.createdAt >= thirtyDaysAgo) return;
        if (o.status === "rejected") cumRejected++;
        else if (o.deletedAt) cumDeleted++;
        else if (o.status === "approved" && orgHasEmployee.has(o.id)) cumActive++;
        else if (o.status === "approved") cumInactive++;
    });

    const dailyOrgData = [];
    for (let i = 0; i < 30; i++) {
        const d = new Date(thirtyDaysAgo);
        d.setDate(d.getDate() + i);
        const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
        const dayEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
        const key = d.toISOString().split("T")[0];

        let dayA = 0, dayI = 0, dayR = 0, dayD = 0;
        orgListFiltered.filter(o => o.createdAt && o.createdAt >= dayStart && o.createdAt <= dayEnd).forEach(o => {
            if (orgFilterId && o.id !== orgFilterId) return;
            if (o.status === "rejected") { cumRejected++; dayR++; }
            else if (o.deletedAt) { cumDeleted++; dayD++; }
            else if (o.status === "approved" && orgHasEmployee.has(o.id)) { cumActive++; dayA++; }
            else if (o.status === "approved") { cumInactive++; dayI++; }
        });
        dailyOrgData.push({ date: key, active: cumActive, inactive: cumInactive, rejected: cumRejected, deleted: cumDeleted, dayActive: dayA, dayInactive: dayI, dayRejected: dayR, dayDeleted: dayD });
    }

    // ── 9. 결과 조립 ──
    const approvedOrgs = allOrgList.filter(o => o.status === "approved").length;
    const withdrawnOrgs = allOrgList.filter(o => o.status === "withdrawn").length;
    const pendingApps = orgFilterId ? 0 : parsed.pendingAppsCount;
    const totalLogs = parsed.totalLogsCount !== undefined ? parsed.totalLogsCount : parsed.logs.length;

    const monthGrowthMap: Record<string, number> = {};
    approvalList.sort((a, b) => a.approvedAt.getTime() - b.approvedAt.getTime()).forEach(org => {
        const key = `${org.approvedAt.getFullYear()}.${(org.approvedAt.getMonth() + 1).toString().padStart(2, "0")}`;
        monthGrowthMap[key] = (monthGrowthMap[key] || 0) + 1;
    });
    const growthMonths = Object.keys(monthGrowthMap).sort();
    let cumGrowth = 0;
    const monthlyGrowth = growthMonths.map(m => {
        cumGrowth += monthGrowthMap[m];
        return { month: m, cumulative: cumGrowth };
    });

    let firstEmployeeStats = null;
    let firstEmployeeDist: any[] = [];
    let firstEmployeeTrend: any[] = [];

    if (firstEmpDaysList.length > 0) {
        const dayValues = firstEmpDaysList.map(d => d.days).sort((a, b) => a - b);
        const total = dayValues.length;
        const avg = Math.round(dayValues.reduce((s, v) => s + v, 0) / total * 10) / 10;
        const median = total % 2 === 0 ? (dayValues[total / 2 - 1] + dayValues[total / 2]) / 2 : dayValues[Math.floor(total / 2)];
        const sameDayCount = dayValues.filter(d => d === 0).length;
        firstEmployeeStats = { avg, median, sameDayRate: Math.round((sameDayCount / total) * 100), total };

        const buckets = [
            { label: "당일", min: 0, max: 0, color: "#22c55e" },
            { label: "1일", min: 1, max: 1, color: "#3b82f6" },
            { label: "2~3일", min: 2, max: 3, color: "#6366f1" },
            { label: "4~7일", min: 4, max: 7, color: "#8b5cf6" },
            { label: "8~14일", min: 8, max: 14, color: "#f59e0b" },
            { label: "15~30일", min: 15, max: 30, color: "#f97316" },
            { label: "30일+", min: 31, max: Infinity, color: "#ef4444" },
        ];
        firstEmployeeDist = buckets.map(b => ({ label: b.label, count: dayValues.filter(d => d >= b.min && d <= b.max).length, color: b.color }));

        const monthAvgMap: Record<string, number[]> = {};
        firstEmpDaysList.forEach(({ days, approvedAt: aDate }) => {
            const key = `${aDate.getFullYear()}.${(aDate.getMonth() + 1).toString().padStart(2, "0")}`;
            if (!monthAvgMap[key]) monthAvgMap[key] = [];
            monthAvgMap[key].push(days);
        });
        firstEmployeeTrend = Object.keys(monthAvgMap).sort().map(m => ({
            month: m,
            avg: Math.round(monthAvgMap[m].reduce((s, v) => s + v, 0) / monthAvgMap[m].length * 10) / 10,
        }));
    }

    const topOrgs = Object.values(approvedOrgMap);
    const orgAvgDuration = topOrgs.filter(o => o.durationCount >= 10)
        .map(o => ({ name: o.name, avg: Math.round(o.totalDuration / o.durationCount) }))
        .sort((a, b) => b.avg - a.avg).slice(0, 15);

    const totalOrgsCount = topOrgs.length;
    const funnelSteps = totalOrgsCount > 0 ? [
        { label: "신청 기관", value: totalOrgsCount, icon: "📋", color: "#3b82f6", gradient: "from-blue-500 to-blue-600" },
        { label: "활성 기관 (직원 등록)", value: topOrgs.filter(o => o.users > 0).length, icon: "👥", color: "#8b5cf6", gradient: "from-violet-500 to-violet-600" },
        { label: "수급자 등록", value: topOrgs.filter(o => o.beneficiaries > 0).length, icon: "🧑‍🤝‍🧑", color: "#f59e0b", gradient: "from-amber-500 to-amber-600" },
        { label: "활동 기록 작성", value: topOrgs.filter(o => o.logs > 0).length, icon: "📝", color: "#22c55e", gradient: "from-emerald-500 to-emerald-600" },
    ] : [];

    const funnelData = funnelSteps.map((step, idx) => ({
        ...step,
        rate: totalOrgsCount > 0 ? Math.round((step.value / totalOrgsCount) * 100) : 0,
        dropoff: idx > 0 ? funnelSteps[idx - 1].value - step.value : 0,
        conversionFromPrev: idx > 0 && funnelSteps[idx - 1].value > 0 ? Math.round((step.value / funnelSteps[idx - 1].value) * 100) : 100,
    }));

    let small = 0, medium = 0, large = 0;
    topOrgs.forEach(org => {
        if (org.users <= 2) small++;
        else if (org.users <= 10) medium++;
        else large++;
    });
    const orgSizeDistribution = [
        { label: "소규모 (1~2명)", count: small, color: "#60a5fa" },
        { label: "중규모 (3~10명)", count: medium, color: "#34d399" },
        { label: "대규모 (11명 이상)", count: large, color: "#f59e0b" },
    ];
    const onboardingCompleted = topOrgs.filter(o => o.users > 0 && o.beneficiaries > 0 && o.logs > 0).length;

    const inputMethodStats = Object.entries(dailyInputMap).map(([date, counts]) => ({ date, ...counts })).sort((a, b) => a.date.localeCompare(b.date));
    const dailyDriveStats = Object.entries(dailyDriveMap).map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date));
    const dailyActiveUserStats = Object.entries(dailyActiveUserMap).map(([date, uidSet]) => ({ date, users: uidSet.size })).sort((a, b) => a.date.localeCompare(b.date));
    const favoriteStatsArr = Object.entries(dailyFavoriteMap).map(([date, counts]) => ({ date, ...counts })).sort((a, b) => a.date.localeCompare(b.date));
    const hourlyStats = Object.entries(hourMap).map(([hour, count]) => ({ hour, count }));
    const dailyAvgDuration = Object.entries(dailyDurMap).map(([date, durations]) => ({ date, avg: durations.length > 0 ? Math.round(durations.reduce((s, v) => s + v, 0) / durations.length) : 0 })).sort((a, b) => a.date.localeCompare(b.date));
    const hourlyAvgDuration = Object.entries(hourDurMap).map(([hour, durations]) => ({ hour, avg: durations.length > 0 ? Math.round(durations.reduce((s, v) => s + v, 0) / durations.length) : 0 }));

    let totalFav = 0, totalNorm = 0;
    Object.values(dailyFavoriteMap).forEach(c => { totalFav += c.favorite; totalNorm += c.normal; });
    const favTotal = totalFav + totalNorm;
    const heatItems = heatGrid.flatMap((row, dayIdx) => row.map((c, hour) => ({ dayIdx, hour, count: c })).filter(c => c.count > 0));

    return {
        dashboardStats: {
            approvedOrgs, withdrawnOrgs, totalUsers, adminCount, employeeCount, totalLogs, totalDistance: Math.round(totalDistance),
            pendingApps,
            fuelTypeStats: [], // 레거시 차량 운행 코드 대체
            vehicleTypeStats: [],
            vehicleModelStats: [],
            hipassRatio: { withHipass: hipassWithCount, withoutHipass: hipassTotalCount - hipassWithCount },
            hipassTopOrgs: Object.entries(orgHipassMap).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 5),
            favoriteUserRatio: { total: totalUsers, withFavorite: withFavCount, rate: totalUsers > 0 ? Math.round((withFavCount / totalUsers) * 100) : 0 },
            weeklyActiveRate: { active: wauSet.size, total: totalUsers },
            monthlyGrowth, themeStats: { dark: darkCount, light: lightCount, none: noneCount },
            welcomeStats: { dismissed: welcomeDismissedCount, notDismissed: welcomeNotDismissedCount, rate: totalUsers > 0 ? Math.round((welcomeDismissedCount / totalUsers) * 100) : 0 },
            monthlyStats: { monthLabel: `${year}년 ${month + 1}월`, logs: monthLogs, distance: Math.round(monthDistance), activeUsers: monthActiveUsers.size, prevLogs, prevDistance: Math.round(prevDistance), prevActiveUsers: prevMonthActiveUsers.size },
            firstEmployeeStats, firstEmployeeDist, firstEmployeeTrend,
            onboardingStats: { total: totalOrgsCount, completed: onboardingCompleted, rate: totalOrgsCount > 0 ? Math.round((onboardingCompleted / totalOrgsCount) * 100) : 0 },
            orgSizeDistribution, lastUpdatedAt: new Date().toISOString(), computeDurationMs: Date.now() - startTime
        },
        dashboardTimeSeries: {
            dailyDriveStats, dailyActiveUserStats, dailyActiveOrgStats: dailyOrgData, inputMethodStats, favoriteStats: favoriteStatsArr,
            dailyAvgDuration, hourlyStats, hourlyAvgDuration, heatmapData: { items: heatItems, maxCount: Math.max(1, ...heatItems.map(i => i.count)) },
            favoriteLogRatio: { total: favTotal, favorite: totalFav, normal: totalNorm, rate: favTotal > 0 ? Math.round((totalFav / favTotal) * 100) : 0 },
            quickDriveStats, quickDriveRatio, recommendationStats, recommendationRatio, reservationTypeStats, reservationTypeRatio,
            lastUpdatedAt: new Date().toISOString()
        },
        dashboardOrgRankings: {
            topOrgs, orgAvgDuration, funnelData, lastUpdatedAt: new Date().toISOString()
        }
    };
}
