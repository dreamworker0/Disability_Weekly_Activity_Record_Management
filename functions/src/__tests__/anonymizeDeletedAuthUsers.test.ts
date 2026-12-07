/**
 * anonymizeDeletedAuthUsers — Auth 계정이 삭제된 사용자의 users 문서를 매일 익명화하는 정비 작업.
 *
 * 예전 1세대 Auth 트리거 `onUserDelete` 를 대신한다(Gen1 이 nodejs24 를 막아서 — R21).
 * 고정하는 경계:
 *  - Auth 에 없는 uid 만 익명화한다. 비활성(disabled) 계정은 Auth 에 존재하므로 건드리지 않는다.
 *  - 익명화 값은 예전 onUserDelete 와 같다(role·organizationId 를 비운다).
 *  - 이미 익명화된 문서(deletedAt 있음)는 Auth 조회 대상에서도 뺀다(매일 다시 쓰지 않게).
 *  - Auth 조회는 100개씩 나눠 한다(Admin SDK 제한).
 *  - 대상이 상한을 넘으면 하나도 쓰지 않고 경보만 낸다(익명화는 되돌릴 수 없다).
 *  - 한 건이 실패해도 나머지는 처리하고, 작업은 throw 하지 않는다.
 */
type UserDoc = { id: string; data: Record<string, unknown> };

const store: { users: UserDoc[]; failQuery: boolean } = { users: [], failQuery: false };
const selected: string[][] = [];
const mockUpdate = jest.fn(async (_path: string, _data: Record<string, unknown>) => undefined);

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: (name: string) => ({
            select: (...fields: string[]) => {
                selected.push(fields);
                return {
                    get: async () => {
                        if (store.failQuery) throw new Error("users 조회 장애");
                        const docs = store.users.map((u) => ({ id: u.id, get: (f: string) => u.data[f] }));
                        return { size: docs.length, docs };
                    },
                };
            },
            doc: (id: string) => ({
                update: (data: Record<string, unknown>) => mockUpdate(`${name}/${id}`, data),
            }),
        }),
    }),
    FieldValue: { serverTimestamp: () => "SERVER_TS" },
}));

/** Auth 에 존재하는 uid */
const authUids = new Set<string>();
const mockGetUsers = jest.fn(async (ids: { uid: string }[]) => ({
    users: ids.filter((i) => authUids.has(i.uid)).map((i) => ({ uid: i.uid })),
    notFound: ids.filter((i) => !authUids.has(i.uid)),
}));
jest.mock("firebase-admin/auth", () => ({
    getAuth: () => ({ getUsers: (ids: { uid: string }[]) => mockGetUsers(ids) }),
}));

const mockLog = jest.fn();
jest.mock("../utils/helpers", () => ({ log: (...a: unknown[]) => mockLog(...a) }));
const mockDiscord = jest.fn(async (_opts: unknown) => undefined);
jest.mock("../utils/discord", () => ({ sendDiscordAlert: (o: unknown) => mockDiscord(o) }));

import { runAnonymizeDeletedAuthUsers, MAX_ANONYMIZE_PER_RUN } from "../scheduler/anonymizeDeletedAuthUsers";

function user(id: string, data: Record<string, unknown> = {}, inAuth = true): UserDoc {
    if (inAuth) authUids.add(id);
    return { id, data };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockUpdate.mockImplementation(async () => undefined);
    store.users = [];
    store.failQuery = false;
    selected.length = 0;
    authUids.clear();
});

describe("anonymizeDeletedAuthUsers", () => {
    it("Auth 계정이 없는 uid 만 예전 onUserDelete 와 같은 값으로 익명화한다", async () => {
        store.users = [
            user("alive", { status: "active" }),
            user("disabled-but-exists", { status: "disabled" }), // 비활성은 Auth 에 있다
            user("gone", { status: "active" }, false),
        ];

        const r = await runAnonymizeDeletedAuthUsers();

        expect(mockUpdate).toHaveBeenCalledTimes(1);
        expect(mockUpdate).toHaveBeenCalledWith("users/gone", {
            name: "*** (탈퇴된 사용자)",
            email: "deleted-user-gone@example.com",
            phone: "***-****-****",
            status: "disabled",
            role: null,
            organizationId: null,
            photoURL: "",
            deletedAt: "SERVER_TS",
        });
        expect(r).toMatchObject({ scanned: 3, checked: 3, orphaned: 1, anonymized: 1, failed: 0, aborted: false });
        expect(mockLog).toHaveBeenCalledWith("INFO", "anonymizeDeletedAuthUsers", "유저 익명화 처리 완료", { uid: "gone" });
    });

    it("이미 익명화된 문서(deletedAt 있음)는 Auth 조회에서도 뺀다", async () => {
        store.users = [
            user("old", { deletedAt: { seconds: 1 } }, false),
            user("alive"),
        ];

        const r = await runAnonymizeDeletedAuthUsers();

        expect(mockGetUsers).toHaveBeenCalledWith([{ uid: "alive" }]);
        expect(mockUpdate).not.toHaveBeenCalled();
        expect(r).toMatchObject({ scanned: 2, checked: 1, orphaned: 0 });
    });

    it("users 는 deletedAt 만 읽는다 (문서 전체를 끌어오지 않는다)", async () => {
        store.users = [user("a")];
        await runAnonymizeDeletedAuthUsers();
        expect(selected).toEqual([["deletedAt"]]);
    });

    it("Auth 조회는 100개씩 나눠 한다 (getUsers 제한)", async () => {
        store.users = Array.from({ length: 250 }, (_, i) => user(`u${i}`));

        await runAnonymizeDeletedAuthUsers();

        expect(mockGetUsers.mock.calls.map(([ids]) => ids.length)).toEqual([100, 100, 50]);
    });

    it("대상 0건도 INFO 로 남긴다 ('실행 안 됨' 과 구분)", async () => {
        store.users = [user("a"), user("b")];

        await runAnonymizeDeletedAuthUsers();

        expect(mockUpdate).not.toHaveBeenCalled();
        expect(mockLog).toHaveBeenCalledWith("INFO", "anonymizeDeletedAuthUsers", expect.stringContaining("대상 없음"));
    });

    it(`대상이 상한(${MAX_ANONYMIZE_PER_RUN}건)을 넘으면 하나도 쓰지 않고 ERROR + 경보만 낸다`, async () => {
        store.users = Array.from({ length: MAX_ANONYMIZE_PER_RUN + 1 }, (_, i) => user(`gone${i}`, {}, false));

        const r = await runAnonymizeDeletedAuthUsers();

        expect(mockUpdate).not.toHaveBeenCalled();
        expect(r).toMatchObject({ orphaned: MAX_ANONYMIZE_PER_RUN + 1, anonymized: 0, aborted: true });
        expect(mockLog).toHaveBeenCalledWith("ERROR", "anonymizeDeletedAuthUsers", expect.stringContaining("상한"), expect.anything());
        expect(mockDiscord).toHaveBeenCalledTimes(1);
    });

    it("상한과 같은 수는 처리한다 (경계)", async () => {
        store.users = Array.from({ length: MAX_ANONYMIZE_PER_RUN }, (_, i) => user(`gone${i}`, {}, false));

        const r = await runAnonymizeDeletedAuthUsers();

        expect(mockUpdate).toHaveBeenCalledTimes(MAX_ANONYMIZE_PER_RUN);
        expect(r.aborted).toBe(false);
        expect(mockDiscord).not.toHaveBeenCalled();
    });

    it("한 건이 실패해도 나머지는 처리하고 ERROR 로 남기며 throw 하지 않는다", async () => {
        store.users = [user("g1", {}, false), user("g2", {}, false)];
        mockUpdate.mockImplementation(async (path: string) => {
            if (path === "users/g1") throw new Error("NOT_FOUND");
            return undefined;
        });

        const r = await runAnonymizeDeletedAuthUsers();

        expect(r).toMatchObject({ anonymized: 1, failed: 1 });
        expect(mockLog).toHaveBeenCalledWith("ERROR", "anonymizeDeletedAuthUsers", "유저 익명화 실패", { uid: "g1", error: "Error: NOT_FOUND" });
        expect(mockLog).toHaveBeenCalledWith("ERROR", "anonymizeDeletedAuthUsers", expect.stringContaining("실패 1"));
    });

    it("조회 자체가 실패해도 throw 하지 않고 ERROR 로 남긴다", async () => {
        store.failQuery = true;

        await expect(runAnonymizeDeletedAuthUsers()).resolves.toMatchObject({ failed: 1 });
        expect(mockLog).toHaveBeenCalledWith("ERROR", "anonymizeDeletedAuthUsers", "익명화 대조 실패", { error: "users 조회 장애" });
    });
});
