/**
 * autoPurgeOrgs — 기관 영구삭제의 단계 순서와 실패 시 동작.
 *
 * 순서가 곧 안전장치다. 어느 단계든 실패하면 **기관 문서가 남아야** 다음 주에 다시 잡힌다
 * (문서를 먼저 지우면 더는 purge 대상이 아니라 나머지가 영영 남는다).
 *  - 예전에는 Firestore 문서만 지워 고유번호증 원본(Storage)이 영구히 남았다.
 *  - 그 뒤에도 기관 문서·소속 users 만 지워 이용자·활동기록 등 업무 데이터가 고아로 영구히 남았다.
 * 실제 컬렉션이 지워지는지는 autoPurgeOrgs.emulator.test.ts 가 확인한다.
 */
const calls: string[] = [];
let deleteFilesError: Error | null = null;
let purgeError: Error | null = null;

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

const ORG_DOC = {
    id: "org-x",
    ref: {
        id: "org-x",
        path: "organizations/org-x",
        update: async (data: Record<string, unknown>) => {
            calls.push(`org.update:${Object.keys(data).join(",")}`);
        },
    },
    data: () => ({ name: "탈퇴기관" }),
};

jest.mock("firebase-admin/firestore", () => ({
    FieldValue: { serverTimestamp: () => "SERVER_TS" },
    Timestamp: {
        fromDate: (d: Date) => ({ toMillis: () => d.getTime() }),
        fromMillis: (m: number) => ({ toMillis: () => m }),
    },
    getFirestore: () => ({
        collection: (name: string) => ({
            where: (_f: string, _o: string, v: unknown) => ({
                where: () => ({
                    get: async () => ({ docs: name === "organizations" && v === "withdrawn" ? [ORG_DOC] : [] }),
                }),
                get: async () => ({ docs: [] }), // users 쿼리 — 남은 구성원 없음
            }),
            add: async (entry: { queryCond: string }) => {
                calls.push(`log:${name}:${entry.queryCond}`);
            },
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

jest.mock("../utils/orgDataPurge", () => {
    const actual = jest.requireActual("../utils/orgDataPurge");
    return {
        ...actual,
        purgeOrgData: async (_db: unknown, orgId: string) => {
            calls.push(`purgeOrgData:${orgId}`);
            if (purgeError) throw purgeError;
            return { beneficiaries: 3, activityRecords: 10, "organizations/customHolidays": 0 };
        },
    };
});
jest.mock("../utils/authRevocation", () => ({ revokeManyUserAccess: jest.fn().mockResolvedValue(undefined) }));
const mockLog = jest.fn();
jest.mock("../utils/helpers", () => ({ log: (...a: unknown[]) => mockLog(...a) }));

import { runAutoPurgeOrgs } from "../scheduler/autoPurgeOrgs";

beforeEach(() => {
    calls.length = 0;
    deleteFilesError = null;
    purgeError = null;
    mockLog.mockClear();
});

describe("autoPurgeOrgs", () => {
    it("Storage → 파기 표시 → 업무 데이터 → 파기 기록 → 기관 문서 순서로 지운다", async () => {
        await runAutoPurgeOrgs();

        expect(calls).toEqual([
            "storage:organizations/org-x/",
            "org.update:purgeStartedAt",
            "purgeOrgData:org-x",
            "log:organizations/org-x/accessLogs:기관 영구 파기 — beneficiaries 3건, activityRecords 10건",
            "batch.delete:organizations/org-x",
            "batch.commit",
        ]);
    });

    it("Storage 삭제가 실패하면 문서를 지우지 않는다 (다음 주 재시도) + ERROR 로 드러낸다", async () => {
        deleteFilesError = new Error("storage down");

        await runAutoPurgeOrgs();

        expect(calls).not.toContain("batch.commit");
        expect(calls).not.toContain("purgeOrgData:org-x");
        expect(mockLog).toHaveBeenCalledWith("ERROR", "autoPurgeOrgs", expect.stringContaining("org-x"), expect.anything());
    });

    it("업무 데이터 파기가 실패하면 기관 문서를 남긴다 (다음 주 재시도) + ERROR 로 드러낸다", async () => {
        purgeError = new Error("bulk writer failed");

        await runAutoPurgeOrgs();

        expect(calls).not.toContain("batch.commit");
        expect(calls.some(c => c.startsWith("log:"))).toBe(false);
        expect(mockLog).toHaveBeenCalledWith(
            "ERROR",
            "autoPurgeOrgs",
            expect.stringContaining("bulk writer failed"),
            expect.objectContaining({ orgId: "org-x" }),
        );
    });
});
