/**
 * 대시보드 캐시 문서 3종의 **조립 순서**만 담는다. 계산은 각 단계 파일에 있다.
 *
 * 예전에는 이 파일 하나가 464줄이었고, 세 번의 순회와 아홉 개의 집계 단계가 지역 변수
 * 40여 개를 공유했다. 그 상태에서는 한 단계만 읽을 수 없고, 한 줄을 옮기면 무엇이
 * 딸려 오는지 알 수 없었다.
 *
 * 쪼개면서 값이 바뀌지 않았다는 근거는 `__tests__/dashboardBuilderSnapshot.test.ts` 의
 * 전체 출력 스냅샷이다 — 쪼개기 **전에** 먼저 떠 놓았다.
 *
 * ## 순서가 중요한 곳
 *
 * `aggregateRecords` 와 `countBeneficiaries` 는 `aggregateOrgs` 가 만든
 * `approvedOrgMap` 을 **제자리에서** 갱신한다. 그래서 랭킹·통계 조립은 그 뒤여야 한다.
 */
import {
    type DashboardSourceDocument,
    type AllTimeAggregate,
    type ParsedData,
} from "./types";
import { makeDateWindow } from "./dateWindow";
import { aggregateOrgs, countBeneficiaries } from "./aggregateOrgs";
import { aggregateRecords } from "./aggregateRecords";
import { buildOrgRankings } from "./buildOrgRankings";
import { buildTimeSeries } from "./buildTimeSeries";
import { buildTotals } from "./buildTotals";

// 기존 타입 export 하위 호환성 유지
export type { DashboardSourceDocument, AllTimeAggregate, ParsedData };

export function buildDashboardStats(
    parsed: ParsedData,
    orgFilterId: string | null,
    startTime: number,
) {
    // "지금"은 여기서 한 번만 읽는다 — 단계마다 읽으면 자정 직전에 서로 다른 날을 본다.
    const win = makeDateWindow();

    const orgs = aggregateOrgs(parsed, orgFilterId);
    const records = aggregateRecords(parsed, orgFilterId, orgs.approvedOrgMap, win);
    countBeneficiaries(parsed, orgFilterId, orgs.approvedOrgMap);

    const rankings = buildOrgRankings(orgs.approvedOrgMap);

    return {
        dashboardStats: buildTotals(parsed, orgFilterId, orgs, records, rankings, win, startTime),
        dashboardTimeSeries: buildTimeSeries(
            parsed, orgFilterId, records, orgs.allOrgList, orgs.orgHasEmployee, win,
        ),
        dashboardOrgRankings: {
            schemaVersion: 2,
            ...rankings.rankings,
            lastUpdatedAt: new Date().toISOString(),
        },
        allTimeAggregate: {
            totalActivityMinutes: records.totalActivityMinutes,
            totalRecords: records.totalRecords,
            perOrg: Object.fromEntries(
                rankings.rankings.topOrgs.map((org) => [org.id, {
                    records: org.records,
                    activityMinutes: org.activityMinutes,
                    lastRecordDate: org.lastRecordDate,
                    totalDuration: org.totalDuration,
                    durationCount: org.durationCount,
                }]),
            ),
            orgActiveMonths: Object.fromEntries(
                [...records.orgActiveMonths].map(([oid, months]) => [oid, [...months]]),
            ),
        } satisfies AllTimeAggregate,
    };
}
