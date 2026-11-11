/**
 * billingSnapshot — 청구월 재적 인원 스냅샷 계산·저장 단위 테스트.
 *
 * 이 값이 곧 청구 금액이다(ADR-0009: 청구월 1일 재적 인원 × 5,000원).
 * 경계(등록일·종결일 당일 포함, KST 자정 Timestamp)를 하루라도 다르게 보면 한 달치 요금이
 * 달라지므로, Firestore 에서 읽은 raw 문서가 실제로 몇 명·얼마로 집계되는지를 구체 값으로 고정한다.
 * 순수 판정 로직 자체는 paymentBillingBasis.test.ts 가 보고, 여기서는 쿼리 모양·저장 경로·
 * "없으면 즉석 계산" 안전망을 본다.
 */

// ── 목킹: Firestore (메모리 저장소) ─────────────────────────────────────
type Raw = Record<string, unknown>;

const store: {
    beneficiaries: { orgId: string; data: Raw }[];
    snapshots: Record<string, Raw>;
} = { beneficiaries: [], snapshots: {} };

const calls: {
    wheres: unknown[][];
    selects: string[][];
    sets: { id: string; data: Raw; extra: unknown[] }[];
    beneficiaryReads: number;
} = { wheres: [], selects: [], sets: [], beneficiaryReads: 0 };

function beneficiariesQuery() {
    let orgFilter: unknown;
    const q = {
        where: (...args: unknown[]) => {
            calls.wheres.push(args);
            if (args[0] === "orgId" && args[1] === "==") orgFilter = args[2];
            return q;
        },
        select: (...fields: string[]) => {
            calls.selects.push(fields);
            return q;
        },
        get: async () => {
            calls.beneficiaryReads += 1;
            const docs = store.beneficiaries
                .filter((b) => b.orgId === orgFilter)
                .map((b) => ({ data: () => b.data }));
            return { docs };
        },
    };
    return q;
}

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: (name: string) => {
            if (name === "beneficiaries") return beneficiariesQuery();
            if (name === "billingSnapshots") {
                return {
                    doc: (id: string) => ({
                        get: async () => ({
                            exists: id in store.snapshots,
                            data: () => store.snapshots[id],
                        }),
                        set: async (data: Raw, ...extra: unknown[]) => {
                            calls.sets.push({ id, data, extra });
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

const mockLog = jest.fn();
jest.mock("../utils/helpers", () => ({
    log: (...args: unknown[]) => mockLog(...args),
    wrapHandler: (_n: string, h: unknown) => h,
    ALREADY_REPORTED: { reported: true },
}));

import {
    BILLING_SNAPSHOTS_COLLECTION,
    computeBillingSnapshot,
    getOrCreateBillingSnapshot,
    writeBillingSnapshot,
} from "../utils/billingSnapshot";

/** KST(UTC+9) 자정을 가리키는 Firestore Timestamp 모양 객체. */
const kstMidnightTs = (year: number, month: number, day: number) => ({
    toDate: () => new Date(Date.UTC(year, month - 1, day, -9, 0)),
});

function addBeneficiary(orgId: string, data: Raw) {
    store.beneficiaries.push({ orgId, data });
}

beforeEach(() => {
    jest.clearAllMocks();
    store.beneficiaries = [];
    store.snapshots = {};
    calls.wheres = [];
    calls.selects = [];
    calls.sets = [];
    calls.beneficiaryReads = 0;
});

describe("computeBillingSnapshot", () => {
    it("자기 기관 당사자만, 판정에 필요한 4개 필드만 읽는다", async () => {
        addBeneficiary("org-1", { registrationDate: "2026-11-01", isActive: true });
        addBeneficiary("org-2", { registrationDate: "2026-11-01", isActive: true });

        const snap = await computeBillingSnapshot("org-1", "2026-12");

        expect(calls.wheres).toEqual([["orgId", "==", "org-1"]]);
        expect(calls.selects).toEqual([["registrationDate", "terminationDate", "isActive", "createdAt"]]);
        expect(snap.beneficiaryCount).toBe(1); // org-2 당사자는 섞이지 않는다
    });

    it("기준일(청구월 1일) 경계 — 등록일·종결일 당일 포함으로 센다", async () => {
        // 기준일 2026-12-01
        const counted: Raw[] = [
            { registrationDate: "2026-12-01", isActive: true },                              // 등록 당일 → 재적
            { registrationDate: "2026-03-02", terminationDate: "2026-12-01", isActive: false }, // 종결 당일 → 재적
            { registrationDate: "2026-01-05", isActive: true },                              // 평범한 재적
            {},                                                                              // 날짜 없는 레거시 → 재적으로 본다
            { createdAt: kstMidnightTs(2026, 12, 1), isActive: true },                       // 등록일 없으면 생성일(KST 12/1 자정)
            { registrationDate: "2026-02-01", terminationDate: kstMidnightTs(2026, 12, 1) }, // 종결 Timestamp KST 12/1 → 재적
        ];
        const excluded: Raw[] = [
            { registrationDate: "2026-12-02", isActive: true },                              // 기준일 다음날 등록 → 미재적
            { registrationDate: "2026-03-02", terminationDate: "2026-11-30", isActive: false }, // 전날 종결 → 미재적
            { registrationDate: "2026-03-02", isActive: false },                             // 종결일 없이 비활성 → 제외
            { registrationDate: "2026-12-01T15:00:00.000Z", isActive: true },                // ISO = KST 12/2 → 미재적
            { createdAt: kstMidnightTs(2026, 12, 2), isActive: true },                       // 생성일 KST 12/2 → 미재적
        ];
        [...counted, ...excluded].forEach((b) => addBeneficiary("org-1", b));

        const snap = await computeBillingSnapshot("org-1", "2026-12");

        expect(snap).toEqual({
            orgId: "org-1",
            billingMonth: "2026-12",
            basisDate: "2026-12-01",
            beneficiaryCount: 6,
            unitPrice: 5000,
            amount: 30000,
        });
    });

    it("UTC 로 앞자리를 자르면 하루 밀리는 KST 자정 등록분도 정확히 센다", async () => {
        // 2026-12-02 00:00 KST 등록 = 2026-12-01T15:00Z. UTC 날짜로 보면 '12-01' 이라 재적으로
        // 잘못 세어 5,000원이 청구된다. KST 로 되돌리면 12/2 등록이므로 12월분은 0원이어야 한다.
        addBeneficiary("org-1", { registrationDate: kstMidnightTs(2026, 12, 2), isActive: true });

        const snap = await computeBillingSnapshot("org-1", "2026-12");

        expect(snap.beneficiaryCount).toBe(0);
        expect(snap.amount).toBe(0);
    });

    it("당사자가 없는 기관은 0명·0원이다", async () => {
        const snap = await computeBillingSnapshot("org-empty", "2027-01");

        expect(snap).toEqual({
            orgId: "org-empty",
            billingMonth: "2027-01",
            basisDate: "2027-01-01",
            beneficiaryCount: 0,
            unitPrice: 5000,
            amount: 0,
        });
    });

    it("금액은 인원 × 단가(5,000원)다", async () => {
        for (let i = 0; i < 37; i++) addBeneficiary("org-1", { registrationDate: "2026-06-15", isActive: true });

        const snap = await computeBillingSnapshot("org-1", "2027-02");

        expect(snap.beneficiaryCount).toBe(37);
        expect(snap.amount).toBe(185000);
    });

    it("ADR-0009 사례: 8/10 등록 → 9/9 종결은 9월분만 청구된다", async () => {
        addBeneficiary("org-1", { registrationDate: "2026-08-10", terminationDate: "2026-09-09", isActive: false });

        const [aug, sep, oct] = await Promise.all([
            computeBillingSnapshot("org-1", "2026-08"),
            computeBillingSnapshot("org-1", "2026-09"),
            computeBillingSnapshot("org-1", "2026-10"),
        ]);

        expect([aug.amount, sep.amount, oct.amount]).toEqual([0, 5000, 0]);
    });

    it("저장하지 않는다 — 계산만 한다", async () => {
        addBeneficiary("org-1", { registrationDate: "2026-01-01" });

        await computeBillingSnapshot("org-1", "2026-12");

        expect(calls.sets).toHaveLength(0);
    });
});

describe("writeBillingSnapshot", () => {
    const snapshot = {
        orgId: "org-1",
        billingMonth: "2026-12",
        basisDate: "2026-12-01",
        beneficiaryCount: 3,
        unitPrice: 5000,
        amount: 15000,
    };

    it("{orgId}_{billingMonth} 문서에 updatedAt 을 붙여 통째로 쓴다", async () => {
        await writeBillingSnapshot(snapshot);

        expect(BILLING_SNAPSHOTS_COLLECTION).toBe("billingSnapshots");
        expect(calls.sets).toEqual([
            { id: "org-1_2026-12", data: { ...snapshot, updatedAt: "SERVER_TS" }, extra: [] },
        ]);
    });

    it("재실행은 같은 문서를 덮어쓸 뿐이다(멱등) — merge 옵션 없이 전체 교체", async () => {
        await writeBillingSnapshot(snapshot);
        await writeBillingSnapshot({ ...snapshot, beneficiaryCount: 4, amount: 20000 });

        expect(calls.sets.map((s) => s.id)).toEqual(["org-1_2026-12", "org-1_2026-12"]);
        expect(calls.sets.every((s) => s.extra.length === 0)).toBe(true);
        expect(Object.keys(store.snapshots)).toEqual(["org-1_2026-12"]);
        expect(store.snapshots["org-1_2026-12"]).toMatchObject({ beneficiaryCount: 4, amount: 20000 });
    });
});

describe("getOrCreateBillingSnapshot", () => {
    it("스냅샷이 있으면 그대로 돌려주고 당사자를 다시 세지 않는다", async () => {
        // 스냅샷 이후 인원이 늘었어도 그 달 청구액은 스냅샷 값 그대로여야 한다.
        store.snapshots["org-1_2026-12"] = {
            orgId: "org-1",
            billingMonth: "2026-12",
            basisDate: "2026-12-01",
            beneficiaryCount: 2,
            unitPrice: 5000,
            amount: 10000,
        };
        for (let i = 0; i < 5; i++) addBeneficiary("org-1", { registrationDate: "2026-01-01" });

        const snap = await getOrCreateBillingSnapshot("org-1", "2026-12");

        expect(snap).toMatchObject({ beneficiaryCount: 2, amount: 10000 });
        expect(calls.beneficiaryReads).toBe(0);
        expect(calls.sets).toHaveLength(0);
        expect(mockLog).not.toHaveBeenCalled();
    });

    it("없으면 같은 기준일로 즉석 계산해 저장하고 돌려준다 (스케줄러 실패 안전망)", async () => {
        addBeneficiary("org-1", { registrationDate: "2026-12-01", isActive: true });
        addBeneficiary("org-1", { registrationDate: "2026-12-15", isActive: true }); // 기준일 이후 → 제외

        const snap = await getOrCreateBillingSnapshot("org-1", "2026-12");

        const expected = {
            orgId: "org-1",
            billingMonth: "2026-12",
            basisDate: "2026-12-01",
            beneficiaryCount: 1,
            unitPrice: 5000,
            amount: 5000,
        };
        expect(snap).toEqual(expected);
        expect(calls.sets).toEqual([{ id: "org-1_2026-12", data: { ...expected, updatedAt: "SERVER_TS" }, extra: [] }]);
        expect(mockLog).toHaveBeenCalledWith(
            "INFO",
            "billingSnapshot",
            expect.stringContaining("org-1 2026-12"),
            { orgId: "org-1" },
        );
    });

    it("즉석 계산 결과는 스케줄러가 만들었을 값과 같다", async () => {
        addBeneficiary("org-1", { registrationDate: "2026-05-01", terminationDate: "2026-12-01" });
        addBeneficiary("org-1", { registrationDate: "2026-05-01", terminationDate: "2026-11-30" });

        const scheduled = await computeBillingSnapshot("org-1", "2026-12");
        const fallback = await getOrCreateBillingSnapshot("org-1", "2026-12");

        expect(fallback).toEqual(scheduled);
        expect(fallback.beneficiaryCount).toBe(1);
    });

    it("두 번째 호출부터는 저장된 스냅샷을 읽는다", async () => {
        addBeneficiary("org-1", { registrationDate: "2026-01-01" });

        await getOrCreateBillingSnapshot("org-1", "2026-12");
        addBeneficiary("org-1", { registrationDate: "2026-01-01" }); // 이후 정정·추가가 생겨도
        const second = await getOrCreateBillingSnapshot("org-1", "2026-12");

        expect(calls.beneficiaryReads).toBe(1);
        expect(calls.sets).toHaveLength(1);
        expect(second.beneficiaryCount).toBe(1);
    });
});
