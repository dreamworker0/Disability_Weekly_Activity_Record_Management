/**
 * auditReviewReminder — 지난달 접속기록 점검을 남기지 않은 기관에만, 활성 관리자에게만 알린다.
 *
 * 잘못되면 두 방향으로 나쁘다: 점검한 기관에 계속 독촉(소음 → 알림을 무시하게 됨)하거나,
 * 점검 안 한 기관을 놓친다(의무 공백). 그 경계를 고정한다.
 */
type Docs = { id: string; data: Record<string, unknown> }[];

const state: {
    orgs: Docs;
    reviews: Record<string, number>;
    logCounts: Record<string, number>;
    admins: Record<string, Docs>;
} = { orgs: [], reviews: {}, logCounts: {}, admins: {} };

function query(path: string) {
    const wheres: unknown[][] = [];
    const q: Record<string, unknown> = {
        where: (...a: unknown[]) => { wheres.push(a); return q; },
        select: () => q,
        limit: () => q,
        count: () => ({ get: async () => ({ data: () => ({ count: state.logCounts[path.split("/")[1]] ?? 0 }) }) }),
        get: async () => {
            if (path === "organizations") return { size: state.orgs.length, docs: state.orgs.map(o => ({ id: o.id, data: () => o.data })) };
            if (path.endsWith("/auditReviews")) {
                const n = state.reviews[path.split("/")[1]] ?? 0;
                return { empty: n === 0 };
            }
            if (path === "users") {
                const orgId = wheres.find(w => w[0] === "organizationId")?.[2] as string;
                return { docs: (state.admins[orgId] ?? []).map(a => ({ id: a.id, data: () => a.data })) };
            }
            throw new Error(`unexpected ${path}`);
        },
    };
    return q;
}

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({ collection: (p: string) => query(p) }),
}));
jest.mock("firebase-functions/v2/scheduler", () => ({ onSchedule: (_o: unknown, h: unknown) => h }));
jest.mock("../utils/helpers", () => ({ log: jest.fn() }));
const mockInApp = jest.fn().mockResolvedValue(undefined);
const mockPush = jest.fn().mockResolvedValue(undefined);
jest.mock("../utils/sendNotification", () => ({
    createInAppNotification: (...a: unknown[]) => mockInApp(...a),
    sendPushToUser: (...a: unknown[]) => mockPush(...a),
}));

import { runAuditReviewReminder, isActiveAdmin, formatYearMonthKo, kstDayOfMonth } from "../scheduler/auditReviewReminder";

// 2026-10-01 00:05 KST == 2026-09-30T15:05Z
const OCT_1 = new Date("2026-09-30T15:05:00.000Z");

beforeEach(() => {
    jest.clearAllMocks();
    state.orgs = [{ id: "o1", data: {} }, { id: "o2", data: {} }, { id: "o3", data: {} }];
    state.reviews = { o2: 1 };                 // o2 는 이미 9월 점검을 남겼다
    state.logCounts = { o1: 120, o2: 80, o3: 0 }; // o3 는 9월 기록이 없다
    state.admins = {
        o1: [
            { id: "a1", data: { role: "admin", status: "active" } },
            { id: "a2", data: { role: "admin", status: "inactive" } },
        ],
        o2: [{ id: "b1", data: { role: "admin" } }],
        o3: [{ id: "c1", data: { role: "admin" } }],
    };
});

describe("runAuditReviewReminder", () => {
    it("알림일(1·8일)이 아니면 아무것도 읽지 않고 끝난다", async () => {
        const r = await runAuditReviewReminder(new Date("2026-10-02T03:00:00.000Z")); // KST 10/2
        expect(r.skipped).toBeTruthy();
        expect(mockInApp).not.toHaveBeenCalled();
    });

    it("점검을 안 남긴 기관의 활성 관리자에게만 앱 내 알림 + 푸시를 보낸다", async () => {
        const r = await runAuditReviewReminder(OCT_1);
        expect(r).toMatchObject({ yearMonth: "2026-09", orgsChecked: 3, orgsReminded: 1, adminsNotified: 1 });
        expect(mockInApp).toHaveBeenCalledTimes(1);
        expect(mockInApp.mock.calls[0][0]).toBe("a1");
        expect(mockInApp.mock.calls[0][1]).toBe("audit_review_reminder");
        expect(mockInApp.mock.calls[0][2]).toContain("2026년 9월");
        expect(mockInApp.mock.calls[0][4]).toBe("o1"); // organizationId
        expect(mockPush).toHaveBeenCalledWith("a1", expect.objectContaining({ title: expect.stringContaining("9월") }), expect.objectContaining({ link: expect.any(String) }));
    });

    it("8일 재알림도 같은 기준이다 — 그새 점검했으면 보내지 않는다", async () => {
        state.reviews.o1 = 1;
        const r = await runAuditReviewReminder(new Date("2026-10-07T15:05:00.000Z")); // KST 10/8
        expect(r.orgsReminded).toBe(0);
        expect(mockInApp).not.toHaveBeenCalled();
    });

    it("1월 1일엔 전년 12월을 본다", async () => {
        const r = await runAuditReviewReminder(new Date("2026-12-31T15:05:00.000Z")); // KST 2027-01-01
        expect(r.yearMonth).toBe("2026-12");
    });
});

describe("보조 함수", () => {
    it("활성 관리자 판정", () => {
        expect(isActiveAdmin({ role: "admin" })).toBe(true);
        expect(isActiveAdmin({ role: "employee" })).toBe(false);
        expect(isActiveAdmin({ role: "admin", isActive: false })).toBe(false);
        expect(isActiveAdmin({ role: "admin", status: "inactive" })).toBe(false);
        // 실제로 접근을 회수하는 상태값 — 예전에는 이 둘을 거르지 않아 비활성·퇴사 관리자에게도 알림이 갔다
        expect(isActiveAdmin({ role: "admin", status: "disabled" })).toBe(false);
        expect(isActiveAdmin({ role: "admin", status: "resigned" })).toBe(false);
        expect(isActiveAdmin({ role: "admin", status: "pending" })).toBe(false);
        expect(isActiveAdmin({ role: "admin", status: "active" })).toBe(true);
    });
    it("월 표기·KST 일자", () => {
        expect(formatYearMonthKo("2026-09")).toBe("2026년 9월");
        expect(kstDayOfMonth(OCT_1)).toBe(1);
    });
});
