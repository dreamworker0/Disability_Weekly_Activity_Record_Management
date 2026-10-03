/**
 * 기관 탈퇴·영구삭제가 같은 기관 소속 superAdmin 의 권한을 박탈하지 않는지.
 *
 * addSuperAdmin 은 기존 기관 멤버를 제자리 승격하므로 superAdmin 도 organizationId 를 달고 있을 수
 * 있다. 예전 withdrawOrganization 은 그 기관의 users 를 role 구분 없이 지우고 claims·refresh token 을
 * 회수해서, 기관 admin 한 명이 플랫폼 운영자 권한을 없앨 수 있었다.
 */
const revokeManyUserAccess = jest.fn().mockResolvedValue(undefined);
// 호출자 유효성(비활성화·토큰 폐기) 검사는 callerGuard.test.ts 가 따로 본다 — 여기서는 통과시킨다.
jest.mock("../utils/callerGuard", () => ({ assertCallerActive: jest.fn().mockResolvedValue(undefined) }));
jest.mock("../utils/authRevocation", () => ({
    revokeManyUserAccess: (...args: unknown[]) => revokeManyUserAccess(...args),
}));

// ── 최소 Firestore 목: users 컬렉션 + organizations/{orgId} + batch 기록 ──
type UserRow = { id: string; role: string; organizationId: string | null };
let users: UserRow[] = [];
const batchOps: Array<{ op: "delete" | "update"; path: string; data?: Record<string, unknown> }> = [];

const userDocSnap = (u: UserRow) => ({
    id: u.id,
    ref: { path: `users/${u.id}` },
    data: () => ({ role: u.role, organizationId: u.organizationId }),
});

jest.mock("firebase-admin/firestore", () => ({
    FieldValue: { serverTimestamp: () => "SERVER_TS" },
    getFirestore: () => ({
        collection: (name: string) => ({
            doc: (id: string) => ({
                path: `${name}/${id}`,
                get: async () => {
                    if (name === "users") {
                        const u = users.find((x) => x.id === id);
                        return { exists: !!u, data: () => (u ? { role: u.role, organizationId: u.organizationId } : undefined) };
                    }
                    return { exists: true, data: () => ({ status: "approved" }) };
                },
            }),
            where: (_f: string, _op: string, orgId: string) => ({
                get: async () => {
                    const docs = users.filter((u) => u.organizationId === orgId).map(userDocSnap);
                    return { docs, size: docs.length };
                },
            }),
        }),
        batch: () => ({
            delete: (ref: { path: string }) => batchOps.push({ op: "delete", path: ref.path }),
            update: (ref: { path: string }, data: Record<string, unknown>) =>
                batchOps.push({ op: "update", path: ref.path, data }),
            commit: async () => undefined,
        }),
    }),
}));

import { withdrawOrganization } from "../api/withdrawOrganization";
import { detachOrgMembers } from "../utils/orgMembers";

const ORG = "org-a";

beforeEach(() => {
    revokeManyUserAccess.mockClear();
    batchOps.length = 0;
    users = [
        { id: "admin-a", role: "admin", organizationId: ORG },
        { id: "emp-a", role: "employee", organizationId: ORG },
        { id: "super-1", role: "superAdmin", organizationId: ORG }, // 제자리 승격된 운영자
        { id: "emp-b", role: "employee", organizationId: "org-b" },
    ];
});

const callAs = (uid: string) =>
    withdrawOrganization.run({
        auth: { uid, token: {} },
        data: { reason: "etc" },
        rawRequest: {},
    } as unknown as Parameters<typeof withdrawOrganization.run>[0]);

describe("withdrawOrganization — 같은 기관 superAdmin 보호", () => {
    it("superAdmin 문서는 지우지 않고 organizationId 만 비운다", async () => {
        await callAs("admin-a");

        expect(batchOps).toContainEqual({ op: "update", path: "users/super-1", data: { organizationId: null } });
        expect(batchOps).not.toContainEqual(expect.objectContaining({ op: "delete", path: "users/super-1" }));
    });

    it("superAdmin 의 claims·refresh token 을 회수하지 않는다", async () => {
        await callAs("admin-a");

        expect(revokeManyUserAccess).toHaveBeenCalledTimes(1);
        const revoked = revokeManyUserAccess.mock.calls[0][0] as string[];
        expect(revoked).not.toContain("super-1");
        expect(revoked.sort()).toEqual(["admin-a", "emp-a"]);
    });

    it("일반 구성원은 기존처럼 삭제하고, 다른 기관 구성원은 건드리지 않는다", async () => {
        await callAs("admin-a");

        expect(batchOps).toContainEqual({ op: "delete", path: "users/admin-a" });
        expect(batchOps).toContainEqual({ op: "delete", path: "users/emp-a" });
        expect(batchOps.some((o) => o.path === "users/emp-b")).toBe(false);
        expect(batchOps).toContainEqual(expect.objectContaining({ op: "update", path: "organizations/org-a" }));
    });

    it("admin 이 아니면 여전히 거부한다", async () => {
        await expect(callAs("emp-a")).rejects.toMatchObject({ code: "permission-denied" });
        expect(batchOps).toHaveLength(0);
        expect(revokeManyUserAccess).not.toHaveBeenCalled();
    });
});

describe("detachOrgMembers", () => {
    it("superAdmin 은 소속만 끊고 회수 대상에서 뺀다", () => {
        const ops: string[] = [];
        const batch = {
            delete: (ref: { path: string }) => ops.push(`delete ${ref.path}`),
            update: (ref: { path: string }) => ops.push(`update ${ref.path}`),
        };
        const docs = users.filter((u) => u.organizationId === ORG).map(userDocSnap);

        const result = detachOrgMembers(batch as never, docs as never);

        expect(result.keptSuperAdminUids).toEqual(["super-1"]);
        expect(result.revokeUids.sort()).toEqual(["admin-a", "emp-a"]);
        expect(ops).toContain("update users/super-1");
        expect(ops).not.toContain("delete users/super-1");
    });
});
