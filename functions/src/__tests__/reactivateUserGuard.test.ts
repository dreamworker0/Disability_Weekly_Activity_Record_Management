/**
 * reactivateUser — 접근 **복원** 경계 단위 테스트.
 *
 * ## 왜 이 파일이 필요한가
 *
 * `reactivateUser` 를 검증하는 것은 `reactivateUser.emulator.test.ts` 뿐이었고, 그 파일은
 * **CI 에서 한 번도 실행되지 않는다** (`functions/package.json` 의 jest 설정이 경로에
 * `emulator` 가 들어간 파일을 `testPathIgnorePatterns` 로 제외한다). 즉 이 함수의 권한
 * 경계는 **관문이 하나도 없는 상태**였다.
 *
 * 가벼운 함수도 아니다. `reactivateUser` 는 Auth 계정을 다시 열고 **Custom Claims 를
 * 복원**한다 — `firestore.rules` 가 보는 것이 바로 그 claims 이므로(ADR-0016), 이 함수를
 * 잘못 부를 수 있으면 회수했던 접근이 되살아난다. 형제인 `disableUser` 는
 * `disableUserPrivilegeGuard.test.ts` 로 CI 관문을 갖고 있는데 역방향만 비어 있었다.
 *
 * 에뮬레이터 테스트는 지우지 않았다(실제 Auth 왕복까지 보는 더 깊은 검증이라 로컬
 * `npm run test:emulator` 로 계속 돌린다). 다만 **경계 판정은 이 파일이 관문**이다.
 */
type CallHandler = (request: unknown) => Promise<{ success: boolean }>;

const mockUserGet = jest.fn();
const mockUserUpdate = jest.fn();
const mockUpdateUser = jest.fn();
const mockSetCustomUserClaims = jest.fn();

// 호출자 유효성(비활성화·토큰 폐기) 검사는 callerGuard.test.ts 가 따로 본다 — 여기서는 통과시킨다.
jest.mock("../utils/callerGuard", () => ({ assertCallerActive: jest.fn().mockResolvedValue(undefined) }));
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
            doc: (id: string) => ({
                get: () => mockUserGet(id),
                update: (data: unknown) => mockUserUpdate(id, data),
            }),
        }),
    }),
}));

jest.mock("firebase-admin/auth", () => ({
    getAuth: () => ({
        updateUser: (...args: unknown[]) => mockUpdateUser(...args),
        setCustomUserClaims: (...args: unknown[]) => mockSetCustomUserClaims(...args),
    }),
}));

import { reactivateUser } from "../api/reactivateUser";

const call = reactivateUser as unknown as CallHandler;

const CALLER = "caller-uid";
const TARGET = "target-uid";

/** users 문서 조회를 uid → 문서 데이터 맵으로 세팅한다. */
function seedUsers(docs: Record<string, Record<string, unknown> | null>) {
    mockUserGet.mockImplementation(async (id: string) => {
        const data = docs[id];
        return { exists: data !== null && data !== undefined, data: () => data ?? undefined };
    });
}

function request(uid = CALLER, target = TARGET) {
    return { auth: { uid, token: {} }, data: { uid: target } };
}

/** HttpsError 의 code 를 뽑는다. */
async function codeOf(promise: Promise<unknown>): Promise<string> {
    try {
        await promise;
        return "NO_ERROR";
    } catch (err) {
        return (err as { code?: string }).code ?? "UNKNOWN";
    }
}

beforeEach(() => {
    jest.clearAllMocks();
    mockUserUpdate.mockResolvedValue(undefined);
    mockUpdateUser.mockResolvedValue(undefined);
    mockSetCustomUserClaims.mockResolvedValue(undefined);
});

describe("reactivateUser — 정상 복원", () => {
    it("같은 기관 admin 은 직원의 접근을 되살린다 (Auth 재개방 + claims 복원 + status)", async () => {
        seedUsers({
            [CALLER]: { role: "admin", organizationId: "org-A" },
            [TARGET]: { role: "employee", organizationId: "org-A", status: "disabled" },
        });

        const res = await call(request());

        expect(res.success).toBe(true);
        expect(mockUpdateUser).toHaveBeenCalledWith(TARGET, { disabled: false });
        // rules 가 보는 것은 status 가 아니라 claims 다 (ADR-0016) — 복원의 핵심이 이것이다.
        expect(mockSetCustomUserClaims).toHaveBeenCalledWith(TARGET, { role: "employee", orgId: "org-A" });
        expect(mockUserUpdate).toHaveBeenCalledWith(TARGET, expect.objectContaining({ status: "active" }));
    });

    it("비활성화 흔적(disabledAt·resignedAt·휴직)을 함께 지운다", async () => {
        seedUsers({
            [CALLER]: { role: "admin", organizationId: "org-A" },
            [TARGET]: { role: "employee", organizationId: "org-A", status: "resigned" },
        });

        await call(request());

        expect(mockUserUpdate).toHaveBeenCalledWith(TARGET, {
            status: "active",
            disabledAt: null,
            resignedAt: null,
            onLeaveAt: null,
            leaveReason: "",
        });
    });

    it("문서에 role 이 없으면 employee 로 복원한다 (권한을 올리지 않는다)", async () => {
        seedUsers({
            [CALLER]: { role: "admin", organizationId: "org-A" },
            [TARGET]: { organizationId: "org-A", status: "disabled" },
        });

        await call(request());

        expect(mockSetCustomUserClaims).toHaveBeenCalledWith(TARGET, { role: "employee", orgId: "org-A" });
    });

    it("superAdmin 은 다른 기관 직원도 되살릴 수 있다 (플랫폼 경로)", async () => {
        seedUsers({
            [CALLER]: { role: "superAdmin", organizationId: "org-Z" },
            [TARGET]: { role: "employee", organizationId: "org-A", status: "disabled" },
        });

        await expect(call(request())).resolves.toEqual({ success: true });
    });
});

describe("reactivateUser — 권한 경계", () => {
    it("employee 는 호출할 수 없다", async () => {
        seedUsers({
            [CALLER]: { role: "employee", organizationId: "org-A" },
            [TARGET]: { role: "employee", organizationId: "org-A" },
        });

        expect(await codeOf(call(request()))).toBe("permission-denied");
        expect(mockSetCustomUserClaims).not.toHaveBeenCalled();
    });

    it("교차 기관 재활성화는 차단된다", async () => {
        seedUsers({
            [CALLER]: { role: "admin", organizationId: "org-A" },
            [TARGET]: { role: "employee", organizationId: "org-B" },
        });

        expect(await codeOf(call(request()))).toBe("permission-denied");
        expect(mockUpdateUser).not.toHaveBeenCalled();
    });

    /**
     * 빈 값끼리 `!==` 비교는 통과한다 — 익명화된 사용자는 organizationId 가 null 이다.
     * `disableUser` 에서 실제로 뚫렸던 구멍의 역방향.
     */
    it("호출자 organizationId 가 없으면 admin 경로가 막힌다", async () => {
        seedUsers({
            [CALLER]: { role: "admin", organizationId: null },
            [TARGET]: { role: "employee", organizationId: null },
        });

        expect(await codeOf(call(request()))).toBe("permission-denied");
        expect(mockSetCustomUserClaims).not.toHaveBeenCalled();
    });

    it("기관 admin 은 superAdmin 을 되살릴 수 없다 (권한 상승 차단)", async () => {
        // addSuperAdmin 이 기관 멤버를 제자리 승격하므로 superAdmin 도 organizationId 를 가진다.
        seedUsers({
            [CALLER]: { role: "admin", organizationId: "org-A" },
            [TARGET]: { role: "superAdmin", organizationId: "org-A", status: "disabled" },
        });

        expect(await codeOf(call(request()))).toBe("permission-denied");
        expect(mockSetCustomUserClaims).not.toHaveBeenCalled();
    });

    it("자기 자신은 처리할 수 없다", async () => {
        seedUsers({ [CALLER]: { role: "admin", organizationId: "org-A" } });

        expect(await codeOf(call(request(CALLER, CALLER)))).toBe("failed-precondition");
        expect(mockUserGet).not.toHaveBeenCalled();
    });

    it("비로그인 호출은 거부된다", async () => {
        expect(await codeOf(call({ auth: null, data: { uid: TARGET } }))).toBe("unauthenticated");
    });

    it("대상 사용자 문서가 없으면 not-found 다", async () => {
        seedUsers({ [CALLER]: { role: "admin", organizationId: "org-A" }, [TARGET]: null });

        expect(await codeOf(call(request()))).toBe("not-found");
        expect(mockUpdateUser).not.toHaveBeenCalled();
    });

    it("uid 가 문서 ID 형태가 아니면 거부한다 (callable 입력 검증)", async () => {
        seedUsers({ [CALLER]: { role: "admin", organizationId: "org-A" } });

        expect(await codeOf(call({ auth: { uid: CALLER, token: {} }, data: { uid: "a/b/c" } })))
            .toBe("invalid-argument");
    });

    it("Auth 계정이 없으면 not-found 로 바꿔 알린다 (문서만 되살리지 않는다)", async () => {
        seedUsers({
            [CALLER]: { role: "admin", organizationId: "org-A" },
            [TARGET]: { role: "employee", organizationId: "org-A" },
        });
        mockUpdateUser.mockRejectedValue(Object.assign(new Error("no user"), { code: "auth/user-not-found" }));

        expect(await codeOf(call(request()))).toBe("not-found");
        // Auth 복원에 실패했으면 문서 status 도 건드리지 않아야 한다 (불일치 방지)
        expect(mockUserUpdate).not.toHaveBeenCalled();
    });
});
