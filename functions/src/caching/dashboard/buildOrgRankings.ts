/**
 * `dashboardOrgRankings` 문서 조립 — 기관 랭킹·평균 활동시간·퍼널.
 *
 * 규모 분포와 온보딩 완료 수는 같은 `topOrgs` 배열을 한 번 더 훑기 아까워 여기서 함께
 * 낸다. 둘은 `dashboardStats` 로 가므로 반환값에서 갈라진다.
 */
import { buildFunnelMetrics } from "./chartBuilders";
import type { OrgStats } from "./types";

export interface OrgRankingsResult {
    /** dashboardOrgRankings 문서에 그대로 들어가는 부분 */
    rankings: {
        topOrgs: OrgStats[];
        orgAvgDuration: { name: string; avg: number }[];
        funnelData: ReturnType<typeof buildFunnelMetrics>;
    };
    /** dashboardStats 로 가는 파생값 */
    totalOrgsCount: number;
    orgSizeDistribution: { label: string; count: number; color: string }[];
    onboardingCompleted: number;
}

export function buildOrgRankings(approvedOrgMap: Record<string, OrgStats>): OrgRankingsResult {
    const topOrgs = Object.values(approvedOrgMap);

    // 표본이 10건 미만인 기관은 평균이 요동쳐 랭킹을 왜곡한다 — 제외한다.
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

    // 온보딩 "완료" = 직원·이용자·기록이 모두 하나 이상 있는 기관.
    const onboardingCompleted = topOrgs.filter(
        (org) => org.users > 0 && org.beneficiaries > 0 && org.records > 0,
    ).length;

    return {
        rankings: { topOrgs, orgAvgDuration, funnelData },
        totalOrgsCount,
        orgSizeDistribution,
        onboardingCompleted,
    };
}
