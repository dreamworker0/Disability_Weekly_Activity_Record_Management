import { buildDashboardStats, ParsedData } from "../caching/dashboard/builder";

/**
 * `buildDashboardStats` 를 파일 여러 개로 쪼개기 **전에** 출력 전체를 통째로 고정한다.
 *
 * 이 함수는 superAdmin 대시보드의 모든 숫자를 만든다. 464줄 한 덩어리라 쪼개는 값이
 * 크지만, 쪼개다 한 필드만 빠지거나 순서가 바뀌어도 **아무것도 터지지 않고 화면의
 * 숫자만 조용히 달라진다.** 스냅샷은 그 조용함을 깨는 장치다.
 *
 * 스냅샷이 깨지면 먼저 물을 것: **의도한 변경인가?** 아니라면 리팩터가 값을 바꾼 것이다.
 *
 * 시각에 의존하는 필드(`lastUpdatedAt`, `computeDurationMs`)는 직렬화 전에 걷어낸다 —
 * 가짜 타이머를 써도 `computeDurationMs` 는 실제 경과에 따라 흔들린다.
 */

/** 시각 의존 필드를 재귀적으로 제거해 스냅샷을 결정적으로 만든다. */
function stripVolatile(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(stripVolatile);
    if (value && typeof value === "object") {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
            if (k === "lastUpdatedAt" || k === "computeDurationMs") continue;
            out[k] = stripVolatile(v);
        }
        return out;
    }
    return value;
}

/**
 * 한 기관만 있는 최소 입력이 아니라, 갈래를 골고루 밟는 입력을 쓴다:
 * 승인/탈퇴/삭제 기관, admin·employee, 이번달·전월·30일 밖 기록, 자정을 넘는 역순
 * 기록(대시보드만 1440분을 더하는 그 경로), 이용자, 청구 스냅샷.
 */
function makeParsed(): ParsedData {
    const records = [
        // 이번 달, 30일 창 안
        { id: "r1", orgId: "org-a", createdBy: "u-emp-a", date: "2026-07-30", startTime: "09:00", endTime: "11:30" },
        { id: "r2", orgId: "org-a", createdBy: "u-emp-a", date: "2026-07-30", startTime: "13:00", endTime: "14:00" },
        { id: "r3", orgId: "org-a", createdBy: "u-emp-a2", date: "2026-07-15", startTime: "10:00", endTime: "12:00" },
        { id: "r4", orgId: "org-b", createdBy: "u-emp-b", date: "2026-07-29", startTime: "14:00", endTime: "17:00" },
        // 역순 시각 기록 — 2026-09-05 이전에는 이 경로만 1440 을 더해 240분으로 잡혔다.
        // 지금은 0 이다(ADR-0019). 전체 합계가 945 → 705 로 줄어든 것이 그 차이다.
        { id: "r5", orgId: "org-b", createdBy: "u-emp-b", date: "2026-07-28", startTime: "22:00", endTime: "02:00" },
        // 전월
        { id: "r6", orgId: "org-a", createdBy: "u-emp-a", date: "2026-06-10", startTime: "09:00", endTime: "10:00" },
        { id: "r7", orgId: "org-b", createdBy: "u-emp-b", date: "2026-06-11", startTime: "09:00", endTime: "09:45" },
        // 30일 창 밖(전전월)
        { id: "r8", orgId: "org-a", createdBy: "u-emp-a", date: "2026-05-01", startTime: "15:00", endTime: "15:30" },
        // 시각이 망가진 기록 — duration 0 으로 떨어져야 한다
        { id: "r9", orgId: "org-a", createdBy: "u-emp-a", date: "2026-07-20", startTime: "안녕", endTime: "" },
        // 기관 없는 고아 기록
        { id: "r10", createdBy: "u-emp-a", date: "2026-07-21", startTime: "09:00", endTime: "10:00" },
    ];

    return {
        orgs: [
            {
                id: "org-a", name: "가 복지관", status: "approved",
                address: "서울시 어딘가", lat: 37.5, lng: 127.0,
                createdAt: "2026-01-05T00:00:00.000Z",
                approvedAt: "2026-01-10T00:00:00.000Z",
                timeToFirstEmployeeDays: 3,
            },
            {
                id: "org-b", name: "나 센터", status: "approved",
                createdAt: "2026-03-01T00:00:00.000Z",
                approvedAt: "2026-03-04T00:00:00.000Z",
                timeToFirstEmployeeDays: 21,
            },
            {
                id: "org-c", name: "다 기관", status: "withdrawn",
                createdAt: "2026-02-01T00:00:00.000Z",
                approvedAt: "2026-02-02T00:00:00.000Z",
                withdrawalReason: "이용자 감소",
            },
            {
                id: "org-d", name: "라 기관", status: "approved",
                createdAt: "2026-06-01T00:00:00.000Z",
                approvedAt: "2026-06-02T00:00:00.000Z",
                deletedAt: "2026-07-01T00:00:00.000Z",
            },
            // 미승인 — approvedAt 없음
            { id: "org-e", name: "마 기관", status: "pending", createdAt: "2026-07-20T00:00:00.000Z" },
        ],
        users: [
            { id: "u-adm-a", organizationId: "org-a", role: "admin", theme: "dark", welcomeDismissed: true },
            { id: "u-emp-a", organizationId: "org-a", role: "employee", theme: "light", welcomeDismissed: true },
            { id: "u-emp-a2", organizationId: "org-a", role: "employee" },
            { id: "u-adm-b", organizationId: "org-b", role: "admin", theme: "dark" },
            { id: "u-emp-b", organizationId: "org-b", role: "employee", welcomeDismissed: false },
            { id: "u-adm-c", organizationId: "org-c", role: "admin" },
        ],
        records,
        beneficiaries: [
            { id: "b1", orgId: "org-a" },
            { id: "b2", orgId: "org-a" },
            { id: "b3", orgId: "org-b" },
            { id: "b4" },
        ],
        pendingAppsCount: 2,
        totalRecordsCount: records.length,
        billingSnapshots: [
            { id: "org-a_2026-06", orgId: "org-a", billingMonth: "2026-06", beneficiaryCount: 2, amount: 20000 },
            { id: "org-a_2026-07", orgId: "org-a", billingMonth: "2026-07", beneficiaryCount: 3, amount: 30000 },
        ],
    } as ParsedData;
}

describe("buildDashboardStats — 출력 전체 스냅샷 (리팩터 안전망)", () => {
    beforeEach(() => {
        jest.useFakeTimers().setSystemTime(new Date("2026-07-30T12:00:00+09:00"));
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    it("전체 기관 기준 결과가 그대로 유지된다", () => {
        const result = buildDashboardStats(makeParsed(), null, Date.now());
        expect(stripVolatile(result)).toMatchSnapshot();
    });

    it("기관 하나로 필터한 결과가 그대로 유지된다", () => {
        const result = buildDashboardStats(makeParsed(), "org-a", Date.now());
        expect(stripVolatile(result)).toMatchSnapshot();
    });

    // 전기간 캐시 경로는 기록 순회를 건너뛰고 캐시 값을 그대로 쓴다 —
    // 쪼개다 이 분기를 놓치면 합계만 조용히 틀려진다.
    it("전기간 캐시가 있으면 캐시 값을 쓴다", () => {
        const parsed = makeParsed();
        parsed.allTimeCache = {
            totalActivityMinutes: 99999,
            totalRecords: 12345,
            perOrg: {
                "org-a": { records: 100, activityMinutes: 6000, lastRecordDate: "2026-07-30T00:00:00.000Z", totalDuration: 6000, durationCount: 100 },
                "org-b": { records: 50, activityMinutes: 3000, lastRecordDate: "2026-07-29T00:00:00.000Z", totalDuration: 3000, durationCount: 50 },
            },
            orgActiveMonths: { "org-a": ["2026-06", "2026-07"], "org-b": ["2026-07"] },
        };
        const result = buildDashboardStats(parsed, null, Date.now());
        expect(stripVolatile(result)).toMatchSnapshot();
    });

    it("빈 입력에서도 터지지 않는다", () => {
        const empty: ParsedData = {
            orgs: [], users: [], records: [], beneficiaries: [],
            pendingAppsCount: 0, totalRecordsCount: 0,
        } as ParsedData;
        expect(stripVolatile(buildDashboardStats(empty, null, Date.now()))).toMatchSnapshot();
    });
});
