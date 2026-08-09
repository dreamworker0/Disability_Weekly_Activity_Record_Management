/**
 * createOrder 의 무료 이용 기간 게이트 단위 테스트.
 *
 * 2026-12-31 까지는 전면 무료이므로 서버가 주문 생성 자체를 거부해야 한다.
 * UI 를 우회해 함수를 직접 호출해도 막히는지가 이 테스트의 관심사다.
 *
 * paymentRateLimit.test.ts 와 같은 방식으로 Firestore·rateLimit 을 목킹해
 * 에뮬레이터 없이 CI(`npm test`)에서 실행된다.
 * (createOrder.emulator.test.ts 는 실제 Firestore 가 필요해 CI 에서 제외된다.)
 */

// ── 목킹: rateLimit 유틸 ───────────────────────────────────────────────
const mockCheckRateLimitByUid = jest.fn();
jest.mock("../utils/rateLimit", () => ({
    checkRateLimitByUid: (...args: unknown[]) => mockCheckRateLimitByUid(...args),
}));

// ── 목킹: Firestore ────────────────────────────────────────────────────
const mockSet = jest.fn().mockResolvedValue(undefined);
const mockCountGet = jest.fn().mockResolvedValue({ data: () => ({ count: 3 }) });
jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: () => ({
            where: () => ({ count: () => ({ get: mockCountGet }) }),
            doc: () => ({ set: mockSet }),
        }),
    }),
    FieldValue: { serverTimestamp: () => ({ _t: true }) },
}));

// 로그 소음 억제
jest.mock("../utils/helpers", () => ({ log: jest.fn() }));

import fft from "firebase-functions-test";
import { createOrder } from "../api/createOrder";
import { UNIT_PRICE_PER_BENEFICIARY, BILLING_START_EPOCH_MS } from "../utils/payment";

const testEnv = fft({ projectId: "demo-vehicle-log" });
const wrappedCreateOrder = testEnv.wrap(createOrder);

const adminAuth = { uid: "admin-1", token: { role: "admin", orgId: "org-1" } as any };

/** KST(UTC+9) 기준 시각을 epoch ms 로. 실행 환경 타임존에 영향받지 않는다. */
const kst = (year: number, month: number, day: number, hour = 0, minute = 0): number =>
    Date.UTC(year, month - 1, day, hour - 9, minute);

describe("createOrder 무료 이용 기간 게이트", () => {
    let nowSpy: jest.SpyInstance<number, []>;

    const freezeNow = (epochMs: number) => {
        nowSpy = jest.spyOn(Date, "now").mockReturnValue(epochMs);
    };

    beforeEach(() => {
        jest.clearAllMocks();
        mockCheckRateLimitByUid.mockResolvedValue(undefined);
        mockCountGet.mockResolvedValue({ data: () => ({ count: 3 }) });
    });

    afterEach(() => nowSpy?.mockRestore());

    afterAll(() => testEnv.cleanup());

    it("유료 전환 시점은 2027-01-01 00:00 KST 다", () => {
        expect(BILLING_START_EPOCH_MS).toBe(kst(2027, 1, 1));
    });

    it("무료 기간에는 admin 이어도 주문 생성이 거부된다", async () => {
        freezeNow(kst(2026, 8, 9, 12));

        await expect(wrappedCreateOrder({ data: {}, auth: adminAuth })).rejects.toThrow(
            /2026년 12월 31일까지는 무료 이용 기간입니다/
        );
    });

    it("무료 기간에는 이용자 수 조회도, 주문 기록도 하지 않는다", async () => {
        freezeNow(kst(2026, 8, 9, 12));

        await expect(wrappedCreateOrder({ data: {}, auth: adminAuth })).rejects.toThrow();

        expect(mockCountGet).not.toHaveBeenCalled();
        expect(mockSet).not.toHaveBeenCalled();
    });

    it("2026-12-31 23:59 KST 까지는 여전히 거부된다", async () => {
        freezeNow(kst(2026, 12, 31, 23, 59));

        await expect(wrappedCreateOrder({ data: {}, auth: adminAuth })).rejects.toThrow(
            /무료 이용 기간/
        );
    });

    it("2027-01-01 00:00 KST 부터는 주문이 생성된다", async () => {
        freezeNow(kst(2027, 1, 1, 0, 0));

        const result = await wrappedCreateOrder({ data: {}, auth: adminAuth });

        expect(result.beneficiaryCount).toBe(3);
        expect(result.amount).toBe(3 * UNIT_PRICE_PER_BENEFICIARY);
        expect(mockSet).toHaveBeenCalledTimes(1);
    });

    it("게이트는 역할 검증보다 뒤에 있다 — 무료 기간에도 employee 는 역할 오류를 받는다", async () => {
        freezeNow(kst(2026, 8, 9, 12));

        await expect(
            wrappedCreateOrder({
                data: {},
                auth: { uid: "emp-1", token: { role: "employee", orgId: "org-1" } as any },
            })
        ).rejects.toThrow("결제는 기관 관리자만 진행할 수 있습니다.");
    });
});
