/**
 * snapshotMonthlyBilling — 매월 1일 기관별 청구 인원 스냅샷 스케줄러 단위 테스트.
 *
 * 이 스냅샷이 그 달 청구액의 유일한 근거다(ADR-0009). 그래서 다음을 고정한다.
 *  - 청구월은 **KST** 로 정한다 — 함수 런타임은 UTC 라 1일 01:00 KST 는 UTC 로 아직 전달 말일이다.
 *  - 승인(approved) 기관만 대상이다.
 *  - 한 기관이 실패해도 나머지는 기록된다(실패분은 createOrder 안전망이 메운다).
 *  - 재실행은 같은 문서를 같은 값으로 덮어쓸 뿐이다(멱등, retryCount 0).
 *  - 스케줄러는 throw 하지 않고 로그만 남긴다.
 *
 * 계산·저장은 실제 `utils/billingSnapshot` 을 거치고 Firestore 만 메모리로 목킹한다.
 */

// ── 목킹: Firestore (메모리 저장소) ─────────────────────────────────────
type Raw = Record<string, unknown>;

const store: {
    orgs: { id: string; status: string }[];
    beneficiaries: { orgId: string; data: Raw }[];
    snapshots: Record<string, Raw>;
    /** 이 기관의 당사자 읽기를 실패시킨다 */
    failReadOrgs: Set<string>;
    /** 이 기관의 스냅샷 쓰기를 실패시킨다 */
    failWriteOrgs: Set<string>;
    /** organizations 조회 자체를 실패시킨다 */
    failOrgsQuery: boolean;
} = {
    orgs: [],
    beneficiaries: [],
    snapshots: {},
    failReadOrgs: new Set(),
    failWriteOrgs: new Set(),
    failOrgsQuery: false,
};

const calls: { orgWheres: unknown[][]; setIds: string[] } = { orgWheres: [], setIds: [] };

/** 동시에 진행 중인 당사자 읽기 수(최댓값을 본다). */
const concurrency = { inFlight: 0, max: 0 };

function organizationsQuery() {
    let statusFilter: unknown;
    const q = {
        where: (...args: unknown[]) => {
            calls.orgWheres.push(args);
            if (args[0] === "status" && args[1] === "==") statusFilter = args[2];
            return q;
        },
        get: async () => {
            if (store.failOrgsQuery) throw new Error("organizations 조회 장애");
            const docs = store.orgs.filter((o) => o.status === statusFilter).map((o) => ({ id: o.id }));
            return { empty: docs.length === 0, docs };
        },
    };
    return q;
}

function beneficiariesQuery() {
    let orgFilter = "";
    const q = {
        where: (field: string, _op: string, value: string) => {
            if (field === "orgId") orgFilter = value;
            return q;
        },
        select: () => q,
        get: async () => {
            concurrency.inFlight += 1;
            concurrency.max = Math.max(concurrency.max, concurrency.inFlight);
            await new Promise((resolve) => setImmediate(resolve));
            concurrency.inFlight -= 1;
            if (store.failReadOrgs.has(orgFilter)) throw new Error(`읽기 장애: ${orgFilter}`);
            return {
                docs: store.beneficiaries.filter((b) => b.orgId === orgFilter).map((b) => ({ data: () => b.data })),
            };
        },
    };
    return q;
}

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: (name: string) => {
            if (name === "organizations") return organizationsQuery();
            if (name === "beneficiaries") return beneficiariesQuery();
            if (name === "billingSnapshots") {
                return {
                    doc: (id: string) => ({
                        set: async (data: Raw) => {
                            const orgId = id.split("_")[0];
                            if (store.failWriteOrgs.has(orgId)) throw new Error(`쓰기 장애: ${orgId}`);
                            calls.setIds.push(id);
                            store.snapshots[id] = data;
                        },
                    }),
                };
            }
            throw new Error(`예상치 못한 컬렉션 접근: ${name}`);
        },
    }),
    FieldValue: { serverTimestamp: () => "SERVER_TS" },
}));

jest.mock("firebase-functions/v2/scheduler", () => ({ onSchedule: (_o: unknown, h: unknown) => h }));

const mockLog = jest.fn();
jest.mock("../utils/helpers", () => ({
    log: (...args: unknown[]) => mockLog(...args),
    wrapHandler: (_n: string, h: unknown) => h,
    ALREADY_REPORTED: { reported: true },
}));

import { snapshotMonthlyBilling } from "../scheduler/snapshotMonthlyBilling";

const run = snapshotMonthlyBilling as unknown as () => Promise<void>;

/** KST(UTC+9) 기준 시각을 epoch ms 로. 실행 환경 타임존에 영향받지 않는다. */
const kst = (year: number, month: number, day: number, hour = 0, minute = 0): number =>
    Date.UTC(year, month - 1, day, hour - 9, minute);

// 실제 실행 시각: 2026-12-01 01:00 KST == 2026-11-30T16:00Z (UTC 로는 아직 11월)
const DEC_1_RUN = kst(2026, 12, 1, 1);

function addBeneficiary(orgId: string, data: Raw) {
    store.beneficiaries.push({ orgId, data });
}

function logsOf(level: string) {
    return mockLog.mock.calls.filter((c) => c[0] === level);
}

let nowSpy: jest.SpyInstance<number, []>;

beforeEach(() => {
    jest.clearAllMocks();
    store.orgs = [];
    store.beneficiaries = [];
    store.snapshots = {};
    store.failReadOrgs = new Set();
    store.failWriteOrgs = new Set();
    store.failOrgsQuery = false;
    calls.orgWheres = [];
    calls.setIds = [];
    concurrency.inFlight = 0;
    concurrency.max = 0;
    nowSpy = jest.spyOn(Date, "now").mockReturnValue(DEC_1_RUN);
});

afterEach(() => {
    nowSpy.mockRestore();
});

describe("snapshotMonthlyBilling", () => {
    it("승인 기관마다 KST 청구월 스냅샷을 {orgId}_{YYYY-MM} 로 기록한다", async () => {
        expect(new Date(DEC_1_RUN).getUTCMonth()).toBe(10); // 전제: UTC 로는 11월이다
        store.orgs = [
            { id: "org-a", status: "approved" },
            { id: "org-b", status: "approved" },
        ];
        addBeneficiary("org-a", { registrationDate: "2026-12-01", isActive: true });   // 등록 당일 → 재적
        addBeneficiary("org-a", { registrationDate: "2026-12-02", isActive: true });   // 기준일 이후 → 제외
        addBeneficiary("org-a", { registrationDate: "2026-01-10", terminationDate: "2026-12-01" }); // 종결 당일 → 재적
        addBeneficiary("org-b", { registrationDate: "2026-01-10", terminationDate: "2026-11-30" }); // 전날 종결 → 제외
        addBeneficiary("org-b", { registrationDate: "2026-07-01", isActive: true });

        await run();

        expect(calls.orgWheres).toEqual([["status", "==", "approved"]]);
        expect(store.snapshots).toEqual({
            "org-a_2026-12": {
                orgId: "org-a",
                billingMonth: "2026-12",
                basisDate: "2026-12-01",
                beneficiaryCount: 2,
                unitPrice: 5000,
                amount: 10000,
                updatedAt: "SERVER_TS",
            },
            "org-b_2026-12": {
                orgId: "org-b",
                billingMonth: "2026-12",
                basisDate: "2026-12-01",
                beneficiaryCount: 1,
                unitPrice: 5000,
                amount: 5000,
                updatedAt: "SERVER_TS",
            },
        });
        expect(mockLog).toHaveBeenCalledWith(
            "INFO",
            "snapshotMonthlyBilling",
            "2026-12 스냅샷 완료: 기관 2/2, 청구 인원 3명",
        );
        expect(logsOf("ERROR")).toHaveLength(0);
    });

    it("승인되지 않은 기관(pending·rejected 등)은 스냅샷을 만들지 않는다", async () => {
        store.orgs = [
            { id: "org-ok", status: "approved" },
            { id: "org-wait", status: "pending" },
            { id: "org-no", status: "rejected" },
        ];
        addBeneficiary("org-wait", { registrationDate: "2026-01-01" });

        await run();

        expect(Object.keys(store.snapshots)).toEqual(["org-ok_2026-12"]);
        expect(store.snapshots["org-ok_2026-12"]).toMatchObject({ beneficiaryCount: 0, amount: 0 });
    });

    it("1월 1일 01:00 KST 실행은 UTC 로 전년도여도 새해 1월분을 기록한다", async () => {
        nowSpy.mockReturnValue(kst(2027, 1, 1, 1)); // == 2026-12-31T16:00Z
        store.orgs = [{ id: "org-a", status: "approved" }];
        addBeneficiary("org-a", { registrationDate: "2027-01-01", isActive: true });
        addBeneficiary("org-a", { registrationDate: "2026-05-01", terminationDate: "2026-12-31" });

        await run();

        expect(Object.keys(store.snapshots)).toEqual(["org-a_2027-01"]);
        expect(store.snapshots["org-a_2027-01"]).toMatchObject({
            billingMonth: "2027-01",
            basisDate: "2027-01-01",
            beneficiaryCount: 1,
            amount: 5000,
        });
    });

    it("월말 23:59 KST 에 수동 재실행하면 그 달(이미 지난 1일 기준) 값을 다시 쓴다", async () => {
        nowSpy.mockReturnValue(kst(2026, 12, 31, 23, 59));
        store.orgs = [{ id: "org-a", status: "approved" }];
        addBeneficiary("org-a", { registrationDate: "2026-12-15", isActive: true }); // 월중 등록 → 12월분 아님

        await run();

        expect(Object.keys(store.snapshots)).toEqual(["org-a_2026-12"]);
        expect(store.snapshots["org-a_2026-12"]).toMatchObject({ beneficiaryCount: 0, amount: 0 });
    });

    it("재실행은 같은 문서를 같은 값으로 덮어쓸 뿐이다(멱등)", async () => {
        store.orgs = [{ id: "org-a", status: "approved" }];
        addBeneficiary("org-a", { registrationDate: "2026-06-01", isActive: true });

        await run();
        const first = { ...store.snapshots };
        await run();

        expect(calls.setIds).toEqual(["org-a_2026-12", "org-a_2026-12"]);
        expect(store.snapshots).toEqual(first);
        expect(Object.keys(store.snapshots)).toHaveLength(1);
    });

    it("재실행 사이에 등록일자를 정정하면 정정이 반영된다(의도된 동작)", async () => {
        store.orgs = [{ id: "org-a", status: "approved" }];
        const beneficiary: Raw = { registrationDate: "2026-12-05", isActive: true };
        addBeneficiary("org-a", beneficiary);

        await run();
        expect(store.snapshots["org-a_2026-12"]).toMatchObject({ beneficiaryCount: 0, amount: 0 });

        beneficiary.registrationDate = "2026-11-20"; // 실제로는 11월 등록이었다고 정정
        await run();
        expect(store.snapshots["org-a_2026-12"]).toMatchObject({ beneficiaryCount: 1, amount: 5000 });
    });

    it("한 기관 읽기가 실패해도 나머지 기관은 기록하고, 실패 기관을 ERROR 로 남긴다", async () => {
        store.orgs = [
            { id: "org-a", status: "approved" },
            { id: "org-bad", status: "approved" },
            { id: "org-c", status: "approved" },
        ];
        addBeneficiary("org-a", { registrationDate: "2026-01-01" });
        addBeneficiary("org-c", { registrationDate: "2026-01-01" });
        addBeneficiary("org-c", { registrationDate: "2026-01-01" });
        store.failReadOrgs.add("org-bad");

        await expect(run()).resolves.toBeUndefined();

        expect(Object.keys(store.snapshots).sort()).toEqual(["org-a_2026-12", "org-c_2026-12"]);
        expect(logsOf("ERROR")).toEqual([
            [
                "ERROR",
                "snapshotMonthlyBilling",
                "기관 스냅샷 실패",
                { orgId: "org-bad", billingMonth: "2026-12", error: "읽기 장애: org-bad" },
            ],
        ]);
        expect(mockLog).toHaveBeenCalledWith(
            "INFO",
            "snapshotMonthlyBilling",
            "2026-12 스냅샷 완료: 기관 2/3, 청구 인원 3명",
        );
    });

    it("쓰기가 실패한 기관은 청구 인원 합계에 넣지 않는다", async () => {
        store.orgs = [
            { id: "org-a", status: "approved" },
            { id: "org-w", status: "approved" },
        ];
        addBeneficiary("org-a", { registrationDate: "2026-01-01" });
        for (let i = 0; i < 4; i++) addBeneficiary("org-w", { registrationDate: "2026-01-01" });
        store.failWriteOrgs.add("org-w");

        await run();

        expect(Object.keys(store.snapshots)).toEqual(["org-a_2026-12"]);
        expect(logsOf("ERROR")[0][3]).toEqual({
            orgId: "org-w",
            billingMonth: "2026-12",
            error: "쓰기 장애: org-w",
        });
        expect(mockLog).toHaveBeenCalledWith(
            "INFO",
            "snapshotMonthlyBilling",
            "2026-12 스냅샷 완료: 기관 1/2, 청구 인원 1명",
        );
    });

    it("기관이 많아도 10개씩 나눠 동시에 처리하고, 묶음을 넘어서도 모두 기록한다", async () => {
        store.orgs = Array.from({ length: 23 }, (_, i) => ({ id: `org-${i}`, status: "approved" }));
        store.failReadOrgs.add("org-11"); // 두 번째 묶음의 실패가 세 번째 묶음을 막지 않는다

        await run();

        expect(concurrency.max).toBe(10);
        expect(Object.keys(store.snapshots)).toHaveLength(22);
        expect(store.snapshots["org-22_2026-12"]).toBeDefined();
        expect(store.snapshots["org-11_2026-12"]).toBeUndefined();
        expect(mockLog).toHaveBeenCalledWith(
            "INFO",
            "snapshotMonthlyBilling",
            "2026-12 스냅샷 완료: 기관 22/23, 청구 인원 0명",
        );
    });

    it("대상 기관이 없으면 아무것도 쓰지 않고 INFO 로 남긴다", async () => {
        store.orgs = [{ id: "org-wait", status: "pending" }];

        await run();

        expect(calls.setIds).toHaveLength(0);
        expect(mockLog).toHaveBeenCalledWith("INFO", "snapshotMonthlyBilling", "대상 기관 없음 (2026-12)");
        expect(mockLog).toHaveBeenCalledTimes(1);
    });

    it("기관 목록 조회가 실패해도 throw 하지 않고 ERROR 로 남긴다", async () => {
        store.failOrgsQuery = true;

        await expect(run()).resolves.toBeUndefined();

        expect(calls.setIds).toHaveLength(0);
        expect(mockLog).toHaveBeenCalledWith("ERROR", "snapshotMonthlyBilling", "스냅샷 작업 실패", {
            billingMonth: "2026-12",
            error: "organizations 조회 장애",
        });
    });
});
