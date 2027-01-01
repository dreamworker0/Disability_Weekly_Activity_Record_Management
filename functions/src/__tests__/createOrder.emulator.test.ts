import type { TestCallable } from "./callableTestTypes";
import { initializeTestApp, getTestFirestore, cleanupAll, clearFirestoreData, EMULATOR_PROJECT_ID } from "./emulator.setup";
import fft from "firebase-functions-test";
import { createOrder } from "../api/createOrder";
import { UNIT_PRICE_PER_BENEFICIARY } from "../utils/payment";

// Firebase Functions Test SDK 초기화
const testEnv = fft({ projectId: EMULATOR_PROJECT_ID });
const wrappedCreateOrder = testEnv.wrap(createOrder) as unknown as TestCallable;

const ORG = "org-pay-1";

/** 유료 전환(2028-01-01 KST) 이후 시각 — 주문 생성이 허용되는 구간. */
const AFTER_BILLING_START = Date.UTC(2028, 1, 1);
/** 무료 이용 기간 중의 시각 — 주문 생성이 거부되어야 하는 구간. */
const DURING_FREE_PERIOD = Date.UTC(2027, 7, 9);

describe("Integration Test: createOrder API", () => {
    let db: FirebaseFirestore.Firestore;

    /**
     * 시계(Date)만 고정하고 타이머는 진짜를 쓴다 — 타이머까지 가짜면 Firestore 클라이언트의 비동기 처리가 멈춘다.
     *
     * `Date.now` 만 바꾸면 안 된다. `new Date()` 는 실제 시각으로 남아, 제한 시각은 `new Date()` 로 정하고
     * 남은 시간은 `Date.now()` 로 재는 grpc-js 1.14.6+ 가 모든 요청을 즉시 DEADLINE_EXCEEDED 로 끊는다.
     */
    const freezeNow = (epochMs: number) => {
        jest.useFakeTimers({
            now: epochMs,
            doNotFake: [
                "hrtime", "nextTick", "performance", "queueMicrotask",
                "setImmediate", "clearImmediate", "setInterval", "clearInterval", "setTimeout", "clearTimeout",
            ],
        });
    };

    beforeAll(() => {
        initializeTestApp();
        db = getTestFirestore();
    });

    beforeEach(async () => {
        await clearFirestoreData();
        // 기본값은 유료 전환 이후 — 시행일 게이트와 무관한 검증에 집중하기 위함.
        freezeNow(AFTER_BILLING_START);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    afterAll(async () => {
        await cleanupAll();
        testEnv.cleanup();
    });

    const seedBeneficiaries = async (orgId: string, n: number) => {
        const batch = db.batch();
        for (let i = 0; i < n; i++) {
            batch.set(db.collection("beneficiaries").doc(`${orgId}-b${i}`), {
                orgId,
                name: `이용자${i}`,
            });
        }
        await batch.commit();
    };

    it("admin can create an order with server-computed amount", async () => {
        await seedBeneficiaries(ORG, 3);

        const result = await wrappedCreateOrder({
            data: {},
            auth: { uid: "admin-1", token: { role: "admin", orgId: ORG } as any, rawToken: "test-token" },
        });

        expect(result.beneficiaryCount).toBe(3);
        expect(result.amount).toBe(3 * UNIT_PRICE_PER_BENEFICIARY);
        expect(result.orderId).toMatch(/^order_/);

        // orders 문서가 PENDING 으로 기록됐는지 확인
        const orderDoc = await db.collection("orders").doc(result.orderId).get();
        expect(orderDoc.exists).toBe(true);
        expect(orderDoc.data()?.status).toBe("PENDING");
        expect(orderDoc.data()?.amount).toBe(3 * UNIT_PRICE_PER_BENEFICIARY);
    });

    it("employee CANNOT create an order (role guard)", async () => {
        await seedBeneficiaries(ORG, 2);

        await expect(
            wrappedCreateOrder({
                data: {},
                auth: { uid: "emp-1", token: { role: "employee", orgId: ORG } as any, rawToken: "test-token" },
            })
        ).rejects.toThrow("결제는 기관 관리자만 진행할 수 있습니다.");
    });

    it("rejects caller without orgId claim", async () => {
        await expect(
            wrappedCreateOrder({
                data: {},
                auth: { uid: "no-org", token: { role: "admin" } as any, rawToken: "test-token" },
            })
        ).rejects.toThrow("소속 기관 정보가 없습니다.");
    });

    it("rejects when the org has no beneficiaries to bill", async () => {
        await expect(
            wrappedCreateOrder({
                data: {},
                auth: { uid: "admin-1", token: { role: "admin", orgId: ORG } as any, rawToken: "test-token" },
            })
        ).rejects.toThrow(/재적 중인 이용자가 없어/);
    });

    describe("과금 기준 — 청구월 1일 재적 인원", () => {
        /** 기본 freezeNow(2028-02-01 UTC) → KST 청구월 2028-02, 기준일 2028-02-01. */
        const seedWithDates = async (
            docs: Array<{ registrationDate?: string; terminationDate?: string; isActive?: boolean }>
        ) => {
            const batch = db.batch();
            docs.forEach((doc, i) => {
                batch.set(db.collection("beneficiaries").doc(`${ORG}-d${i}`), {
                    orgId: ORG,
                    name: `이용자${i}`,
                    ...doc,
                });
            });
            await batch.commit();
        };

        const createAsAdmin = () =>
            wrappedCreateOrder({
                data: {},
                auth: { uid: "admin-1", token: { role: "admin", orgId: ORG } as any, rawToken: "test-token" },
            });

        it("기준일 이후 등록자는 이번 달 청구에서 빠진다", async () => {
            await seedWithDates([
                { registrationDate: "2028-01-10", isActive: true }, // 기준일 전 등록 → 청구
                { registrationDate: "2028-02-15", isActive: true }, // 기준일 후 등록 → 다음 달부터
            ]);

            const result = await createAsAdmin();

            expect(result.basisDate).toBe("2028-02-01");
            expect(result.beneficiaryCount).toBe(1);
            expect(result.amount).toBe(UNIT_PRICE_PER_BENEFICIARY);
        });

        it("종결일이 청구월 안이면 그 달까지는 청구된다", async () => {
            await seedWithDates([
                { registrationDate: "2027-12-01", terminationDate: "2028-02-09", isActive: false },
            ]);

            const result = await createAsAdmin();

            expect(result.beneficiaryCount).toBe(1);
        });

        it("기준일 전에 종결한 사람은 청구되지 않는다", async () => {
            await seedWithDates([
                { registrationDate: "2027-12-01", terminationDate: "2028-01-20", isActive: false },
            ]);

            await expect(createAsAdmin()).rejects.toThrow(/재적 중인 이용자가 없어/);
        });

        it("청구 근거 스냅샷이 남는다", async () => {
            await seedWithDates([{ registrationDate: "2028-01-10", isActive: true }]);

            const result = await createAsAdmin();

            const snapshot = await db.collection("billingSnapshots").doc(`${ORG}_2028-02`).get();
            expect(snapshot.exists).toBe(true);
            expect(snapshot.data()?.basisDate).toBe("2028-02-01");
            expect(snapshot.data()?.beneficiaryCount).toBe(1);
            expect(result.billingMonth).toBe("2028-02");
        });

        it("같은 청구월에 이미 결제(PAID)된 주문이 있으면 거부한다", async () => {
            await seedWithDates([{ registrationDate: "2028-01-10", isActive: true }]);
            await db.collection("orders").doc("paid-order").set({
                orgId: ORG,
                billingMonth: "2028-02",
                status: "PAID",
            });

            await expect(createAsAdmin()).rejects.toThrow(/이미 결제가 완료/);
        });
    });

    describe("무료 이용 기간 게이트", () => {
        beforeEach(() => {
            jest.useRealTimers();
            freezeNow(DURING_FREE_PERIOD);
        });

        it("admin 이어도 무료 기간에는 주문을 만들 수 없다", async () => {
            await seedBeneficiaries(ORG, 3);

            await expect(
                wrappedCreateOrder({
                    data: {},
                    auth: { uid: "admin-1", token: { role: "admin", orgId: ORG } as any, rawToken: "test-token" },
                })
            ).rejects.toThrow("2027년 12월 31일까지는 무료 이용 기간입니다.");
        });

        it("거부된 요청은 orders 문서를 남기지 않는다", async () => {
            await seedBeneficiaries(ORG, 3);

            await expect(
                wrappedCreateOrder({
                    data: {},
                    auth: { uid: "admin-1", token: { role: "admin", orgId: ORG } as any, rawToken: "test-token" },
                })
            ).rejects.toThrow();

            const orders = await db.collection("orders").get();
            expect(orders.empty).toBe(true);
        });
    });
});
