/**
 * restoreUser — 비활성 계정 복원이 기존 문서를 망가뜨리지 않는가.
 *
 * disableUser 는 users 문서를 지우지 않고 status 만 'disabled' 로 바꾼다. 예전 복원은 그 문서를
 * merge 없이 통째로 덮어써서 ① 다른 필드가 사라지고 ② 화면이 role 을 넘기지 않으니 관리자가
 * 직원으로 강등됐으며 ③ 대상이 superAdmin 이어도 덮어썼다.
 */
type CallHandler = (request: unknown) => Promise<{ success: boolean; uid: string; name: string }>;

const mockUserGet = jest.fn();
const mockUserSet = jest.fn();
const mockOrgGet = jest.fn();
const mockGetUserByEmail = jest.fn();
const mockUpdateUser = jest.fn();
const mockSetClaims = jest.fn();
const mockAssertActive = jest.fn();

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
            doc: (id: string) => name === "organizations"
                ? { get: mockOrgGet }
                : { get: () => mockUserGet(id), set: (...a: unknown[]) => mockUserSet(id, ...a) },
        }),
    }),
    FieldValue: { serverTimestamp: () => "SERVER_TS", delete: () => "DELETE" },
}));
jest.mock("firebase-admin/auth", () => ({
    getAuth: () => ({
        getUserByEmail: (...a: unknown[]) => mockGetUserByEmail(...a),
        updateUser: (...a: unknown[]) => mockUpdateUser(...a),
        setCustomUserClaims: (...a: unknown[]) => mockSetClaims(...a),
    }),
}));
jest.mock("../utils/callerGuard", () => ({ assertCallerActive: (...a: unknown[]) => mockAssertActive(...a) }));

import { restoreUser } from "../api/restoreUser";
import { HttpsError } from "firebase-functions/v2/https";

const call = restoreUser as unknown as CallHandler;
const req = (data: Record<string, unknown>, role = "superAdmin") => ({ auth: { uid: "sa", token: { role } }, data });
const DATA = { email: "kim@example.com", organizationId: "org-1" };

/** 호출자(sa)와 대상(target) 문서를 세팅한다 */
function seed(target: Record<string, unknown> | null, { disabled = true } = {}) {
    mockUserGet.mockImplementation(async (id: string) =>
        id === "sa"
            ? { exists: true, data: () => ({ role: "superAdmin", status: "active" }) }
            : { exists: target !== null, data: () => target ?? undefined });
    mockGetUserByEmail.mockResolvedValue({ uid: "target", disabled, displayName: "김직원" });
}

beforeEach(() => {
    jest.clearAllMocks();
    mockOrgGet.mockResolvedValue({ exists: true, data: () => ({ status: "approved" }) });
    mockAssertActive.mockResolvedValue(undefined);
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
});

describe("restoreUser", () => {
    it("비활성 관리자를 복원하면 기존 문서에 병합하고 역할(admin)을 유지한다", async () => {
        seed({ role: "admin", status: "disabled", name: "김관리", phone: "010-0000-0000", organizationId: "org-1" });
        await call(req(DATA));

        expect(mockUserSet).toHaveBeenCalledWith("target", expect.objectContaining({
            role: "admin", status: "active", disabledAt: "DELETE", organizationId: "org-1", name: "김관리",
        }), { merge: true });
        expect(mockSetClaims).toHaveBeenCalledWith("target", { role: "admin", orgId: "org-1" });
        expect(mockUpdateUser).toHaveBeenCalledWith("target", { disabled: false });
    });

    it("문서가 없으면 새로 만든다 (기관 영구삭제로 문서가 사라진 경우)", async () => {
        seed(null);
        await call(req(DATA));
        const [, data, opts] = mockUserSet.mock.calls[0];
        expect(opts).toBeUndefined();
        expect(data).toMatchObject({ role: "employee", status: "active", organizationId: "org-1", createdAt: "SERVER_TS" });
    });

    it("대상이 superAdmin 이면 거부한다 — 운영자 계정을 기관 직원으로 덮어쓰지 않는다", async () => {
        seed({ role: "superAdmin", status: "disabled" });
        await expect(call(req(DATA))).rejects.toMatchObject({ code: "permission-denied" });
        expect(mockUserSet).not.toHaveBeenCalled();
        expect(mockUpdateUser).not.toHaveBeenCalled();
    });

    it("이미 활성인 계정은 건드리지 않는다", async () => {
        seed({ role: "employee", status: "active" }, { disabled: false });
        await expect(call(req(DATA))).rejects.toMatchObject({ code: "already-exists" });
        expect(mockUserSet).not.toHaveBeenCalled();
    });

    it("claims 가 superAdmin 이 아니면 문서를 읽기 전에 거부한다", async () => {
        seed({ role: "employee", status: "disabled" });
        await expect(call(req(DATA, "admin"))).rejects.toMatchObject({ code: "permission-denied" });
        expect(mockUserGet).not.toHaveBeenCalled();
    });

    it("비활성 운영자의 남은 토큰으로는 복원할 수 없다", async () => {
        seed({ role: "employee", status: "disabled" });
        // 실제 assertCallerActive 처럼 HttpsError 로 던진다 — 일반 Error 는 internal 로 바뀐다
        mockAssertActive.mockRejectedValue(new HttpsError("permission-denied", "비활성화된 계정은 이 작업을 할 수 없습니다."));
        await expect(call(req(DATA))).rejects.toMatchObject({ code: "permission-denied" });
        expect(mockUserSet).not.toHaveBeenCalled();
    });
});
