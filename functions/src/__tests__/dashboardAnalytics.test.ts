/**
 * 분석 대시보드 지표(코호트 리텐션·청구 추세·탈퇴 사유) 단위 테스트.
 *
 * 세 지표 모두 "이미 읽은 데이터로 계산한다"가 전제다(ADR-0007 — 풀스캔을 더 늘리지 않는다).
 * 코호트는 **아직 오지 않은 달을 분모에서 빼는 것**이 핵심이다. 넣어버리면 최근 코호트가
 * 항상 0% 로 보여 "온보딩이 나빠지고 있다"는 정반대 결론을 준다.
 */
import { buildDashboardStats, ParsedData } from "../caching/dashboard/builder";

/** 2026-07-30 기준으로 고정 — 코호트 경과 개월 판정이 실행 시각에 흔들리면 안 된다. */
const NOW = new Date("2026-07-30T12:00:00+09:00");

function baseParsed(overrides: Partial<ParsedData> = {}): ParsedData {
    return {
        orgs: [],
        users: [],
        records: [],
        beneficiaries: [],
        pendingAppsCount: 0,
        totalRecordsCount: 0,
        ...overrides,
    };
}

const record = (orgId: string, date: string) => ({
    id: `rec-${orgId}-${date}`,
    orgId,
    createdBy: `user-${orgId}`,
    date,
    startTime: "09:00",
    endTime: "10:00",
});

describe("분석 대시보드 지표", () => {
    beforeEach(() => {
        jest.useFakeTimers().setSystemTime(NOW);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    describe("기관 코호트 리텐션", () => {
        it("승인 월별로 묶고 경과 개월마다 활동 기관 비율을 낸다", () => {
            const parsed = baseParsed({
                orgs: [
                    // 2026-05 코호트 2곳: 하나는 계속 활동, 하나는 승인 당월만
                    { id: "org-a", status: "approved", approvedAt: "2026-05-10T00:00:00.000Z", createdAt: "2026-05-01T00:00:00.000Z" },
                    { id: "org-b", status: "approved", approvedAt: "2026-05-20T00:00:00.000Z", createdAt: "2026-05-01T00:00:00.000Z" },
                ],
                records: [
                    record("org-a", "2026-05-15"),
                    record("org-a", "2026-06-15"),
                    record("org-a", "2026-07-15"),
                    record("org-b", "2026-05-25"),
                ],
            });

            const { cohortRetention } = buildDashboardStats(parsed, null, Date.now()).dashboardTimeSeries;
            const may = cohortRetention.cohorts.find((c) => c.cohort === "2026-05");

            expect(may).toBeDefined();
            expect(may?.size).toBe(2);
            expect(may?.rates[0]).toBe(100); // 당월: 둘 다 기록
            expect(may?.rates[1]).toBe(50);  // +1개월: org-a 만
            expect(may?.rates[2]).toBe(50);  // +2개월: org-a 만
        });

        // ⭐ 이 케이스를 놓치면 최근 코호트가 항상 0% 로 보여 추세를 거꾸로 읽는다.
        it("아직 오지 않은 달은 0% 가 아니라 null 로 남긴다", () => {
            const parsed = baseParsed({
                orgs: [
                    { id: "org-new", status: "approved", approvedAt: "2026-07-01T00:00:00.000Z", createdAt: "2026-07-01T00:00:00.000Z" },
                ],
                records: [record("org-new", "2026-07-10")],
            });

            const { cohortRetention } = buildDashboardStats(parsed, null, Date.now()).dashboardTimeSeries;
            const july = cohortRetention.cohorts.find((c) => c.cohort === "2026-07");

            expect(july?.rates[0]).toBe(100); // 당월은 도달했고 활동함
            expect(july?.rates[1]).toBeNull(); // 8월은 아직 오지 않았다
            expect(july?.rates[5]).toBeNull();
        });

        it("기록이 한 건도 없는 코호트는 0% 로 센다 (null 과 구분)", () => {
            const parsed = baseParsed({
                orgs: [
                    { id: "org-idle", status: "approved", approvedAt: "2026-05-01T00:00:00.000Z", createdAt: "2026-05-01T00:00:00.000Z" },
                ],
            });

            const { cohortRetention } = buildDashboardStats(parsed, null, Date.now()).dashboardTimeSeries;
            const may = cohortRetention.cohorts.find((c) => c.cohort === "2026-05");

            expect(may?.rates[0]).toBe(0);
            expect(may?.rates[1]).toBe(0);
        });

        it("미승인 기관은 코호트에 넣지 않는다", () => {
            const parsed = baseParsed({
                orgs: [
                    { id: "org-pending", status: "pending", createdAt: "2026-05-01T00:00:00.000Z" },
                    { id: "org-rejected", status: "rejected", approvedAt: "2026-05-01T00:00:00.000Z", createdAt: "2026-05-01T00:00:00.000Z" },
                ],
            });

            const { cohortRetention } = buildDashboardStats(parsed, null, Date.now()).dashboardTimeSeries;
            expect(cohortRetention.cohorts).toHaveLength(0);
        });
    });

    describe("청구 예정 인원·금액 추세", () => {
        it("청구월별로 기관 수·인원·금액을 합산하고 오름차순으로 준다", () => {
            const parsed = baseParsed({
                billingSnapshots: [
                    { id: "org-a_2026-06", orgId: "org-a", billingMonth: "2026-06", beneficiaryCount: 10, amount: 10000 },
                    { id: "org-b_2026-06", orgId: "org-b", billingMonth: "2026-06", beneficiaryCount: 5, amount: 5000 },
                    { id: "org-a_2026-07", orgId: "org-a", billingMonth: "2026-07", beneficiaryCount: 12, amount: 12000 },
                ],
            });

            const { billingTrend } = buildDashboardStats(parsed, null, Date.now()).dashboardTimeSeries;

            expect(billingTrend).toEqual([
                { month: "2026-06", orgs: 2, beneficiaries: 15, amount: 15000 },
                { month: "2026-07", orgs: 1, beneficiaries: 12, amount: 12000 },
            ]);
        });

        it("기관 필터가 걸리면 그 기관 스냅샷만 합산한다", () => {
            const parsed = baseParsed({
                orgs: [{ id: "org-a", status: "approved", createdAt: "2026-05-01T00:00:00.000Z" }],
                billingSnapshots: [
                    { id: "org-a_2026-07", orgId: "org-a", billingMonth: "2026-07", beneficiaryCount: 12, amount: 12000 },
                    { id: "org-b_2026-07", orgId: "org-b", billingMonth: "2026-07", beneficiaryCount: 30, amount: 30000 },
                ],
            });

            const { billingTrend } = buildDashboardStats(parsed, "org-a", Date.now()).dashboardTimeSeries;

            expect(billingTrend).toEqual([
                { month: "2026-07", orgs: 1, beneficiaries: 12, amount: 12000 },
            ]);
        });

        it("스냅샷이 없으면 빈 배열이다 (화면이 '없음'을 그릴 수 있어야 한다)", () => {
            const { billingTrend } = buildDashboardStats(baseParsed(), null, Date.now()).dashboardTimeSeries;
            expect(billingTrend).toEqual([]);
        });
    });

    describe("탈퇴 사유 분포", () => {
        it("탈퇴 기관만 사유별로 세고 많은 순으로 정렬한다", () => {
            const parsed = baseParsed({
                orgs: [
                    { id: "w1", status: "withdrawn", withdrawalReason: "cost", createdAt: "2026-01-01T00:00:00.000Z" },
                    { id: "w2", status: "withdrawn", withdrawalReason: "cost", createdAt: "2026-01-01T00:00:00.000Z" },
                    { id: "w3", status: "withdrawn", withdrawalReason: "features", createdAt: "2026-01-01T00:00:00.000Z" },
                    { id: "alive", status: "approved", withdrawalReason: "cost", createdAt: "2026-01-01T00:00:00.000Z" },
                ],
            });

            const { withdrawalReasons } = buildDashboardStats(parsed, null, Date.now()).dashboardStats;

            expect(withdrawalReasons).toEqual([
                { reason: "cost", count: 2 },
                { reason: "features", count: 1 },
            ]);
        });

        it("사유가 없는 탈퇴는 unknown 으로 모은다", () => {
            const parsed = baseParsed({
                orgs: [
                    { id: "w1", status: "withdrawn", createdAt: "2026-01-01T00:00:00.000Z" },
                ],
            });

            const { withdrawalReasons } = buildDashboardStats(parsed, null, Date.now()).dashboardStats;
            expect(withdrawalReasons).toEqual([{ reason: "unknown", count: 1 }]);
        });
    });
});
