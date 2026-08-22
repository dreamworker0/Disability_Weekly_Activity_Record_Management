/**
 * ADR-0007 안 A — 전체 기간 집계 캐시의 **동등성(parity)** 테스트.
 *
 * 이 최적화의 위험은 성능이 아니라 정확성이다. 증분 실행은 활동기록의 최근 창만 읽으므로,
 * 전체 기간 값(총 활동시간·기관 랭킹·평균 활동시간·마지막 기록일·코호트 리텐션)을 캐시에서
 * 되돌려 넣는 데 실패하면 대시보드가 **조용히** 틀린 숫자를 보여준다(화면은 옛 값이든 틀린
 * 값이든 똑같이 잘 렌더된다).
 *
 * 그래서 여기서 고정하는 것은 한 문장이다 —
 * **"풀스캔 결과 == (풀스캔에서 뽑은 캐시 + 최근 창 부분집합) 결과"**.
 */
import { buildDashboardStats, ParsedData } from "../caching/dashboard/builder";

const NOW = new Date("2026-07-30T12:00:00+09:00");

/** 오래된 기록(전체 기간에만 잡힘) + 최근 기록(창에도 잡힘) 을 섞은 픽스처. */
function makeRecords() {
    return [
        // ── 창 밖(2년 전) — 전체 기간 집계에만 들어간다
        { id: "old-1", orgId: "org-1", createdBy: "emp-1", date: "2024-03-04", startTime: "09:00", endTime: "12:00" },
        { id: "old-2", orgId: "org-1", createdBy: "emp-2", date: "2024-05-06", startTime: "10:00", endTime: "11:30" },
        { id: "old-3", orgId: "org-2", createdBy: "emp-3", date: "2024-08-07", startTime: "13:00", endTime: "17:00" },
        { id: "old-4", orgId: "org-2", createdBy: "emp-3", date: "2025-01-08", startTime: "09:30", endTime: "10:00" },
        // ── 전월(2026-06) — 창 안
        { id: "prev-1", orgId: "org-1", createdBy: "emp-1", date: "2026-06-02", startTime: "09:00", endTime: "11:00" },
        { id: "prev-2", orgId: "org-2", createdBy: "emp-3", date: "2026-06-15", startTime: "14:00", endTime: "15:30" },
        // ── 당월(2026-07) — 창 안
        { id: "cur-1", orgId: "org-1", createdBy: "emp-1", date: "2026-07-30", startTime: "09:00", endTime: "11:30" },
        { id: "cur-2", orgId: "org-1", createdBy: "emp-2", date: "2026-07-29", startTime: "13:00", endTime: "14:00" },
        { id: "cur-3", orgId: "org-2", createdBy: "emp-3", date: "2026-07-28", startTime: "10:00", endTime: "16:00" },
        // 시간 계산이 안 되는 기록도 섞는다(duration 0 경로)
        { id: "cur-4", orgId: "org-2", createdBy: "emp-3", date: "2026-07-27" },
    ];
}

function makeParsed(records: ReturnType<typeof makeRecords>): ParsedData {
    return {
        orgs: [
            { id: "org-1", name: "가 기관", status: "approved", approvedAt: new Date("2024-01-01"), createdAt: new Date("2023-12-01") },
            { id: "org-2", name: "나 기관", status: "approved", approvedAt: new Date("2024-02-01"), createdAt: new Date("2024-01-15") },
        ],
        users: [
            { id: "emp-1", organizationId: "org-1", role: "employee" },
            { id: "emp-2", organizationId: "org-1", role: "admin" },
            { id: "emp-3", organizationId: "org-2", role: "employee" },
        ],
        records,
        beneficiaries: [
            { id: "ben-1", orgId: "org-1" },
            { id: "ben-2", orgId: "org-2" },
        ],
        totalRecordsCount: records.length,
        pendingAppsCount: 0,
    };
}

/** 90일 창 — 프로덕션 RECENT_WINDOW_DAYS 와 같은 폭. */
function recentOnly(records: ReturnType<typeof makeRecords>) {
    const cutoff = new Date(NOW.getTime() - 90 * 24 * 60 * 60 * 1000)
        .toISOString().slice(0, 10);
    return records.filter((r) => r.date >= cutoff);
}

describe("전체 기간 집계 캐시 — 풀스캔과 증분의 결과가 같다", () => {
    beforeEach(() => { jest.useFakeTimers().setSystemTime(NOW); });
    afterEach(() => { jest.useRealTimers(); });

    /** 풀스캔 1회 → 그 캐시로 증분 1회. 두 결과를 함께 돌려준다. */
    function runBoth() {
        const all = makeRecords();
        const full = buildDashboardStats(makeParsed(all), null, NOW.getTime());

        const recent = recentOnly(all);
        const incremental = buildDashboardStats(
            { ...makeParsed(recent), totalRecordsCount: undefined, allTimeCache: full.allTimeAggregate },
            null,
            NOW.getTime(),
        );
        return { full, incremental, allCount: all.length, recentCount: recent.length };
    }

    it("픽스처가 실제로 창 밖 기록을 갖고 있다 (테스트가 무의미해지지 않도록)", () => {
        const { allCount, recentCount } = runBoth();
        expect(recentCount).toBeLessThan(allCount);
        expect(allCount - recentCount).toBe(4); // old-1~4
    });

    it("전체 활동시간과 전체 기록 수가 일치한다", () => {
        const { full, incremental } = runBoth();
        expect(incremental.dashboardStats.totalActivityMinutes)
            .toBe(full.dashboardStats.totalActivityMinutes);
        expect(incremental.dashboardStats.totalRecords).toBe(full.dashboardStats.totalRecords);
        // 창만 셌다면 4건이 빠져 값이 작아진다 — 캐시가 실제로 쓰였는지 확인.
        expect(incremental.dashboardStats.totalRecords).toBe(10);
    });

    it("기관 랭킹(topOrgs)이 기관별 전체 기간 값까지 일치한다", () => {
        const { full, incremental } = runBoth();
        expect(incremental.dashboardOrgRankings.topOrgs)
            .toEqual(full.dashboardOrgRankings.topOrgs);
    });

    it("기관별 평균 활동시간(orgAvgDuration)이 일치한다", () => {
        const { full, incremental } = runBoth();
        expect(incremental.dashboardOrgRankings.orgAvgDuration)
            .toEqual(full.dashboardOrgRankings.orgAvgDuration);
    });

    it("코호트 리텐션이 일치한다 (창 밖 달까지 살아 있다)", () => {
        const { full, incremental } = runBoth();
        expect(incremental.dashboardTimeSeries.cohortRetention)
            .toEqual(full.dashboardTimeSeries.cohortRetention);
    });

    it("창 지표(당월·전월·30일 시계열·시간대)도 일치한다", () => {
        const { full, incremental } = runBoth();
        expect(incremental.dashboardStats.monthlyStats).toEqual(full.dashboardStats.monthlyStats);
        expect(incremental.dashboardStats.weeklyActiveRate).toEqual(full.dashboardStats.weeklyActiveRate);
        expect(incremental.dashboardTimeSeries.dailyRecordStats).toEqual(full.dashboardTimeSeries.dailyRecordStats);
        expect(incremental.dashboardTimeSeries.hourlyStats).toEqual(full.dashboardTimeSeries.hourlyStats);
        expect(incremental.dashboardTimeSeries.heatmapData).toEqual(full.dashboardTimeSeries.heatmapData);
    });

    it("깔때기(funnelData)와 온보딩 지표가 일치한다", () => {
        const { full, incremental } = runBoth();
        expect(incremental.dashboardOrgRankings.funnelData).toEqual(full.dashboardOrgRankings.funnelData);
        expect(incremental.dashboardStats.onboardingStats).toEqual(full.dashboardStats.onboardingStats);
    });

    it("캐시를 왕복시켜도 집계가 변형되지 않는다 (무손실)", () => {
        const { full, incremental } = runBoth();
        expect(incremental.allTimeAggregate).toEqual(full.allTimeAggregate);
    });
});

describe("캐시가 없으면 종전과 같이 전부 계산한다", () => {
    beforeEach(() => { jest.useFakeTimers().setSystemTime(NOW); });
    afterEach(() => { jest.useRealTimers(); });

    it("allTimeCache 미지정 시 records 를 전체로 본다", () => {
        const all = makeRecords();
        const out = buildDashboardStats(makeParsed(all), null, NOW.getTime());
        expect(out.dashboardStats.totalRecords).toBe(all.length);
        expect(out.allTimeAggregate.perOrg["org-1"].records).toBe(5);
        expect(out.allTimeAggregate.perOrg["org-2"].records).toBe(5);
    });
});

describe("캐시 이후 기관 구성이 바뀐 경우", () => {
    beforeEach(() => { jest.useFakeTimers().setSystemTime(NOW); });
    afterEach(() => { jest.useRealTimers(); });

    it("캐시에만 있고 지금은 승인 기관이 아닌 기관은 조용히 무시한다", () => {
        const all = makeRecords();
        const full = buildDashboardStats(makeParsed(all), null, NOW.getTime());

        // org-2 가 탈퇴한 상태로 증분 실행
        const parsed = makeParsed(recentOnly(all));
        parsed.orgs = parsed.orgs.filter((o) => o.id !== "org-2");
        const out = buildDashboardStats(
            { ...parsed, totalRecordsCount: undefined, allTimeCache: full.allTimeAggregate },
            null,
            NOW.getTime(),
        );

        // 없는 기관을 되살리지 않는다 — 랭킹에 org-2 가 나타나면 안 된다.
        expect(out.dashboardOrgRankings.topOrgs.map((o) => o.id)).toEqual(["org-1"]);
        // org-1 의 전체 기간 값은 그대로 살아 있다.
        expect(out.dashboardOrgRankings.topOrgs[0].records)
            .toBe(full.dashboardOrgRankings.topOrgs.find((o) => o.id === "org-1")!.records);
    });
});

/**
 * 기관별(orgFilterId) 호출의 동등성 — **이 구멍으로 버그가 지나갔다.**
 *
 * 위 동등성 테스트는 전부 `orgFilterId = null`(전역) 이었다. 그래서 캐시를 쓸 때 기관별
 * 호출에 **전역 합계**가 들어가는 것을 잡지 못했다. 기관별 통계는
 * `system/dashboardStats_{orgId}` 로 저장되어 superAdmin 의 기관 필터 화면이 읽으므로,
 * 어긋나면 한 기관을 골라 봤는데 전체 기관 누적치가 나온다.
 *
 * 전역 케이스와 같은 문장을 기관별로도 못 박는다 —
 * **"풀스캔(기관별) == 캐시 + 최근 창(기관별)"**.
 */
describe("기관별 호출도 풀스캔과 결과가 같다", () => {
    beforeEach(() => { jest.useFakeTimers().setSystemTime(NOW); });
    afterEach(() => { jest.useRealTimers(); });

    /** 한 기관에 대해 풀스캔 1회 → 그 캐시로 증분 1회. */
    function runBothForOrg(orgId: string) {
        const all = makeRecords();
        // 전역 풀스캔으로 캐시를 만든다 (프로덕션과 같은 순서)
        const globalFull = buildDashboardStats(makeParsed(all), null, NOW.getTime());

        // 풀스캔 경로의 기관별 호출: 그 기관 기록만 넘기고 count 도 그 기관 것
        const orgRecords = all.filter((r) => r.orgId === orgId);
        const full = buildDashboardStats(
            { ...makeParsed(orgRecords), totalRecordsCount: orgRecords.length },
            orgId,
            NOW.getTime(),
        );

        // 증분 경로의 기관별 호출: 창 부분집합 + 캐시, count 는 캐시가 진실
        const recentOrgRecords = recentOnly(all).filter((r) => r.orgId === orgId);
        const incremental = buildDashboardStats(
            {
                ...makeParsed(recentOrgRecords),
                totalRecordsCount: undefined,
                allTimeCache: globalFull.allTimeAggregate,
            },
            orgId,
            NOW.getTime(),
        );
        return { full, incremental, orgRecordCount: orgRecords.length };
    }

    it.each(["org-1", "org-2"])("%s — 전체 활동시간이 그 기관 몫과 일치한다", (orgId) => {
        const { full, incremental } = runBothForOrg(orgId);
        expect(incremental.dashboardStats.totalActivityMinutes)
            .toBe(full.dashboardStats.totalActivityMinutes);
    });

    it.each(["org-1", "org-2"])("%s — 전체 기록 수가 그 기관 몫과 일치한다", (orgId) => {
        const { full, incremental, orgRecordCount } = runBothForOrg(orgId);
        expect(incremental.dashboardStats.totalRecords).toBe(full.dashboardStats.totalRecords);
        // 전역 합계(10)가 새어 들어오지 않았는지 못 박는다.
        expect(incremental.dashboardStats.totalRecords).toBe(orgRecordCount);
    });

    it("기관별 값이 전역 합계와 실제로 다르다 (테스트가 무의미해지지 않도록)", () => {
        const all = makeRecords();
        const globalFull = buildDashboardStats(makeParsed(all), null, NOW.getTime());
        const { incremental } = runBothForOrg("org-1");
        expect(incremental.dashboardStats.totalRecords)
            .not.toBe(globalFull.dashboardStats.totalRecords);
    });

    it("캐시 이후 새로 만들어진 기관은 창 기록으로 센다 (0 으로 죽지 않는다)", () => {
        // 캐시에 항목이 없는 기관은 그 기록이 전부 최근 창 안에 있으므로 순회가 정확하다.
        const all = makeRecords();
        const globalFull = buildDashboardStats(makeParsed(all), null, NOW.getTime());

        const newOrgRecords = [
            { id: "new-1", orgId: "org-new", createdBy: "emp-9", date: "2026-07-25", startTime: "09:00", endTime: "10:00" },
            { id: "new-2", orgId: "org-new", createdBy: "emp-9", date: "2026-07-26", startTime: "09:00", endTime: "11:00" },
        ];
        const parsed = makeParsed(newOrgRecords);
        parsed.orgs = [{ id: "org-new", name: "새 기관", status: "approved", approvedAt: new Date("2026-07-20"), createdAt: new Date("2026-07-20") }];
        parsed.users = [{ id: "emp-9", organizationId: "org-new", role: "employee" }];

        const out = buildDashboardStats(
            { ...parsed, totalRecordsCount: undefined, allTimeCache: globalFull.allTimeAggregate },
            "org-new",
            NOW.getTime(),
        );

        expect(out.dashboardStats.totalRecords).toBe(2);
        expect(out.dashboardStats.totalActivityMinutes).toBe(180); // 60 + 120
    });
});
