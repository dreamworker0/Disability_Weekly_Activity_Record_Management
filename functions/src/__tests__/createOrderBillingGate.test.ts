/**
 * createOrder 의 무료 이용 기간 게이트 + 과금 기준 단위 테스트.
 *
 * 두 가지가 관심사다.
 * 1) 2026-12-31 까지는 전면 무료이므로 서버가 주문 생성 자체를 거부한다 (UI 우회 방어).
 * 2) 금액은 결제 시점의 인원이 아니라 **청구월 1일 스냅샷**에서 나온다 — 언제 결제 버튼을
 *    누르든 그 달 청구액이 같아야 한다.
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
// 컬렉션별로 접근 모양이 달라 이름으로 분기한다.
//  orders            : where×3 + limit + get (중복 결제 조회), doc().set() (주문 기록)
//  billingSnapshots  : doc().get() / doc().set()
//  beneficiaries     : where + select + get (스냅샷이 없을 때만)
const mockOrderSet = jest.fn().mockResolvedValue(undefined);
const mockPaidOrdersGet = jest.fn();
const mockSnapshotGet = jest.fn();
const mockSnapshotSet = jest.fn().mockResolvedValue(undefined);
const mockBeneficiariesGet = jest.fn();

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: (name: string) => {
            if (name === "orders") {
                return {
                    where: () => ({
                        where: () => ({
                            where: () => ({ limit: () => ({ get: mockPaidOrdersGet }) }),
                        }),
                    }),
                    doc: () => ({ set: mockOrderSet }),
                };
            }
            if (name === "billingSnapshots") {
                return { doc: () => ({ get: mockSnapshotGet, set: mockSnapshotSet }) };
            }
            if (name === "beneficiaries") {
                return { where: () => ({ select: () => ({ get: mockBeneficiariesGet }) }) };
            }
            throw new Error(`예상치 못한 컬렉션 접근: ${name}`);
        },
    }),
    FieldValue: { serverTimestamp: () => ({ _t: true }) },
}));

// 로그 소음 억제
// wrapHandler 는 핸들러를 그대로 돌려준다 — 래퍼 동작은 wrapHandlerReporting.test 가 본다.
jest.mock("../utils/helpers", () => ({ log: jest.fn(), wrapHandler: (_name: string, h: unknown) => h, ALREADY_REPORTED: { reported: true } }));

import type { TestCallable } from "./callableTestTypes";
import fft from "firebase-functions-test";
import { createOrder } from "../api/createOrder";
import { UNIT_PRICE_PER_BENEFICIARY, BILLING_START_EPOCH_MS } from "../utils/payment";

const testEnv = fft({ projectId: "demo-functions-unit" });
const wrappedCreateOrder = testEnv.wrap(createOrder) as unknown as TestCallable;

const adminAuth = { uid: "admin-1", token: { role: "admin", orgId: "org-1" } as any, rawToken: "test-token" };

/** KST(UTC+9) 기준 시각을 epoch ms 로. 실행 환경 타임존에 영향받지 않는다. */
const kst = (year: number, month: number, day: number, hour = 0, minute = 0): number =>
    Date.UTC(year, month - 1, day, hour - 9, minute);

/** billingSnapshots 문서가 있는 것처럼 응답하게 만든다. */
const givenSnapshot = (beneficiaryCount: number, billingMonth: string) => {
    mockSnapshotGet.mockResolvedValue({
        exists: true,
        data: () => ({
            orgId: "org-1",
            billingMonth,
            basisDate: `${billingMonth}-01`,
            beneficiaryCount,
            unitPrice: UNIT_PRICE_PER_BENEFICIARY,
            amount: beneficiaryCount * UNIT_PRICE_PER_BENEFICIARY,
        }),
    });
};

describe("createOrder", () => {
    let nowSpy: jest.SpyInstance<number, []>;

    const freezeNow = (epochMs: number) => {
        nowSpy = jest.spyOn(Date, "now").mockReturnValue(epochMs);
    };

    beforeEach(() => {
        jest.clearAllMocks();
        mockCheckRateLimitByUid.mockResolvedValue(undefined);
        mockPaidOrdersGet.mockResolvedValue({ empty: true });
        givenSnapshot(3, "2027-01");
        mockBeneficiariesGet.mockResolvedValue({ docs: [] });
    });

    afterEach(() => nowSpy?.mockRestore());

    afterAll(() => testEnv.cleanup());

    describe("무료 이용 기간 게이트", () => {
        it("유료 전환 시점은 2027-01-01 00:00 KST 다", () => {
            expect(BILLING_START_EPOCH_MS).toBe(kst(2027, 1, 1));
        });

        it("무료 기간에는 admin 이어도 주문 생성이 거부된다", async () => {
            freezeNow(kst(2026, 8, 9, 12));

            await expect(wrappedCreateOrder({ data: {}, auth: adminAuth })).rejects.toThrow(
                /2026년 12월 31일까지는 무료 이용 기간입니다/
            );
        });

        it("무료 기간에는 인원 조회도, 주문 기록도 하지 않는다", async () => {
            freezeNow(kst(2026, 8, 9, 12));

            await expect(wrappedCreateOrder({ data: {}, auth: adminAuth })).rejects.toThrow();

            expect(mockSnapshotGet).not.toHaveBeenCalled();
            expect(mockBeneficiariesGet).not.toHaveBeenCalled();
            expect(mockOrderSet).not.toHaveBeenCalled();
        });

        it("2026-12-31 23:59 KST 까지는 여전히 거부된다", async () => {
            freezeNow(kst(2026, 12, 31, 23, 59));

            await expect(wrappedCreateOrder({ data: {}, auth: adminAuth })).rejects.toThrow(
                /무료 이용 기간/
            );
        });

        it("게이트는 역할 검증보다 뒤에 있다 — 무료 기간에도 employee 는 역할 오류를 받는다", async () => {
            freezeNow(kst(2026, 8, 9, 12));

            await expect(
                wrappedCreateOrder({
                    data: {},
                    auth: { uid: "emp-1", token: { role: "employee", orgId: "org-1" } as any, rawToken: "test-token" },
                })
            ).rejects.toThrow("결제는 기관 관리자만 진행할 수 있습니다.");
        });
    });

    describe("금액은 청구월 1일 스냅샷에서 나온다", () => {
        it("2027-01-01 00:00 KST 부터는 주문이 생성된다", async () => {
            freezeNow(kst(2027, 1, 1, 0, 0));

            const result = await wrappedCreateOrder({ data: {}, auth: adminAuth });

            expect(result.billingMonth).toBe("2027-01");
            expect(result.basisDate).toBe("2027-01-01");
            expect(result.beneficiaryCount).toBe(3);
            expect(result.amount).toBe(3 * UNIT_PRICE_PER_BENEFICIARY);
            expect(mockOrderSet).toHaveBeenCalledTimes(1);
        });

        it("월 중에 결제해도 기준일은 그 달 1일이고 금액이 같다", async () => {
            freezeNow(kst(2027, 1, 25, 18));

            const result = await wrappedCreateOrder({ data: {}, auth: adminAuth });

            expect(result.basisDate).toBe("2027-01-01");
            expect(result.amount).toBe(3 * UNIT_PRICE_PER_BENEFICIARY);
            // 스냅샷을 읽었을 뿐, 결제 시점 인원을 다시 세지 않았다.
            expect(mockBeneficiariesGet).not.toHaveBeenCalled();
        });

        it("주문 문서에 청구월·기준일이 함께 기록된다", async () => {
            freezeNow(kst(2027, 1, 25, 18));

            await wrappedCreateOrder({ data: {}, auth: adminAuth });

            expect(mockOrderSet).toHaveBeenCalledWith(
                expect.objectContaining({
                    orgId: "org-1",
                    billingMonth: "2027-01",
                    basisDate: "2027-01-01",
                    amount: 3 * UNIT_PRICE_PER_BENEFICIARY,
                    status: "PENDING",
                })
            );
        });

        it("스냅샷이 없으면 같은 기준일로 계산해 저장한 뒤 사용한다", async () => {
            freezeNow(kst(2027, 2, 10, 9));
            mockSnapshotGet.mockResolvedValue({ exists: false });
            mockBeneficiariesGet.mockResolvedValue({
                docs: [
                    // 기준일(2027-02-01) 재적
                    { data: () => ({ registrationDate: "2026-11-01", isActive: true }) },
                    // 기준일 이후 등록 → 이번 달 청구 대상 아님
                    { data: () => ({ registrationDate: "2027-02-20", isActive: true }) },
                    // 기준일 전 종결 → 대상 아님
                    {
                        data: () => ({
                            registrationDate: "2026-01-01",
                            terminationDate: "2027-01-15",
                            isActive: false,
                        }),
                    },
                ],
            });

            const result = await wrappedCreateOrder({ data: {}, auth: adminAuth });

            expect(result.beneficiaryCount).toBe(1);
            expect(result.amount).toBe(UNIT_PRICE_PER_BENEFICIARY);
            expect(mockSnapshotSet).toHaveBeenCalledTimes(1);
        });

        it("기준일 재적 인원이 없으면 청구할 금액이 없다고 거부한다", async () => {
            freezeNow(kst(2027, 1, 10));
            givenSnapshot(0, "2027-01");

            await expect(wrappedCreateOrder({ data: {}, auth: adminAuth })).rejects.toThrow(
                /재적 중인 이용자가 없어/
            );
            expect(mockOrderSet).not.toHaveBeenCalled();
        });
    });

    /**
     * 호출자 자격. 이 경계는 `createOrder.emulator.test.ts` 에만 있었고 그 파일은
     * CI 에서 돌지 않는다 — 주문(=청구) 생성 권한이라 관문 없이 두면 안 된다.
     */
    describe("호출자 자격", () => {
        it("로그인하지 않았으면 거부한다", async () => {
            freezeNow(kst(2027, 1, 20));

            await expect(wrappedCreateOrder({ data: {}, auth: null as any }))
                .rejects.toThrow("인증이 필요합니다.");
            expect(mockOrderSet).not.toHaveBeenCalled();
        });

        it("orgId claim 이 없으면 거부한다 (다른 기관 청구를 만들 수 없다)", async () => {
            freezeNow(kst(2027, 1, 20));

            await expect(wrappedCreateOrder({
                data: {},
                auth: { uid: "no-org", token: { role: "admin" } as any, rawToken: "test-token" },
            })).rejects.toThrow("소속 기관 정보가 없습니다.");
            expect(mockOrderSet).not.toHaveBeenCalled();
        });

        it("employee 는 주문을 만들 수 없다", async () => {
            freezeNow(kst(2027, 1, 20));

            await expect(wrappedCreateOrder({
                data: {},
                auth: { uid: "emp-1", token: { role: "employee", orgId: "org-1" } as any, rawToken: "test-token" },
            })).rejects.toThrow("결제는 기관 관리자만 진행할 수 있습니다.");
            expect(mockOrderSet).not.toHaveBeenCalled();
        });

        it("superAdmin 은 주문을 만들 수 있다", async () => {
            freezeNow(kst(2027, 1, 20));

            await expect(wrappedCreateOrder({
                data: {},
                auth: { uid: "sa-1", token: { role: "superAdmin", orgId: "org-1" } as any, rawToken: "test-token" },
            })).resolves.toMatchObject({ orderId: expect.stringMatching(/^order_/) });
        });

        it("자격 검증은 Rate Limit 뒤에 있다 — 한도 초과면 역할과 무관하게 막힌다", async () => {
            freezeNow(kst(2027, 1, 20));
            mockCheckRateLimitByUid.mockRejectedValue(new Error("한도 초과"));

            await expect(wrappedCreateOrder({ data: {}, auth: adminAuth })).rejects.toThrow("한도 초과");
            expect(mockOrderSet).not.toHaveBeenCalled();
        });
    });

    describe("같은 달 중복 결제 차단", () => {
        it("이미 PAID 인 주문이 있으면 거부한다", async () => {
            freezeNow(kst(2027, 1, 20));
            mockPaidOrdersGet.mockResolvedValue({ empty: false });

            await expect(wrappedCreateOrder({ data: {}, auth: adminAuth })).rejects.toThrow(
                "2027년 1월 이용료는 이미 결제가 완료되었습니다."
            );
            expect(mockOrderSet).not.toHaveBeenCalled();
        });

        it("중복 확인은 인원 조회보다 앞에 있다 — 불필요한 읽기를 하지 않는다", async () => {
            freezeNow(kst(2027, 1, 20));
            mockPaidOrdersGet.mockResolvedValue({ empty: false });

            await expect(wrappedCreateOrder({ data: {}, auth: adminAuth })).rejects.toThrow();

            expect(mockSnapshotGet).not.toHaveBeenCalled();
        });
    });
});
