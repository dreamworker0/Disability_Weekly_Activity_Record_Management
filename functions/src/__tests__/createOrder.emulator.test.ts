import { initializeTestApp, getTestFirestore, cleanupAll, clearFirestoreData } from "./emulator.setup";
import fft from "firebase-functions-test";
import { createOrder } from "../api/createOrder";
import { UNIT_PRICE_PER_BENEFICIARY } from "../utils/payment";

// Firebase Functions Test SDK 초기화
const testEnv = fft({ projectId: "demo-vehicle-log" });
const wrappedCreateOrder = testEnv.wrap(createOrder);

const ORG = "org-pay-1";

/** 유료 전환(2027-01-01 KST) 이후 시각 — 주문 생성이 허용되는 구간. */
const AFTER_BILLING_START = Date.UTC(2027, 1, 1);
/** 무료 이용 기간 중의 시각 — 주문 생성이 거부되어야 하는 구간. */
const DURING_FREE_PERIOD = Date.UTC(2026, 7, 9);

describe("Integration Test: createOrder API", () => {
    let db: FirebaseFirestore.Firestore;
    let nowSpy: jest.SpyInstance<number, []> | undefined;

    /** Date.now 만 고정한다. 가짜 타이머를 쓰면 Firestore 클라이언트의 비동기 처리가 멈춘다. */
    const freezeNow = (epochMs: number) => {
        nowSpy = jest.spyOn(Date, "now").mockReturnValue(epochMs);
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
        nowSpy?.mockRestore();
        nowSpy = undefined;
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
            auth: { uid: "admin-1", token: { role: "admin", orgId: ORG } as any },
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
                auth: { uid: "emp-1", token: { role: "employee", orgId: ORG } as any },
            })
        ).rejects.toThrow("결제는 기관 관리자만 진행할 수 있습니다.");
    });

    it("rejects caller without orgId claim", async () => {
        await expect(
            wrappedCreateOrder({
                data: {},
                auth: { uid: "no-org", token: { role: "admin" } as any },
            })
        ).rejects.toThrow("소속 기관 정보가 없습니다.");
    });

    it("rejects when the org has no beneficiaries to bill", async () => {
        await expect(
            wrappedCreateOrder({
                data: {},
                auth: { uid: "admin-1", token: { role: "admin", orgId: ORG } as any },
            })
        ).rejects.toThrow("결제할 이용자가 없습니다. 이용자를 먼저 등록해 주세요.");
    });

    describe("무료 이용 기간 게이트", () => {
        beforeEach(() => {
            nowSpy?.mockRestore();
            freezeNow(DURING_FREE_PERIOD);
        });

        it("admin 이어도 무료 기간에는 주문을 만들 수 없다", async () => {
            await seedBeneficiaries(ORG, 3);

            await expect(
                wrappedCreateOrder({
                    data: {},
                    auth: { uid: "admin-1", token: { role: "admin", orgId: ORG } as any },
                })
            ).rejects.toThrow("2026년 12월 31일까지는 무료 이용 기간입니다.");
        });

        it("거부된 요청은 orders 문서를 남기지 않는다", async () => {
            await seedBeneficiaries(ORG, 3);

            await expect(
                wrappedCreateOrder({
                    data: {},
                    auth: { uid: "admin-1", token: { role: "admin", orgId: ORG } as any },
                })
            ).rejects.toThrow();

            const orders = await db.collection("orders").get();
            expect(orders.empty).toBe(true);
        });
    });
});
