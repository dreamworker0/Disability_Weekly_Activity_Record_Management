/**
 * syncCustomClaims 단위 테스트.
 *
 * 핵심 회귀: **문서 before/after 가 아니라 실제 Auth claims 를 근거로 판단**해야 한다.
 * 예전 트리거는 문서의 role/organizationId 가 그대로면 조기 return 했기 때문에,
 * claims 가 어긋난 계정(설정된 적 없음 / 외부에서 초기화됨 / 이전 쓰기 실패)은
 * 문서를 몇 번을 저장해도 영구히 복구되지 않았다.
 *
 * firebase-admin/auth 를 목킹해 에뮬레이터 없이 CI(`npm test`)에서 실행된다.
 */
const mockGetUser = jest.fn();
const mockSetCustomUserClaims = jest.fn().mockResolvedValue(undefined);

jest.mock("firebase-admin/auth", () => ({
    getAuth: () => ({
        getUser: (...args: unknown[]) => mockGetUser(...args),
        setCustomUserClaims: (...args: unknown[]) => mockSetCustomUserClaims(...args),
    }),
}));

import { syncCustomClaims, desiredClaims } from "../utils/customClaims";

/** code 프로퍼티를 갖는 Auth 에러 흉내 */
function authError(code: string) {
    return Object.assign(new Error(code), { code });
}

describe("desiredClaims", () => {
    it("role 이 없으면 employee, organizationId 가 없으면 null 로 채운다", () => {
        expect(desiredClaims({})).toEqual({ role: "employee", orgId: null });
    });

    it("문서가 없으면(삭제) 빈 claims 를 목표로 한다", () => {
        expect(desiredClaims(null)).toEqual({});
    });

    it("문서 값을 그대로 옮긴다", () => {
        expect(desiredClaims({ role: "admin", organizationId: "org-1" }))
            .toEqual({ role: "admin", orgId: "org-1" });
    });
});

describe("syncCustomClaims", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockSetCustomUserClaims.mockResolvedValue(undefined);
    });

    it("claims 가 이미 일치하면 쓰지 않는다", async () => {
        mockGetUser.mockResolvedValue({ customClaims: { role: "admin", orgId: "org-1" } });

        const result = await syncCustomClaims("u1", { role: "admin", organizationId: "org-1" });

        expect(result).toBe("in-sync");
        expect(mockSetCustomUserClaims).not.toHaveBeenCalled();
    });

    // ⭐ 이 케이스가 예전 구현이 놓치던 구멍이다.
    it("문서가 그대로여도 claims 가 비어 있으면 다시 설정한다", async () => {
        mockGetUser.mockResolvedValue({ customClaims: undefined });

        const result = await syncCustomClaims("u1", { role: "admin", organizationId: "org-1" });

        expect(result).toBe("updated");
        expect(mockSetCustomUserClaims).toHaveBeenCalledWith("u1", { role: "admin", orgId: "org-1" });
    });

    it("claims 가 다른 값으로 어긋나 있으면 문서 기준으로 되돌린다", async () => {
        mockGetUser.mockResolvedValue({ customClaims: { role: "employee", orgId: "org-옛날" } });

        const result = await syncCustomClaims("u1", { role: "admin", organizationId: "org-1" });

        expect(result).toBe("updated");
        expect(mockSetCustomUserClaims).toHaveBeenCalledWith("u1", { role: "admin", orgId: "org-1" });
    });

    it("목표에 없는 키가 남아 있으면 전체 교체로 걷어낸다", async () => {
        mockGetUser.mockResolvedValue({
            customClaims: { role: "admin", orgId: "org-1", 유령키: true },
        });

        const result = await syncCustomClaims("u1", { role: "admin", organizationId: "org-1" });

        expect(result).toBe("updated");
        expect(mockSetCustomUserClaims).toHaveBeenCalledWith("u1", { role: "admin", orgId: "org-1" });
    });

    it("문서가 삭제되면 claims 를 비운다", async () => {
        mockGetUser.mockResolvedValue({ customClaims: { role: "admin", orgId: "org-1" } });

        const result = await syncCustomClaims("u1", null);

        expect(result).toBe("cleared");
        expect(mockSetCustomUserClaims).toHaveBeenCalledWith("u1", {});
    });

    it("이미 비어 있는 계정의 문서가 삭제되면 쓰지 않는다", async () => {
        mockGetUser.mockResolvedValue({ customClaims: {} });

        const result = await syncCustomClaims("u1", null);

        expect(result).toBe("in-sync");
        expect(mockSetCustomUserClaims).not.toHaveBeenCalled();
    });

    it("Auth 계정이 없으면 재시도 없이 끝낸다", async () => {
        mockGetUser.mockRejectedValue(authError("auth/user-not-found"));

        const result = await syncCustomClaims("없는사람", { role: "admin", organizationId: "org-1" });

        expect(result).toBe("no-auth-user");
        expect(mockGetUser).toHaveBeenCalledTimes(1);
        expect(mockSetCustomUserClaims).not.toHaveBeenCalled();
    });

    it("일시적 장애는 재시도해서 결국 설정한다", async () => {
        mockGetUser
            .mockRejectedValueOnce(authError("auth/internal-error"))
            .mockResolvedValue({ customClaims: {} });

        const result = await syncCustomClaims("u1", { role: "admin", organizationId: "org-1" });

        expect(result).toBe("updated");
        expect(mockGetUser).toHaveBeenCalledTimes(2);
        expect(mockSetCustomUserClaims).toHaveBeenCalledWith("u1", { role: "admin", orgId: "org-1" });
    });

    it("일시적 장애가 재시도 한도까지 계속되면 에러를 올린다", async () => {
        mockGetUser.mockRejectedValue(authError("auth/network-request-failed"));

        await expect(
            syncCustomClaims("u1", { role: "admin", organizationId: "org-1" }, { maxAttempts: 2 })
        ).rejects.toThrow("auth/network-request-failed");
        expect(mockGetUser).toHaveBeenCalledTimes(2);
    });

    it("일시적이지 않은 에러는 재시도하지 않고 즉시 올린다", async () => {
        mockGetUser.mockRejectedValue(authError("auth/invalid-uid"));

        await expect(
            syncCustomClaims("u1", { role: "admin", organizationId: "org-1" })
        ).rejects.toThrow("auth/invalid-uid");
        expect(mockGetUser).toHaveBeenCalledTimes(1);
    });
});
