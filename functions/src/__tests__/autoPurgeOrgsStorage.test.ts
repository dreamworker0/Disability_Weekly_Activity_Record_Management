/**
 * autoPurgeOrgs — 기관 영구삭제 시 Storage 증빙서류도 파기하는지.
 *
 * 예전에는 Firestore 문서만 지워서, 승인 후 30일 정리(cleanupCertificateImages) 전에 탈퇴·삭제된
 * 기관의 고유번호증 원본(대표자 성명·주소)이 Storage 에 영구히 남았다. 파일은 문서보다 먼저
 * 지운다 — 실패하면 기관 문서가 남아 다음 주에 다시 시도돼야 한다.
 */
const calls: string[] = [];
let deleteFilesError: Error | null = null;

jest.mock("firebase-admin/storage", () => ({
    getStorage: () => ({
        bucket: () => ({
            deleteFiles: async ({ prefix }: { prefix: string }) => {
                calls.push(`storage:${prefix}`);
                if (deleteFilesError) throw deleteFilesError;
            },
        }),
    }),
}));

const ORG_DOC = { id: "org-x", ref: { path: "organizations/org-x" }, data: () => ({ name: "탈퇴기관" }) };

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: (name: string) => ({
            where: (_f: string, _o: string, v: unknown) => ({
                where: () => ({
                    get: async () => ({ docs: name === "organizations" && v === "withdrawn" ? [ORG_DOC] : [] }),
                }),
                get: async () => ({ docs: [] }), // users 쿼리 — 남은 구성원 없음
            }),
        }),
        batch: () => ({
            delete: (ref: { path: string }) => calls.push(`batch.delete:${ref.path}`),
            update: () => undefined,
            commit: async () => {
                calls.push("batch.commit");
            },
        }),
    }),
}));
jest.mock("../utils/authRevocation", () => ({ revokeManyUserAccess: jest.fn().mockResolvedValue(undefined) }));
const mockLog = jest.fn();
jest.mock("../utils/helpers", () => ({ log: (...a: unknown[]) => mockLog(...a) }));

import { runAutoPurgeOrgs } from "../scheduler/autoPurgeOrgs";

beforeEach(() => {
    calls.length = 0;
    deleteFilesError = null;
    mockLog.mockClear();
});

describe("autoPurgeOrgs — Storage 파기", () => {
    it("기관 폴더(organizations/{orgId}/)를 지우고, 그다음 문서를 지운다", async () => {
        await runAutoPurgeOrgs();

        expect(calls).toContain("storage:organizations/org-x/");
        expect(calls.indexOf("storage:organizations/org-x/")).toBeLessThan(calls.indexOf("batch.commit"));
        expect(calls).toContain("batch.delete:organizations/org-x");
    });

    it("Storage 삭제가 실패하면 문서를 지우지 않는다 (다음 주 재시도) + ERROR 로 드러낸다", async () => {
        deleteFilesError = new Error("storage down");

        await runAutoPurgeOrgs();

        expect(calls).not.toContain("batch.commit");
        expect(mockLog).toHaveBeenCalledWith("ERROR", "autoPurgeOrgs", expect.stringContaining("org-x"), expect.anything());
    });
});
