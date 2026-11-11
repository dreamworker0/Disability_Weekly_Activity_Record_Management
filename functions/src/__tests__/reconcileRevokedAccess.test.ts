/**
 * reconcileRevokedAccess — '차단됐다고 표시된 계정'이 실제로 잠겨 있는지 매일 대조하는 작업.
 *
 * 화면에는 '차단됨'으로 보이는데 실제 접근은 열려 있는 상태는 아무도 눈치채지 못한다.
 * 그래서 다음 경계를 고정한다.
 *  - 대상은 users.status 가 disabled·resigned 인 사용자뿐이다(휴직 on_leave 는 로그인 가능 상태).
 *  - 이미 잠긴 계정에는 Auth 쓰기를 하지 않는다(멱등).
 *  - 살아 있던 계정은 claims 초기화 + refresh token 폐기 + 계정 disable 을 모두 하고 uid 를 WARNING 으로 남긴다.
 *  - 한 계정이 실패해도 나머지는 처리한다. 스케줄러는 throw 하지 않는다.
 *
 * 회수 판단은 실제 `utils/authRevocation` 을 거치고, Firestore·Auth 만 목킹한다.
 */

// ── 목킹: Firestore ────────────────────────────────────────────────────
type UserDoc = { id: string; data: Record<string, unknown> };

const store: { users: UserDoc[]; failQuery: boolean } = { users: [], failQuery: false };
const calls: { collections: string[]; wheres: unknown[][] } = { collections: [], wheres: [] };

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: (name: string) => {
            calls.collections.push(name);
            let statuses: unknown[] = [];
            const q = {
                where: (...args: unknown[]) => {
                    calls.wheres.push(args);
                    if (args[0] === "status" && args[1] === "in") statuses = args[2] as unknown[];
                    return q;
                },
                get: async () => {
                    if (store.failQuery) throw new Error("users 조회 장애");
                    const docs = store.users
                        .filter((u) => statuses.includes(u.data.status))
                        .map((u) => ({ id: u.id, get: (field: string) => u.data[field] }));
                    return { empty: docs.length === 0, size: docs.length, docs };
                },
            };
            return q;
        },
    }),
}));

// ── 목킹: Auth ─────────────────────────────────────────────────────────
/** uid → Auth 계정 상태. 없는 uid 는 auth/user-not-found. */
const authUsers: Record<string, { disabled: boolean }> = {};
/** 이 uid 의 getUser 를 일반 오류로 실패시킨다 */
const failingUids = new Set<string>();

function authError(code: string) {
    return Object.assign(new Error(code), { code });
}

const mockGetUser = jest.fn(async (uid: string) => {
    if (failingUids.has(uid)) throw authError("auth/internal-error");
    if (!(uid in authUsers)) throw authError("auth/user-not-found");
    return authUsers[uid];
});
const mockSetCustomUserClaims = jest.fn(async (_uid: string, _claims: object) => undefined);
const mockRevokeRefreshTokens = jest.fn(async (_uid: string) => undefined);
const mockUpdateUser = jest.fn(async (_uid: string, _props: object) => undefined);

jest.mock("firebase-admin/auth", () => ({
    getAuth: () => ({
        getUser: (uid: string) => mockGetUser(uid),
        setCustomUserClaims: (uid: string, claims: object) => mockSetCustomUserClaims(uid, claims),
        revokeRefreshTokens: (uid: string) => mockRevokeRefreshTokens(uid),
        updateUser: (uid: string, props: object) => mockUpdateUser(uid, props),
    }),
}));

const mockLog = jest.fn();
jest.mock("../utils/helpers", () => ({
    log: (...args: unknown[]) => mockLog(...args),
    wrapHandler: (_n: string, h: unknown) => h,
    ALREADY_REPORTED: { reported: true },
}));

import { runReconcileRevokedAccess } from "../scheduler/reconcileRevokedAccess";

function logsOf(level: string, source = "reconcileRevokedAccess") {
    return mockLog.mock.calls.filter((c) => c[0] === level && c[1] === source);
}

/** Auth 에 쓰기(회수)가 일어난 uid 목록 */
function revokedUids(): string[] {
    return mockUpdateUser.mock.calls.map((c) => c[0]).sort();
}

beforeEach(() => {
    jest.clearAllMocks();
    mockUpdateUser.mockImplementation(async () => undefined); // 개별 테스트의 구현 교체를 되돌린다
    store.users = [];
    store.failQuery = false;
    calls.collections = [];
    calls.wheres = [];
    for (const uid of Object.keys(authUsers)) delete authUsers[uid];
    failingUids.clear();
});

describe("runReconcileRevokedAccess", () => {
    it("users 에서 status 가 disabled·resigned 인 사용자만 조회한다", async () => {
        await runReconcileRevokedAccess();

        expect(calls.collections).toEqual(["users"]);
        expect(calls.wheres).toEqual([["status", "in", ["disabled", "resigned"]]]);
    });

    it("재직·휴직·승인대기 사용자는 Auth 가 살아 있어도 건드리지 않는다", async () => {
        store.users = [
            { id: "active-1", data: { status: "active" } },
            { id: "leave-1", data: { status: "on_leave" } }, // 휴직은 로그인 가능 상태
            { id: "pending-1", data: { status: "pending" } },
            { id: "nostatus-1", data: {} },
        ];
        for (const u of store.users) authUsers[u.id] = { disabled: false };

        await runReconcileRevokedAccess();

        expect(mockGetUser).not.toHaveBeenCalled();
        expect(mockUpdateUser).not.toHaveBeenCalled();
        expect(mockLog).toHaveBeenCalledWith(
            "INFO",
            "reconcileRevokedAccess",
            "회수 상태 사용자 없음 — 대조할 대상이 없다",
        );
    });

    it("차단 표시인데 살아 있는 계정만 claims·토큰·계정을 모두 회수한다", async () => {
        store.users = [
            { id: "alive-disabled", data: { status: "disabled" } },
            { id: "alive-resigned", data: { status: "resigned" } },
            { id: "locked", data: { status: "disabled" } },
        ];
        authUsers["alive-disabled"] = { disabled: false };
        authUsers["alive-resigned"] = { disabled: false };
        authUsers["locked"] = { disabled: true };

        await runReconcileRevokedAccess();

        expect(mockGetUser.mock.calls.map((c) => c[0]).sort()).toEqual(["alive-disabled", "alive-resigned", "locked"]);
        expect(revokedUids()).toEqual(["alive-disabled", "alive-resigned"]);
        for (const uid of ["alive-disabled", "alive-resigned"]) {
            expect(mockSetCustomUserClaims).toHaveBeenCalledWith(uid, {});
            expect(mockRevokeRefreshTokens).toHaveBeenCalledWith(uid);
            expect(mockUpdateUser).toHaveBeenCalledWith(uid, { disabled: true });
        }
        // 이미 잠긴 계정에는 Auth 쓰기 없음
        expect(mockSetCustomUserClaims).not.toHaveBeenCalledWith("locked", expect.anything());
        expect(mockRevokeRefreshTokens).not.toHaveBeenCalledWith("locked");
    });

    it("살아 있던 계정은 uid·status 를 WARNING 으로 남기고, 요약도 WARNING 이다", async () => {
        store.users = [
            { id: "alive", data: { status: "resigned" } },
            { id: "locked", data: { status: "disabled" } },
        ];
        authUsers["alive"] = { disabled: false };
        authUsers["locked"] = { disabled: true };

        await runReconcileRevokedAccess();

        expect(logsOf("WARNING")).toEqual([
            ["WARNING", "reconcileRevokedAccess", "차단 표시 계정이 살아 있어 회수했다", { uid: "alive", status: "resigned" }],
            [
                "WARNING",
                "reconcileRevokedAccess",
                "대조 완료: 대상 2건 (신규 회수 1, 이미 회수 1, Auth 계정 없음 0, 실패 0)",
            ],
        ]);
    });

    it("모두 이미 잠겨 있으면 Auth 쓰기 없이 INFO 요약만 남긴다(재실행해도 같다)", async () => {
        store.users = [
            { id: "l1", data: { status: "disabled" } },
            { id: "l2", data: { status: "resigned" } },
        ];
        authUsers["l1"] = { disabled: true };
        authUsers["l2"] = { disabled: true };

        await runReconcileRevokedAccess();
        await runReconcileRevokedAccess();

        expect(mockSetCustomUserClaims).not.toHaveBeenCalled();
        expect(mockRevokeRefreshTokens).not.toHaveBeenCalled();
        expect(mockUpdateUser).not.toHaveBeenCalled();
        expect(logsOf("INFO")).toEqual([
            ["INFO", "reconcileRevokedAccess", "대조 완료: 대상 2건 (신규 회수 0, 이미 회수 2, Auth 계정 없음 0, 실패 0)"],
            ["INFO", "reconcileRevokedAccess", "대조 완료: 대상 2건 (신규 회수 0, 이미 회수 2, Auth 계정 없음 0, 실패 0)"],
        ]);
    });

    it("한 번 회수한 계정은 다음 실행에서 '이미 회수'로 넘어간다", async () => {
        store.users = [{ id: "alive", data: { status: "disabled" } }];
        authUsers["alive"] = { disabled: false };
        mockUpdateUser.mockImplementation(async (uid: string, props: object) => {
            authUsers[uid] = { ...authUsers[uid], ...(props as { disabled: boolean }) };
            return undefined;
        });

        await runReconcileRevokedAccess();
        await runReconcileRevokedAccess();

        expect(mockUpdateUser).toHaveBeenCalledTimes(1);
        expect(logsOf("INFO")).toEqual([
            ["INFO", "reconcileRevokedAccess", "대조 완료: 대상 1건 (신규 회수 0, 이미 회수 1, Auth 계정 없음 0, 실패 0)"],
        ]);
    });

    it("Auth 계정이 없는 문서-only 사용자는 실패가 아니라 'Auth 계정 없음'으로 센다", async () => {
        store.users = [
            { id: "ghost", data: { status: "resigned" } },
            { id: "locked", data: { status: "disabled" } },
        ];
        authUsers["locked"] = { disabled: true };

        await runReconcileRevokedAccess();

        expect(mockUpdateUser).not.toHaveBeenCalled();
        expect(logsOf("ERROR")).toHaveLength(0);
        expect(mockLog).toHaveBeenCalledWith(
            "INFO",
            "reconcileRevokedAccess",
            "대조 완료: 대상 2건 (신규 회수 0, 이미 회수 1, Auth 계정 없음 1, 실패 0)",
        );
    });

    it("한 계정이 실패해도 나머지는 회수하고, 실패 uid 를 ERROR 로 남긴다", async () => {
        store.users = [
            { id: "boom", data: { status: "disabled" } },
            { id: "alive", data: { status: "disabled" } },
        ];
        authUsers["boom"] = { disabled: false };
        authUsers["alive"] = { disabled: false };
        failingUids.add("boom");

        await expect(runReconcileRevokedAccess()).resolves.toBeUndefined();

        expect(revokedUids()).toEqual(["alive"]);
        expect(logsOf("ERROR")).toEqual([
            ["ERROR", "reconcileRevokedAccess", "계정 회수 실패", { uid: "boom", error: "Error: auth/internal-error" }],
        ]);
        expect(mockLog).toHaveBeenCalledWith(
            "WARNING",
            "reconcileRevokedAccess",
            "대조 완료: 대상 2건 (신규 회수 1, 이미 회수 0, Auth 계정 없음 0, 실패 1)",
        );
    });

    it("회수 도중(계정 disable) 실패해도 실패로 집계되고 요약은 WARNING 이다", async () => {
        store.users = [{ id: "half", data: { status: "resigned" } }];
        authUsers["half"] = { disabled: false };
        mockUpdateUser.mockRejectedValueOnce(authError("auth/quota-exceeded"));

        await runReconcileRevokedAccess();

        expect(logsOf("ERROR")[0][3]).toEqual({ uid: "half", error: "Error: auth/quota-exceeded" });
        expect(mockLog).toHaveBeenCalledWith(
            "WARNING",
            "reconcileRevokedAccess",
            "대조 완료: 대상 1건 (신규 회수 0, 이미 회수 0, Auth 계정 없음 0, 실패 1)",
        );
    });

    // role 을 보지 않는다 — 회수의 정본은 status 하나다. superAdmin 이라고 예외를 두는 분기는 없다.
    it("역할과 무관하게 status 만으로 판단한다 (superAdmin 예외 없음)", async () => {
        store.users = [
            { id: "sa", data: { status: "disabled", role: "superAdmin" } },
            { id: "sa-active", data: { status: "active", role: "superAdmin" } },
        ];
        authUsers["sa"] = { disabled: false };
        authUsers["sa-active"] = { disabled: false };

        await runReconcileRevokedAccess();

        expect(revokedUids()).toEqual(["sa"]);
    });

    it("users 조회가 실패해도 throw 하지 않고 ERROR 로 남긴다 (다음 실행이 다시 잡는다)", async () => {
        store.failQuery = true;

        await expect(runReconcileRevokedAccess()).resolves.toBeUndefined();

        expect(mockGetUser).not.toHaveBeenCalled();
        expect(mockLog).toHaveBeenCalledWith("ERROR", "reconcileRevokedAccess", "대조 실패", {
            error: "users 조회 장애",
        });
    });
});
