/**
 * purgeOrganizationNow 단위 테스트 — 슈퍼관리자 즉시 영구 삭제의 경계.
 *
 * 예전 클라이언트 경로는 기관 문서·users 만 지워 업무 데이터를 영구 고아로 남겼다. 이제 서버가
 * 자동 파기와 같은 purgeOrganization 을 부른다. 되돌릴 수 없는 작업이므로 못 박는 것:
 *  1. superAdmin 만 — claims 와 문서 역할을 둘 다 본다, 비활성 계정은 거부
 *  2. soft delete(deleted/withdrawn)를 거친 기관만 — 운영 중인 기관을 한 번에 지울 수 없다
 *  3. 레이트리밋은 저장소 장애 때도 우회되지 않는다(failClosed)
 *  4. 파기 실패는 internal 로 드러나고, 행위자(uid)가 파기 기록에 남는다
 */
type CallHandler = (request: unknown) => Promise<{ success: boolean; purgedCount: number; revokedUsers: number }>;

const mockUserGet = jest.fn();
const mockOrgGet = jest.fn();
const mockPurge = jest.fn();
const mockAssertActive = jest.fn();
const mockRateLimit = jest.fn();

jest.mock("firebase-functions/v2/https", () => {
    class HttpsError extends Error {
        code: string;
        constructor(code: string, message: string) {
            super(message);
            this.code = code;
        }
    }
    return { HttpsError, onCall: (_opts: unknown, handler: CallHandler) => handler };
});

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: (name: string) => ({
            doc: (id: string) => ({ id, path: `${name}/${id}`, get: name === "users" ? mockUserGet : mockOrgGet }),
        }),
    }),
}));

jest.mock("../utils/rateLimit", () => ({ checkRateLimitByUid: (...a: unknown[]) => mockRateLimit(...a) }));
jest.mock("../utils/constants", () => ({
    getRateLimits: jest.fn().mockResolvedValue({ max: 10, windowSec: 3600 }),
}));
jest.mock("../utils/callerGuard", () => ({ assertCallerActive: (...a: unknown[]) => mockAssertActive(...a) }));
jest.mock("../utils/purgeOrganization", () => ({ purgeOrganization: (...a: unknown[]) => mockPurge(...a) }));
// wrapHandler 는 핸들러를 그대로 돌려준다 — 래퍼 동작은 wrapHandlerReporting.test 가 본다.
jest.mock("../utils/helpers", () => ({ log: jest.fn(), wrapHandler: (_name: string, h: unknown) => h, ALREADY_REPORTED: { reported: true } }));

import { purgeOrganizationNow } from "../api/purgeOrganizationNow";

const call = purgeOrganizationNow as unknown as CallHandler;

function request(role = "superAdmin", data: Record<string, unknown> = { orgId: "org-1" }) {
    return { auth: { uid: "sa-1", token: { role } }, data };
}

function seed({ callerRole = "superAdmin", orgStatus = "withdrawn" as string | null } = {}) {
    mockUserGet.mockResolvedValue({ data: () => ({ role: callerRole, status: "active" }) });
    mockOrgGet.mockResolvedValue({
        exists: orgStatus !== null,
        get: (field: string) => (field === "status" ? orgStatus : undefined),
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    mockAssertActive.mockResolvedValue(undefined);
    mockRateLimit.mockResolvedValue(undefined);
    mockPurge.mockResolvedValue({ total: 42, text: "beneficiaries 2건", revokedUsers: 3 });
});

describe("purgeOrganizationNow", () => {
    it("탈퇴 기관을 자동 파기와 같은 함수로 지우고, 행위자를 파기 기록에 남긴다", async () => {
        seed();
        const res = await call(request());

        expect(mockPurge).toHaveBeenCalledTimes(1);
        const [orgRef, actor] = mockPurge.mock.calls[0];
        expect(orgRef.path).toBe("organizations/org-1");
        expect(actor).toEqual({ actorUid: "sa-1", actorRole: "superAdmin" });
        expect(res).toEqual({ success: true, purgedCount: 42, revokedUsers: 3 });
    });

    it("삭제(deleted) 상태 기관도 지운다", async () => {
        seed({ orgStatus: "deleted" });
        await call(request());
        expect(mockPurge).toHaveBeenCalledTimes(1);
    });

    it.each(["approved", "pending", "rejected"])("%s 기관은 지우지 않는다 — soft delete 를 먼저 거쳐야 한다", async status => {
        seed({ orgStatus: status });
        await expect(call(request())).rejects.toMatchObject({ code: "failed-precondition" });
        expect(mockPurge).not.toHaveBeenCalled();
    });

    it("없는 기관은 not-found", async () => {
        seed({ orgStatus: null });
        await expect(call(request())).rejects.toMatchObject({ code: "not-found" });
        expect(mockPurge).not.toHaveBeenCalled();
    });

    it("비로그인은 unauthenticated", async () => {
        await expect(call({ data: { orgId: "org-1" } })).rejects.toMatchObject({ code: "unauthenticated" });
    });

    it("claims 가 superAdmin 이 아니면 거부한다 (기관 admin 포함)", async () => {
        seed();
        await expect(call(request("admin"))).rejects.toMatchObject({ code: "permission-denied" });
        expect(mockRateLimit).not.toHaveBeenCalled();
        expect(mockPurge).not.toHaveBeenCalled();
    });

    it("claims 는 superAdmin 이어도 문서 역할이 강등됐으면 거부한다 (claims 지연)", async () => {
        seed({ callerRole: "admin" });
        await expect(call(request())).rejects.toMatchObject({ code: "permission-denied" });
        expect(mockPurge).not.toHaveBeenCalled();
    });

    it("비활성 계정의 남은 토큰으로는 부를 수 없다", async () => {
        seed();
        const err = Object.assign(new Error("비활성"), { code: "permission-denied" });
        mockAssertActive.mockRejectedValue(err);
        await expect(call(request())).rejects.toMatchObject({ code: "permission-denied" });
        expect(mockPurge).not.toHaveBeenCalled();
    });

    it("레이트리밋은 failClosed 로 건다 — 저장소 장애가 상한 우회가 되지 않게", async () => {
        seed();
        await call(request());
        expect(mockRateLimit).toHaveBeenCalledWith("purgeOrganizationNow", "sa-1", 10, 3600, { failClosed: true });
    });

    it("orgId 에 경로 구분자를 넣을 수 없다", async () => {
        seed();
        await expect(call(request("superAdmin", { orgId: "a/b" }))).rejects.toMatchObject({ code: "invalid-argument" });
        expect(mockPurge).not.toHaveBeenCalled();
    });

    it("파기 도중 실패하면 internal 로 드러낸다 (기관 문서는 purgeOrganization 이 남긴다)", async () => {
        seed();
        mockPurge.mockRejectedValue(new Error("bulk writer failed"));
        await expect(call(request())).rejects.toMatchObject({ code: "internal" });
    });
});
