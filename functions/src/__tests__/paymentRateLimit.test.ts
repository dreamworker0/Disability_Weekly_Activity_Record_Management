/**
 * 결제 함수(createOrder/confirmPayment)의 레이트리밋 배선 단위 테스트.
 *
 * Firestore·rateLimit 유틸을 목킹해 에뮬레이터 없이 CI(`npm test`)에서 실행된다.
 * (createOrder.emulator.test.ts 는 실제 Firestore가 필요하고, 현재 로컬/CI 에서
 *  uuid ESM 트랜스폼 문제로 실행되지 않으므로 배선 검증은 여기서 담당한다.)
 */
import type { TestCallable } from "./callableTestTypes";
import { HttpsError } from "firebase-functions/v2/https";

// ── 목킹: rateLimit 유틸 ───────────────────────────────────────────────
const mockCheckRateLimitByUid = jest.fn();
jest.mock("../utils/rateLimit", () => ({
    checkRateLimitByUid: (...args: unknown[]) => mockCheckRateLimitByUid(...args),
}));

// ── 목킹: Firestore ────────────────────────────────────────────────────
// createOrder 는 orders(중복 결제 조회) → billingSnapshots(청구 인원) 순으로 읽는다.
const mockRunTransaction = jest.fn();
const mockSet = jest.fn().mockResolvedValue(undefined);
const mockPaidOrdersGet = jest.fn().mockResolvedValue({ empty: true });
const mockSnapshotGet = jest.fn();
jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: (name: string) => {
            if (name === "billingSnapshots") {
                return { doc: () => ({ get: mockSnapshotGet, set: mockSet }) };
            }
            return {
                where: () => ({
                    where: () => ({
                        where: () => ({ limit: () => ({ get: mockPaidOrdersGet }) }),
                    }),
                }),
                doc: () => ({ set: mockSet }),
            };
        },
        runTransaction: mockRunTransaction,
    }),
    FieldValue: { serverTimestamp: () => ({ _t: true }) },
}));

// ── 목킹: Secret Manager (confirmPayment 모듈 로드 시 defineSecret 호출) ──
jest.mock("firebase-functions/params", () => ({
    defineSecret: () => ({ value: () => "test-secret" }),
}));

// 로그 소음 억제
// wrapHandler 는 핸들러를 그대로 돌려준다 — 래퍼 동작은 wrapHandlerReporting.test 가 본다.
jest.mock("../utils/helpers", () => ({ log: jest.fn(), wrapHandler: (_name: string, h: unknown) => h, ALREADY_REPORTED: { reported: true } }));

import fft from "firebase-functions-test";
import { createOrder } from "../api/createOrder";
import { confirmPayment } from "../api/confirmPayment";

const testEnv = fft({ projectId: "demo-functions-unit" });
const wrappedCreateOrder = testEnv.wrap(createOrder) as unknown as TestCallable;
const wrappedConfirmPayment = testEnv.wrap(confirmPayment) as unknown as TestCallable;

const adminAuth = { uid: "admin-1", token: { role: "admin", orgId: "org-1" } as any, rawToken: "test-token" };

/** 유료 전환(2028-01-01 KST) 이후 시각. 이 시각을 고정해야 createOrder 가 시행일 게이트를 통과한다. */
const AFTER_BILLING_START = Date.UTC(2028, 1, 1);

describe("결제 함수 레이트리밋 배선", () => {
    let nowSpy: jest.SpyInstance<number, []>;

    beforeEach(() => {
        jest.clearAllMocks();
        mockCheckRateLimitByUid.mockResolvedValue(undefined);
        mockPaidOrdersGet.mockResolvedValue({ empty: true });
        // 청구월(2028-02) 스냅샷이 이미 있는 상태 — 레이트리밋 배선만 보기 위한 최소 설정.
        mockSnapshotGet.mockResolvedValue({
            exists: true,
            data: () => ({
                orgId: "org-1",
                billingMonth: "2028-02",
                basisDate: "2028-02-01",
                beneficiaryCount: 1,
                unitPrice: 5000,
                amount: 5000,
            }),
        });
        nowSpy = jest.spyOn(Date, "now").mockReturnValue(AFTER_BILLING_START);
    });

    afterEach(() => nowSpy.mockRestore());

    afterAll(() => testEnv.cleanup());

    it("createOrder는 uid 확보 직후 createOrder 한도로 레이트리밋을 검사한다", async () => {
        await wrappedCreateOrder({ data: {}, auth: adminAuth });
        expect(mockCheckRateLimitByUid).toHaveBeenCalledWith("createOrder", "admin-1", 10, 60);
    });

    it("createOrder는 한도 초과 시 이용자 수 조회 전에 중단한다", async () => {
        mockCheckRateLimitByUid.mockRejectedValueOnce(
            new HttpsError("resource-exhausted", "요청이 너무 많습니다.")
        );
        await expect(wrappedCreateOrder({ data: {}, auth: adminAuth })).rejects.toThrow(
            /요청이 너무 많습니다/
        );
        // 레이트리밋이 먼저 차단하므로 중복 결제 조회·청구 인원 조회에 도달하지 않는다.
        expect(mockPaidOrdersGet).not.toHaveBeenCalled();
        expect(mockSnapshotGet).not.toHaveBeenCalled();
    });

    it("confirmPayment는 한도 초과 시 트랜잭션(외부 결제 승인) 전에 중단한다", async () => {
        mockCheckRateLimitByUid.mockRejectedValueOnce(
            new HttpsError("resource-exhausted", "요청이 너무 많습니다.")
        );
        await expect(
            wrappedConfirmPayment({
                data: { paymentKey: "pk", orderId: "order_1", amount: 1000 },
                auth: adminAuth,
            })
        ).rejects.toThrow(/요청이 너무 많습니다/);
        expect(mockCheckRateLimitByUid).toHaveBeenCalledWith("confirmPayment", "admin-1", 10, 60);
        expect(mockRunTransaction).not.toHaveBeenCalled();
    });
});
