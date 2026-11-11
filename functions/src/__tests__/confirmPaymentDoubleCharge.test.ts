/**
 * confirmPayment — 같은 청구월 이중 결제 경합.
 *
 * createOrder 는 같은 달 PAID 를 **주문 생성 시 한 번** 확인한다. 탭 두 개에서 결제를 시작하면
 * PENDING 주문이 둘 생기고, 승인 트랜잭션이 자기 주문만 잠그면 둘 다 승인돼 같은 달이 두 번
 * 청구된다. 승인 트랜잭션 안에서 형제 주문을 다시 확인해야 닫힌다.
 */
import type { TestCallable } from "./callableTestTypes";
import { HttpsError } from "firebase-functions/v2/https";

jest.mock("../utils/rateLimit", () => ({
    checkRateLimitByUid: jest.fn().mockResolvedValue(undefined),
}));

const mockTxUpdate = jest.fn();
let orderDoc: Record<string, unknown> | null = null;
/** 같은 orgId·billingMonth 쿼리가 돌려줄 주문들 (자기 자신 포함) */
let siblingOrders: Array<{ id: string; status: string }> = [];

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: (name: string) => ({
            doc: () =>
                name === "payments"
                    ? { get: jest.fn().mockResolvedValue({ data: () => undefined }) }
                    : { update: jest.fn().mockResolvedValue(undefined) },
            where: () => ({ where: () => ({ __siblingQuery: true }) }),
        }),
        runTransaction: (fn: (tx: unknown) => Promise<unknown>) =>
            fn({
                get: async (target: { __siblingQuery?: boolean }) =>
                    target?.__siblingQuery
                        ? { docs: siblingOrders.map((o) => ({ id: o.id, data: () => ({ status: o.status }) })) }
                        : { exists: orderDoc !== null, data: () => orderDoc },
                update: mockTxUpdate,
            }),
        batch: () => ({ set: jest.fn(), update: jest.fn(), commit: jest.fn().mockResolvedValue(undefined) }),
    }),
    FieldValue: { serverTimestamp: () => ({ _t: true }), delete: () => ({ _del: true }) },
}));
jest.mock("firebase-functions/params", () => ({
    defineSecret: () => ({ value: () => "test-secret" }),
}));
jest.mock("../utils/discord", () => ({ sendDiscordAlert: jest.fn().mockResolvedValue(undefined) }));
// wrapHandler 는 핸들러를 그대로 돌려준다 — 래퍼 동작은 wrapHandlerReporting.test 가 본다.
jest.mock("../utils/helpers", () => ({ log: jest.fn(), wrapHandler: (_name: string, h: unknown) => h, ALREADY_REPORTED: { reported: true } }));

import fft from "firebase-functions-test";
import { confirmPayment } from "../api/confirmPayment";

const testEnv = fft({ projectId: "demo-confirm-double" });
const wrapped = testEnv.wrap(confirmPayment) as unknown as TestCallable;
const auth = { uid: "admin-1", token: { role: "admin", orgId: "org-1" } } as never;
const CALL = { data: { paymentKey: "pk_1", orderId: "order_1", amount: 5000 }, auth };

beforeEach(() => {
    mockTxUpdate.mockClear();
    orderDoc = {
        orderId: "order_1",
        uid: "admin-1",
        orgId: "org-1",
        billingMonth: "2026-10",
        amount: 5000,
        status: "PENDING",
        expiresAt: Date.now() + 60_000,
    };
    // 토스까지 가는 경로는 이 테스트의 관심사가 아니다 — 실패 응답으로 끊는다.
    global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({ code: "TEST", message: "stop" }),
    }) as never;
});

afterAll(() => testEnv.cleanup());

describe("confirmPayment — 같은 청구월 이중 결제 차단", () => {
    it("같은 달 다른 주문이 PAID 면 선점하지 않고 already-exists", async () => {
        siblingOrders = [{ id: "order_1", status: "PENDING" }, { id: "order_0", status: "PAID" }];

        await expect(wrapped(CALL as never)).rejects.toMatchObject({ code: "already-exists" });
        expect(mockTxUpdate).not.toHaveBeenCalled();
    });

    it("같은 달 다른 주문이 PROCESSING(다른 탭에서 승인 중)이어도 막는다", async () => {
        siblingOrders = [{ id: "order_1", status: "PENDING" }, { id: "order_2", status: "PROCESSING" }];

        await expect(wrapped(CALL as never)).rejects.toBeInstanceOf(HttpsError);
        expect(mockTxUpdate).not.toHaveBeenCalled();
    });

    it("다른 주문이 PENDING 뿐이면 정상적으로 선점한다", async () => {
        siblingOrders = [{ id: "order_1", status: "PENDING" }, { id: "order_2", status: "PENDING" }];

        await wrapped(CALL as never).catch(() => undefined); // 이후 토스 단계는 목으로 끊긴다
        expect(mockTxUpdate).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: "PROCESSING" }));
    });

    it("자기 자신이 PAID 면 형제 검사 없이 멱등 성공 경로", async () => {
        orderDoc = { ...orderDoc, status: "PAID" };
        siblingOrders = [{ id: "order_1", status: "PAID" }];

        await expect(wrapped(CALL as never)).resolves.toMatchObject({ success: true });
    });
});
