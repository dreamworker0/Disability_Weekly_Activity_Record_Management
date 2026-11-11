/**
 * approveOrganization 단위 테스트.
 *
 * 이 함수가 생긴 이유는 **승인 시 초대코드를 클라이언트가 만들지 않게 하는 것**이다
 * (예전에는 신청 관리 화면이 Math.random 으로 만들어 status 와 함께 썼다). 그래서 못 박는 것:
 *  1. superAdmin 만 승인할 수 있다
 *  2. 클라이언트가 보낸 코드 값은 쓰이지 않는다 — 서버가 발급한다
 *  3. 승인과 코드 발급이 **한 트랜잭션**이다 (승인됐는데 코드가 없는 중간 상태 없음)
 *  4. pending 이 아니면 승인하지 않는다 — 이미 배포된 초대코드를 덮어쓰지 않는다
 */
type CallHandler = (
    request: unknown,
) => Promise<{ inviteCode: string; inviteCodeIssuedAtMs: number }>;

const mockOrgGet = jest.fn();
const mockTxGet = jest.fn();
const mockTxUpdate = jest.fn();
const mockRunTransaction = jest.fn();
const mockAllocate = jest.fn();
/** 발급 시각 고정값 (2026-08-23T03:00:00Z) */
const ISSUED_AT_MS = 1787886000000;

jest.mock("firebase-functions/v2/https", () => {
    class HttpsError extends Error {
        code: string;
        constructor(code: string, message: string) {
            super(message);
            this.code = code;
        }
    }
    return {
        HttpsError,
        onCall: (_opts: unknown, handler: CallHandler) => handler,
    };
});

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: () => ({
            doc: (id: string) => ({ id, get: mockOrgGet }),
            where: () => ({}),
        }),
        runTransaction: (cb: unknown) => mockRunTransaction(cb),
    }),
    FieldValue: { serverTimestamp: () => "SERVER_TS" },
}));

jest.mock("../utils/rateLimit", () => ({ checkRateLimitByUid: jest.fn() }));
jest.mock("../utils/constants", () => ({
    getRateLimits: jest.fn().mockResolvedValue({ max: 30, windowSec: 3600 }),
}));
// wrapHandler 는 핸들러를 그대로 돌려준다 — 래퍼 동작은 wrapHandlerReporting.test 가 본다.
jest.mock("../utils/helpers", () => ({ log: jest.fn(), wrapHandler: (_name: string, h: unknown) => h, ALREADY_REPORTED: { reported: true } }));
jest.mock("../utils/inviteCode", () => ({
    allocateInviteCode: (...args: unknown[]) => mockAllocate(...args),
    // 실제 구현은 Timestamp.now() 를 찍는다 — 고정해 단정 가능하게 만든다.
    inviteCodeFields: (code: string) => ({
        inviteCode: code,
        inviteCodeIssuedAt: { toMillis: () => ISSUED_AT_MS },
    }),
}));

import { approveOrganization } from "../api/approveOrganization";
import { HttpsError } from "firebase-functions/v2/https";

const call = approveOrganization as unknown as CallHandler;

/** status 를 가진 기관 문서가 존재하는 상태를 세팅하고 트랜잭션을 실제로 실행한다. */
function seedOrg(status: string, exists = true) {
    mockOrgGet.mockResolvedValue({ exists, data: () => ({ status }) });
    mockTxGet.mockResolvedValue({ exists, data: () => ({ status }) });
    mockRunTransaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({ get: mockTxGet, update: mockTxUpdate }),
    );
}

function request(role = "superAdmin", data: Record<string, unknown> = { orgId: "org-1" }) {
    return { auth: { uid: "sa", token: { role } }, data };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockAllocate.mockResolvedValue("ABCDEF");
});

describe("approveOrganization", () => {
    it("로그인하지 않으면 거부한다", async () => {
        await expect(call({ auth: null, data: {} })).rejects.toBeInstanceOf(HttpsError);
    });

    it("superAdmin 이 아니면 거부한다", async () => {
        await expect(call(request("admin"))).rejects.toMatchObject({
            code: "permission-denied",
        });
        expect(mockRunTransaction).not.toHaveBeenCalled();
    });

    it("orgId 가 없으면 거부한다", async () => {
        await expect(call(request("superAdmin", {}))).rejects.toMatchObject({
            code: "invalid-argument",
        });
    });

    it("없는 기관이면 not-found", async () => {
        seedOrg("pending", false);

        await expect(call(request())).rejects.toMatchObject({ code: "not-found" });
        expect(mockRunTransaction).not.toHaveBeenCalled();
    });

    it("pending 기관을 승인하고 서버가 발급한 코드를 돌려준다", async () => {
        seedOrg("pending");

        const res = await call(request());

        expect(res).toEqual({
            inviteCode: "ABCDEF",
            inviteCodeIssuedAtMs: ISSUED_AT_MS,
        });
        // 승인 + 코드 + 발급 시각이 한 번의 update 로 함께 쓰인다
        expect(mockTxUpdate).toHaveBeenCalledWith(expect.anything(), {
            status: "approved",
            approvedAt: "SERVER_TS",
            inviteCode: "ABCDEF",
            inviteCodeIssuedAt: expect.anything(),
        });
    });

    it("클라이언트가 보낸 inviteCode 는 쓰지 않는다", async () => {
        seedOrg("pending");

        const res = await call(
            request("superAdmin", { orgId: "org-1", inviteCode: "HACKED" }),
        );

        expect(res.inviteCode).toBe("ABCDEF");
        expect(mockTxUpdate).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ inviteCode: "ABCDEF" }),
        );
    });

    it("이미 승인된 기관은 초대코드를 덮어쓰지 않는다", async () => {
        seedOrg("approved");

        await expect(call(request())).rejects.toMatchObject({
            code: "failed-precondition",
        });
        expect(mockTxUpdate).not.toHaveBeenCalled();
    });

    it("거절된 기관은 승인하지 않는다 (먼저 대기중으로 되돌려야 한다)", async () => {
        seedOrg("rejected");

        await expect(call(request())).rejects.toMatchObject({
            code: "failed-precondition",
        });
        expect(mockTxUpdate).not.toHaveBeenCalled();
    });

    it("코드 할당은 승인 대상 기관을 self 로 넘긴다", async () => {
        seedOrg("pending");

        await call(request());

        expect(mockAllocate).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            "org-1",
        );
    });
});
