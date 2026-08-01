const writes = new Map<string, Record<string, unknown>>();

const snapshot = (docs: { id: string; data: Record<string, unknown> }[]) => ({
    docs: docs.map(({ id, data }) => ({ id, data: () => data })),
});

const activityRecords = {
    get: jest.fn(),
    where: jest.fn(),
    count: jest.fn(),
};

const mockDb = {
    collection: jest.fn((name: string) => {
        if (name === "activityRecords") return activityRecords;
        if (name === "organizations") {
            return {
                get: jest.fn().mockResolvedValue(snapshot([{
                    id: "org-1",
                    data: {
                        name: "테스트 기관",
                        status: "approved",
                        createdAt: "2026-05-01T00:00:00.000Z",
                        approvedAt: "2026-05-01T00:00:00.000Z",
                    },
                }])),
            };
        }
        if (name === "orgApplications") {
            return {
                where: jest.fn().mockReturnValue({
                    count: jest.fn().mockReturnValue({
                        get: jest.fn().mockResolvedValue({
                            data: () => ({ count: 0 }),
                        }),
                    }),
                }),
            };
        }
        return {
            get: jest.fn().mockResolvedValue(snapshot([])),
        };
    }),
    doc: jest.fn((path: string) => ({ path })),
    batch: jest.fn(() => ({
        set: (
            ref: { path: string },
            data: Record<string, unknown>,
        ) => writes.set(ref.path, data),
        commit: jest.fn().mockResolvedValue(undefined),
    })),
};

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => mockDb,
}));

import { computeAllDashboardStats } from "../caching/computeDashboardStats";

describe("computeAllDashboardStats", () => {
    beforeEach(() => {
        jest.useFakeTimers().setSystemTime(
            new Date("2026-07-30T12:00:00+09:00"),
        );
        writes.clear();
        jest.clearAllMocks();
        activityRecords.get.mockResolvedValue(snapshot([{
            id: "record-prev-month",
            data: {
                orgId: "org-1",
                createdBy: "employee-1",
                date: "2026-06-01",
                startTime: "09:00",
                endTime: "10:00",
            },
        }]));
        activityRecords.where.mockReturnValue({
            get: jest.fn().mockResolvedValue(snapshot([])),
        });
        activityRecords.count.mockReturnValue({
            get: jest.fn().mockResolvedValue({
                data: () => ({ count: 1 }),
            }),
        });
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it("30일보다 오래된 전월 기록도 전체·기관 활동시간과 전월 지표에 포함한다", async () => {
        await computeAllDashboardStats();

        expect(writes.get("system/dashboardStats")).toMatchObject({
            totalRecords: 1,
            totalActivityMinutes: 60,
            monthlyStats: {
                prevRecords: 1,
                prevActivityMinutes: 60,
            },
        });
        expect(writes.get("system/dashboardStats_org-1")).toMatchObject({
            totalRecords: 1,
            totalActivityMinutes: 60,
        });
    });
});
