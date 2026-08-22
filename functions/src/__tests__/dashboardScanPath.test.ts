/**
 * computeAllDashboardStats 의 **경로 선택** 테스트 (ADR-0007 안 A).
 *
 * 동등성(수치가 같은가)은 dashboardAllTimeCache.test.ts 가 본다. 여기서 보는 것은
 * 절감이 실제로 일어나는가 — 즉 **캐시가 신선하면 활동기록을 풀스캔하지 않는가** 다.
 * 이게 깨지면 수치는 맞는데 요금만 그대로인, 눈에 안 보이는 회귀가 된다.
 */
const snapshot = (docs: { id: string; data: Record<string, unknown> }[]) => ({
    docs: docs.map(({ id, data }) => ({ id, data: () => data })),
});

/** 활동기록 컬렉션 접근 방식을 기록한다. */
const recordCalls = { fullScan: 0, byDate: 0, byCreatedAt: 0 };

const activityRecords = {
    get: jest.fn(() => { recordCalls.fullScan++; return Promise.resolve(snapshot([])); }),
    where: jest.fn((field: string) => ({
        get: jest.fn(() => {
            if (field === "date") recordCalls.byDate++;
            if (field === "createdAt") recordCalls.byCreatedAt++;
            return Promise.resolve(snapshot([]));
        }),
    })),
};

/** system/dashboardAllTime 이 돌려줄 내용. 각 테스트가 갈아끼운다. */
let allTimeDoc: { exists: boolean; data: () => unknown } = { exists: false, data: () => undefined };
const allTimeSet = jest.fn().mockResolvedValue(undefined);

const mockDb = {
    collection: jest.fn((name: string) => {
        if (name === "activityRecords") return activityRecords;
        if (name === "orgApplications") {
            return {
                where: () => ({ count: () => ({ get: () => Promise.resolve({ data: () => ({ count: 0 }) }) }) }),
            };
        }
        return { get: jest.fn().mockResolvedValue(snapshot([])) };
    }),
    doc: jest.fn((path: string) => ({
        path,
        get: jest.fn(() => Promise.resolve(
            path === "system/dashboardAllTime" ? allTimeDoc : { exists: false, data: () => undefined }
        )),
        set: path === "system/dashboardAllTime" ? allTimeSet : jest.fn().mockResolvedValue(undefined),
    })),
    batch: jest.fn(() => ({ set: jest.fn(), commit: jest.fn().mockResolvedValue(undefined) })),
};

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => mockDb,
    Timestamp: { fromDate: (d: Date) => ({ _ts: d.getTime() }) },
}));

import { computeAllDashboardStats } from "../caching/computeDashboardStats";

/** 유효한 모양의 캐시 — 검증을 통과해야 증분 경로를 탄다. */
function validAggregate() {
    return { totalActivityMinutes: 1234, totalRecords: 99, perOrg: {}, orgActiveMonths: {} };
}

describe("활동기록 조회 경로 선택", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        recordCalls.fullScan = 0; recordCalls.byDate = 0; recordCalls.byCreatedAt = 0;
    });

    it("캐시가 없으면 풀스캔하고, 계산한 집계를 캐시에 남긴다", async () => {
        allTimeDoc = { exists: false, data: () => undefined };
        await computeAllDashboardStats();

        expect(recordCalls.fullScan).toBe(1);
        expect(recordCalls.byDate).toBe(0);
        expect(allTimeSet).toHaveBeenCalledWith(
            expect.objectContaining({ computedAt: expect.any(Number), aggregate: expect.any(Object) })
        );
    });

    it("캐시가 신선하면 풀스캔하지 않고 최근 창 두 쿼리만 쓴다", async () => {
        allTimeDoc = {
            exists: true,
            data: () => ({ computedAt: Date.now() - 60_000, aggregate: validAggregate() }),
        };
        await computeAllDashboardStats();

        expect(recordCalls.fullScan).toBe(0);      // ← 절감의 본체
        expect(recordCalls.byDate).toBe(1);
        expect(recordCalls.byCreatedAt).toBe(1);   // ← 필드 불일치 방어(합집합)
    });

    it("증분 실행은 캐시를 다시 쓰지 않는다 (computedAt 이 갱신되면 풀스캔이 영원히 안 온다)", async () => {
        allTimeDoc = {
            exists: true,
            data: () => ({ computedAt: Date.now() - 60_000, aggregate: validAggregate() }),
        };
        await computeAllDashboardStats();
        expect(allTimeSet).not.toHaveBeenCalled();
    });

    it("캐시가 20시간을 넘으면 다시 풀스캔한다", async () => {
        allTimeDoc = {
            exists: true,
            data: () => ({ computedAt: Date.now() - 21 * 60 * 60 * 1000, aggregate: validAggregate() }),
        };
        await computeAllDashboardStats();
        expect(recordCalls.fullScan).toBe(1);
    });

    it("모양이 어긋난 캐시는 믿지 않고 풀스캔한다", async () => {
        // 조용히 틀린 대시보드보다 한 번 더 읽는 편이 낫다.
        allTimeDoc = {
            exists: true,
            data: () => ({ computedAt: Date.now(), aggregate: { totalActivityMinutes: "이상함" } }),
        };
        await computeAllDashboardStats();
        expect(recordCalls.fullScan).toBe(1);
    });

    it("computedAt 이 없는 캐시도 믿지 않는다", async () => {
        allTimeDoc = { exists: true, data: () => ({ aggregate: validAggregate() }) };
        await computeAllDashboardStats();
        expect(recordCalls.fullScan).toBe(1);
    });
});
