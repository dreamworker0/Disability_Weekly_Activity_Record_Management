/**
 * confirmPayment 의 실패 복구 경로 단위 테스트.
 *
 * 이 함수는 토스 승인 직전에 주문을 PENDING → PROCESSING 으로 선점한다. 선점을 풀지 못하고
 * 빠져나가는 경로가 하나라도 남으면 주문이 PROCESSING 에 영구히 갇히고, 이용자는 멱등 성공
 * 분기(PAID 전용)도 재선점(PENDING)도 못 타서 영구히 "이미 결제가 처리 중"만 받는다.
 * 그래서 **선점을 만들어 놓고 실패하는 모든 경로**가 여기 검증 대상이다.
 *
 * 에뮬레이터 없이 CI(`npm test`)에서 돌도록 Firestore·fetch 를 목킹한다.
 */
import type { TestCallable } from "./callableTestTypes";
import { HttpsError } from "firebase-functions/v2/https";

// ── 목킹: 레이트리밋(항상 통과) ─────────────────────────────────────
jest.mock("../utils/rateLimit", () => ({
    checkRateLimitByUid: jest.fn().mockResolvedValue(undefined),
}));

// ── 목킹: Firestore ────────────────────────────────────────────────
const mockOrderUpdate = jest.fn().mockResolvedValue(undefined);
const mockPaymentsGet = jest.fn().mockResolvedValue({ data: () => undefined });
const mockBatchSet = jest.fn();
const mockBatchUpdate = jest.fn();
const mockBatchCommit = jest.fn().mockResolvedValue(undefined);
const mockTxUpdate = jest.fn();
/** 트랜잭션이 읽을 주문 문서. 각 테스트가 상태를 갈아끼운다. */
let orderDoc: Record<string, unknown> | null = null;

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: (name: string) => ({
            doc: () =>
                name === "payments"
                    ? { get: mockPaymentsGet }
                    : { update: mockOrderUpdate },
        }),
        // 실제 runTransaction 처럼 콜백에 tx 를 넘겨 주문 문서를 읽게 한다.
        runTransaction: (fn: (tx: unknown) => Promise<unknown>) =>
            fn({
                get: async () => ({ exists: orderDoc !== null, data: () => orderDoc }),
                update: mockTxUpdate,
            }),
        batch: () => ({ set: mockBatchSet, update: mockBatchUpdate, commit: mockBatchCommit }),
    }),
    FieldValue: { serverTimestamp: () => ({ _t: true }), delete: () => ({ _del: true }) },
}));

// ── 목킹: Secret Manager ───────────────────────────────────────────
jest.mock("firebase-functions/params", () => ({
    defineSecret: () => ({ value: () => "test-secret" }),
}));

// ── 목킹: 디스코드 알림 ────────────────────────────────────────────
const mockSendDiscordAlert = jest.fn().mockResolvedValue(undefined);
jest.mock("../utils/discord", () => ({
    sendDiscordAlert: (...args: unknown[]) => mockSendDiscordAlert(...args),
}));

// wrapHandler 는 핸들러를 그대로 돌려준다 — 래퍼 동작은 wrapHandlerReporting.test 가 본다.
jest.mock("../utils/helpers", () => ({ log: jest.fn(), wrapHandler: (_name: string, h: unknown) => h, ALREADY_REPORTED: { reported: true } }));

import fft from "firebase-functions-test";
import { confirmPayment } from "../api/confirmPayment";

const testEnv = fft({ projectId: "demo-confirm-recovery" });
const wrapped = testEnv.wrap(confirmPayment) as unknown as TestCallable;

const auth = { uid: "admin-1", token: { role: "admin", orgId: "org-1" } } as never;
const NOW = Date.UTC(2027, 1, 1, 12, 0, 0);
const CALL = { data: { paymentKey: "pk_1", orderId: "order_1", amount: 5000 }, auth };

/** 기본 주문: 본인·금액 일치·미만료 PENDING. */
function pendingOrder(over: Record<string, unknown> = {}) {
    return {
        orderId: "order_1",
        uid: "admin-1",
        amount: 5000,
        status: "PENDING",
        expiresAt: NOW + 60_000,
        ...over,
    };
}

/** 선점(PROCESSING) 이 풀렸는지 — 복구는 상태와 표식을 함께 되돌려야 한다. */
function expectClaimReleased() {
    expect(mockOrderUpdate).toHaveBeenCalledWith({
        status: "PENDING",
        processingAt: { _del: true },
    });
}

describe("confirmPayment 실패 복구", () => {
    let nowSpy: jest.SpyInstance<number, []>;
    const fetchMock = jest.fn();

    beforeEach(() => {
        jest.clearAllMocks();
        orderDoc = pendingOrder();
        mockBatchCommit.mockResolvedValue(undefined);
        mockPaymentsGet.mockResolvedValue({ data: () => undefined });
        nowSpy = jest.spyOn(Date, "now").mockReturnValue(NOW);
        global.fetch = fetchMock as unknown as typeof fetch;
    });

    afterEach(() => nowSpy.mockRestore());
    afterAll(() => testEnv.cleanup());

    it("응답 본문이 JSON 이 아니면 선점을 풀고 재시도 가능 상태로 되돌린다", async () => {
        // 토스 5xx 가 HTML 에러 페이지를 주는 상황 — json() 자체가 던진다.
        fetchMock.mockResolvedValue({
            ok: false,
            status: 502,
            json: async () => {
                throw new SyntaxError("Unexpected token '<'");
            },
        });

        await expect(wrapped(CALL)).rejects.toThrow(/결제 서버 응답을 해석할 수 없습니다/);
        expectClaimReleased();
    });

    it("토스 호출 자체가 실패하면 선점을 푼다", async () => {
        fetchMock.mockRejectedValue(new Error("ECONNRESET"));
        await expect(wrapped(CALL)).rejects.toThrow(/결제 서버에 연결할 수 없습니다/);
        expectClaimReleased();
    });

    it("승인이 거절되면 선점을 푼다", async () => {
        fetchMock.mockResolvedValue({
            ok: false,
            status: 400,
            json: async () => ({ code: "REJECT_CARD_COMPANY", message: "카드사 거절" }),
        });
        await expect(wrapped(CALL)).rejects.toThrow(/카드사 거절/);
        expectClaimReleased();
    });

    it("승인 후 내역 저장이 실패해도 주문을 PAID 로 올리고 알림을 보낸다", async () => {
        // 결제는 이미 빠져나갔다. 주문을 PROCESSING 에 두면 이용자가 영구히 갇힌다.
        fetchMock.mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                paymentKey: "pk_1",
                orderId: "order_1",
                totalAmount: 5000,
                method: "카드",
                status: "DONE",
                requestedAt: "2027-02-01T12:00:00+09:00",
                approvedAt: "2027-02-01T12:00:05+09:00",
            }),
        });
        mockBatchCommit.mockRejectedValue(new Error("DEADLINE_EXCEEDED"));

        const res = await wrapped(CALL);

        // 이용자에게는 성공이다 — 실제로 승인됐으므로.
        expect(res).toMatchObject({ success: true, payment: { status: "DONE" } });
        // 멱등 성공 분기를 탈 수 있도록 주문 상태만이라도 확정한다.
        expect(mockOrderUpdate).toHaveBeenCalledWith(
            expect.objectContaining({ status: "PAID" })
        );
        // 대조 근거를 남긴다.
        expect(mockSendDiscordAlert).toHaveBeenCalledWith(
            expect.objectContaining({
                fields: expect.arrayContaining([{ name: "orderId", value: "order_1" }]),
            })
        );
    });

    it("정상 승인 시에는 복구도 알림도 일어나지 않는다", async () => {
        fetchMock.mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                paymentKey: "pk_1",
                orderId: "order_1",
                totalAmount: 5000,
                method: "카드",
                status: "DONE",
                requestedAt: "2027-02-01T12:00:00+09:00",
                approvedAt: "2027-02-01T12:00:05+09:00",
            }),
        });

        await expect(wrapped(CALL)).resolves.toMatchObject({ success: true });
        expect(mockOrderUpdate).not.toHaveBeenCalled();
        expect(mockSendDiscordAlert).not.toHaveBeenCalled();
        expect(mockBatchCommit).toHaveBeenCalled();
    });
});

describe("confirmPayment 좌초 PROCESSING 회수", () => {
    let nowSpy: jest.SpyInstance<number, []>;
    const fetchMock = jest.fn();

    beforeEach(() => {
        jest.clearAllMocks();
        nowSpy = jest.spyOn(Date, "now").mockReturnValue(NOW);
        global.fetch = fetchMock as unknown as typeof fetch;
        fetchMock.mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                paymentKey: "pk_1",
                orderId: "order_1",
                totalAmount: 5000,
                method: "카드",
                status: "DONE",
                requestedAt: "2027-02-01T12:00:00+09:00",
                approvedAt: "2027-02-01T12:00:05+09:00",
            }),
        });
    });

    afterEach(() => nowSpy.mockRestore());
    afterAll(() => testEnv.cleanup());

    it("방금 선점된 PROCESSING 은 동시 승인으로 막는다", async () => {
        orderDoc = pendingOrder({ status: "PROCESSING", processingAt: NOW - 5_000 });
        await expect(wrapped(CALL)).rejects.toThrow(/이미 결제가 처리 중입니다/);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("3분 넘게 방치된 PROCESSING 은 회수해 재선점한다", async () => {
        orderDoc = pendingOrder({ status: "PROCESSING", processingAt: NOW - 4 * 60_000 });
        await expect(wrapped(CALL)).resolves.toMatchObject({ success: true });
        expect(mockTxUpdate).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ status: "PROCESSING", processingAt: NOW })
        );
    });

    it("processingAt 이 없는 레거시 PROCESSING 도 회수한다", async () => {
        // 이 필드가 생기기 전에 좌초된 주문 — 영구 고착을 남기지 않는다.
        orderDoc = pendingOrder({ status: "PROCESSING" });
        await expect(wrapped(CALL)).resolves.toMatchObject({ success: true });
        expect(fetchMock).toHaveBeenCalled();
    });

    it("좌초 주문은 만료됐어도 통과시킨다 (이미 승인됐을 수 있으므로)", async () => {
        orderDoc = pendingOrder({
            status: "PROCESSING",
            processingAt: NOW - 10 * 60_000,
            expiresAt: NOW - 60_000,
        });
        await expect(wrapped(CALL)).resolves.toMatchObject({ success: true });
    });

    it("만료된 PENDING 은 그대로 거절한다", async () => {
        orderDoc = pendingOrder({ expiresAt: NOW - 1 });
        await expect(wrapped(CALL)).rejects.toThrow(/주문 유효 시간이 만료/);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("이미 PAID 인 주문은 토스 재호출 없이 멱등 성공한다", async () => {
        orderDoc = pendingOrder({ status: "PAID" });
        mockPaymentsGet.mockResolvedValue({
            data: () => ({ paymentKey: "pk_1", totalAmount: 5000, method: "카드", status: "DONE" }),
        });
        await expect(wrapped(CALL)).resolves.toMatchObject({ success: true });
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe("confirmPayment 사전 검증", () => {
    afterAll(() => testEnv.cleanup());

    it("인증이 없으면 거절한다", async () => {
        await expect(wrapped({ data: CALL.data })).rejects.toThrow(HttpsError);
    });

    it("남의 주문은 거절한다", async () => {
        orderDoc = pendingOrder({ uid: "other-user" });
        await expect(wrapped(CALL)).rejects.toThrow(/본인의 주문이 아닙니다/);
    });

    it("금액이 확정 금액과 다르면 거절한다", async () => {
        orderDoc = pendingOrder({ amount: 9999 });
        await expect(wrapped(CALL)).rejects.toThrow(/결제 금액이 올바르지 않습니다/);
    });
});

describe("confirmPayment 결제 원장의 기관 격리", () => {
    // 결제 내역의 주인은 결제한 사람이 아니라 기관이다. rules 가 isOrgAdmin(resource.data.orgId) 로
    // 판정하므로 orgId 가 빠지면 후임 관리자는 물론 결제한 본인도 내역을 볼 수 없게 된다.
    let nowSpy: jest.SpyInstance<number, []>;

    beforeEach(() => {
        jest.clearAllMocks();
        // billingMonth 가 없으면 같은 달 중복 결제 조회를 건너뛴다 — 여기서는 저장 필드만 본다.
        orderDoc = pendingOrder({ orgId: "org-1" });
        mockBatchCommit.mockResolvedValue(undefined);
        nowSpy = jest.spyOn(Date, "now").mockReturnValue(NOW);
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                paymentKey: "pk_1",
                orderId: "order_1",
                totalAmount: 5000,
                method: "카드",
                status: "DONE",
                requestedAt: "2027-02-01T12:00:00+09:00",
                approvedAt: "2027-02-01T12:00:05+09:00",
            }),
        }) as unknown as typeof fetch;
    });

    afterEach(() => nowSpy.mockRestore());

    it("payments 문서에 주문의 orgId 를 함께 남긴다", async () => {
        await wrapped(CALL);
        expect(mockBatchSet).toHaveBeenCalledTimes(1);
        const saved = mockBatchSet.mock.calls[0][1];
        expect(saved).toMatchObject({ orderId: "order_1", uid: "admin-1", orgId: "org-1", totalAmount: 5000 });
    });
});
