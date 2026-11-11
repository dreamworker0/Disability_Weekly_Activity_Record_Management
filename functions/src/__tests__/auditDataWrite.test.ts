/**
 * auditDataWrite — 대량 생성 요약(배치당 1건) 동작 검증.
 *
 * 대량 업로드가 문서 수만큼 accessLogs 를 만들던 폭발을, 배치 마커를 본 트리거가
 * 결정적 문서에 create-first-wins 로 접는다는 것을 확인한다(평가 #7, ADR-0006).
 */
// firebase-admin/firestore 를 통째로 로드하면 grpc(google-gax)까지 끌려와 jest 트랜스폼에서 깨진다.
// 트리거·유틸이 실제로 쓰는 것은 getFirestore 와 Timestamp(fromDate/fromMillis) 뿐이므로 그만 모킹한다.
jest.mock("firebase-admin/firestore", () => ({
    getFirestore: jest.fn(),
    Timestamp: {
        fromDate: (d: Date) => ({ toMillis: () => d.getTime() }),
        fromMillis: (m: number) => ({ toMillis: () => m }),
    },
}));

import { getFirestore } from "firebase-admin/firestore";
import { handleAuditWrite } from "../triggers/auditDataWrite";

function fakeDb() {
    const addMock = jest.fn().mockResolvedValue({ id: "log-1" });
    const createMock = jest.fn().mockResolvedValue(undefined);
    const db = {
        collection: jest.fn(() => ({ add: addMock })),
        doc: jest.fn(() => ({ create: createMock })),
    };
    return { db, addMock, createMock };
}

interface FakeEvent {
    data: {
        before: { exists: boolean; data: () => Record<string, unknown> | undefined };
        after: { exists: boolean; data: () => Record<string, unknown> | undefined };
    };
    params: Record<string, string>;
    authId?: string;
    authType?: string;
}

function createEvent(after: Record<string, unknown>, docId = "rec-1", authId = "admin-1"): FakeEvent {
    return {
        data: {
            before: { exists: false, data: () => undefined },
            after: { exists: true, data: () => after },
        },
        params: { docId },
        authId,
    };
}

describe("auditDataWrite — 대량 생성 요약", () => {
    let db: ReturnType<typeof fakeDb>["db"];
    let addMock: jest.Mock;
    let createMock: jest.Mock;

    beforeEach(() => {
        ({ db, addMock, createMock } = fakeDb());
        (getFirestore as jest.Mock).mockReturnValue(db);
    });

    afterEach(() => jest.clearAllMocks());

    it("배치 마커가 있는 create 는 문서마다 남기지 않고 결정적 문서 1건으로 접는다", async () => {
        const after = { orgId: "org-a", beneficiaryId: "ben-1", _auditBulk: { id: "batch-9", n: 50 } };
        await handleAuditWrite("activityRecords" as any, createEvent(after) as any);

        // 개별 per-doc 로그(collection.add)는 호출되지 않는다
        expect(addMock).not.toHaveBeenCalled();
        // 결정적 요약 문서에 create 로 1건만
        expect(db.doc).toHaveBeenCalledWith("organizations/org-a/accessLogs/bulk_batch-9");
        expect(createMock).toHaveBeenCalledTimes(1);

        const entry = createMock.mock.calls[0][0];
        expect(entry.action).toBe("create");
        expect(entry.source).toBe("trigger");
        expect(entry.isBulk).toBe(true);
        expect(entry.subjectCount).toBe(50);
        expect(entry.actorUid).toBe("admin-1"); // 서버가 authId 로 남긴다(위조 불가)
        expect(entry.subjectIds).toEqual([]); // 대량이라 개별 나열하지 않는다
    });

    it("같은 배치의 두 번째 트리거는 ALREADY_EXISTS 로 조용히 no-op 한다(create-first-wins)", async () => {
        createMock.mockRejectedValueOnce({ code: 6 }); // ALREADY_EXISTS
        const errSpy = jest.spyOn(console, "error").mockImplementation(() => {});

        const after = { orgId: "org-a", beneficiaryId: "ben-1", _auditBulk: { id: "batch-9", n: 50 } };
        await expect(handleAuditWrite("activityRecords" as any, createEvent(after) as any)).resolves.toBeUndefined();

        // 정상 경합이므로 에러 로그를 남기지 않는다
        expect(errSpy).not.toHaveBeenCalled();
        errSpy.mockRestore();
    });

    it("마커 없는 단건 create 는 기존대로 문서 단위 로그를 남긴다", async () => {
        const after = { orgId: "org-a", beneficiaryId: "ben-2" };
        await handleAuditWrite("activityRecords" as any, createEvent(after, "rec-2") as any);

        expect(addMock).toHaveBeenCalledTimes(1);
        expect(createMock).not.toHaveBeenCalled();
        const entry = addMock.mock.calls[0][0];
        expect(entry.action).toBe("create");
        expect(entry.subjectIds).toEqual(["ben-2"]); // 단건은 정보주체를 남긴다
        expect(entry.isBulk).toBeUndefined();
    });
});

describe("auditDataWrite — 일괄 삭제 요약", () => {
    function deleteEvent(before: Record<string, unknown>, docId = "plan-1", authId: string | undefined = "emp-1"): FakeEvent {
        return {
            data: {
                before: { exists: true, data: () => before },
                after: { exists: false, data: () => undefined },
            },
            params: { docId },
            authId,
        };
    }

    function dbWithIntents(intents: Record<string, unknown>[] | Error) {
        const addMock = jest.fn().mockResolvedValue({ id: "log-1" });
        const createMock = jest.fn().mockResolvedValue(undefined);
        const getMock = intents instanceof Error
            ? jest.fn().mockRejectedValue(intents)
            : jest.fn().mockResolvedValue({ docs: intents.map(d => ({ data: () => d })) });
        const whereMock = jest.fn(() => ({ limit: () => ({ get: getMock }) }));
        const db = {
            collection: jest.fn(() => ({ add: addMock, where: whereMock })),
            doc: jest.fn(() => ({ create: createMock })),
        };
        (getFirestore as jest.Mock).mockReturnValue(db);
        return { db, addMock, createMock, whereMock };
    }

    const before = { orgId: "org-a", beneficiaryId: "ben-1", date: "2026-09-22", status: "completed" };
    const intent = { bulkId: "op-7", actorUid: "emp-1", resource: "activityPlans", docIds: ["plan-1", "plan-2"], n: 300 };

    afterEach(() => jest.clearAllMocks());

    it("본인 신청이 있으면 문서별 로그 대신 작업당 1건으로 접는다", async () => {
        const { db, addMock, createMock, whereMock } = dbWithIntents([intent]);
        await handleAuditWrite("activityPlans" as any, deleteEvent(before) as any);

        expect(db.collection).toHaveBeenCalledWith("organizations/org-a/auditBulkDeletes");
        expect(whereMock).toHaveBeenCalledWith("docIds", "array-contains", "plan-1");
        expect(addMock).not.toHaveBeenCalled();
        expect(db.doc).toHaveBeenCalledWith("organizations/org-a/accessLogs/bulkdel_op-7");
        const entry = createMock.mock.calls[0][0];
        expect(entry).toMatchObject({ action: "delete", actorUid: "emp-1", subjectCount: 300, isBulk: true, queryCond: "일괄 삭제 300건" });
    });

    it("다른 사람 명의 신청으로는 접지 않는다 — 남의 삭제를 숨길 수 없다", async () => {
        const { addMock, createMock } = dbWithIntents([{ ...intent, actorUid: "someone-else" }]);
        await handleAuditWrite("activityPlans" as any, deleteEvent(before) as any);
        expect(createMock).not.toHaveBeenCalled();
        expect(addMock).toHaveBeenCalledTimes(1);
    });

    it("신청이 없거나 조회가 실패하면 건별로 남긴다 (요약 실패가 누락이 되면 안 된다)", async () => {
        const errSpy = jest.spyOn(console, "error").mockImplementation(() => {});
        const none = dbWithIntents([]);
        await handleAuditWrite("activityPlans" as any, deleteEvent(before) as any);
        expect(none.addMock).toHaveBeenCalledTimes(1);

        const failing = dbWithIntents(new Error("unavailable"));
        await handleAuditWrite("activityPlans" as any, deleteEvent(before) as any);
        expect(failing.addMock).toHaveBeenCalledTimes(1);
        errSpy.mockRestore();
    });

    it("직원 계정(users) 삭제는 권한 기록이라 신청이 있어도 접지 않는다", async () => {
        const { addMock, whereMock } = dbWithIntents([{ ...intent, resource: "users" }]);
        await handleAuditWrite("users" as any, deleteEvent({ organizationId: "org-a", role: "employee" }, "u-1") as any);
        expect(whereMock).not.toHaveBeenCalled();
        expect(addMock).toHaveBeenCalledTimes(1);
    });
});

describe("auditDataWrite — 기관 영구 파기 중 서버 삭제", () => {
    // autoPurgeOrgs 는 기관 문서에 purgeStartedAt 을 남긴 뒤 Admin SDK(authId 없음)로 수천 건을 지우고
    // 파기 요약 1건을 직접 남긴다. 트리거가 그 삭제마다 건별 로그를 쌓으면 안 된다.
    function systemDelete(before: Record<string, unknown>, authId?: string): FakeEvent {
        return {
            data: {
                before: { exists: true, data: () => before },
                after: { exists: false, data: () => undefined },
            },
            params: { docId: "rec-9" },
            authId,
            authType: authId ? "user" : "service_account",
        };
    }

    function dbWithOrg(org: Record<string, unknown> | null | Error) {
        const addMock = jest.fn().mockResolvedValue({ id: "log-1" });
        const getMock = org instanceof Error
            ? jest.fn().mockRejectedValue(org)
            : jest.fn().mockResolvedValue({
                exists: org !== null,
                get: (field: string) => (org ? org[field] : undefined),
            });
        const whereMock = jest.fn(() => ({ limit: () => ({ get: jest.fn().mockResolvedValue({ docs: [] }) }) }));
        const db = {
            collection: jest.fn(() => ({ add: addMock, where: whereMock })),
            doc: jest.fn(() => ({ get: getMock, create: jest.fn() })),
        };
        (getFirestore as jest.Mock).mockReturnValue(db);
        return { db, addMock, getMock };
    }

    afterEach(() => jest.clearAllMocks());

    it("파기 시작 표시가 있는 기관의 서버 삭제는 건별로 남기지 않는다", async () => {
        const { db, addMock } = dbWithOrg({ status: "withdrawn", purgeStartedAt: { seconds: 1 } });
        await handleAuditWrite("activityRecords" as any, systemDelete({ orgId: "org-purge-1" }) as any);
        expect(db.doc).toHaveBeenCalledWith("organizations/org-purge-1");
        expect(addMock).not.toHaveBeenCalled();
    });

    it("기관 문서가 이미 없으면(파기 완료 후 늦게 도착한 트리거) 남기지 않는다", async () => {
        const { addMock } = dbWithOrg(null);
        await handleAuditWrite("beneficiaries" as any, systemDelete({ orgId: "org-purge-2" }) as any);
        expect(addMock).not.toHaveBeenCalled();
    });

    it("파기 중이 아닌 기관의 서버 삭제는 그대로 남긴다", async () => {
        const { addMock } = dbWithOrg({ status: "approved" });
        await handleAuditWrite("activityRecords" as any, systemDelete({ orgId: "org-live-1" }) as any);
        expect(addMock).toHaveBeenCalledTimes(1);
        expect(addMock.mock.calls[0][0].actorUid).toBe("system:service_account");
    });

    it("기관 조회가 실패하면 건별로 남긴다 (확신이 없으면 기록 쪽으로)", async () => {
        const errSpy = jest.spyOn(console, "error").mockImplementation(() => {});
        const { addMock } = dbWithOrg(new Error("unavailable"));
        await handleAuditWrite("activityRecords" as any, systemDelete({ orgId: "org-live-2" }) as any);
        expect(addMock).toHaveBeenCalledTimes(1);
        errSpy.mockRestore();
    });

    it("사람(authId)의 삭제는 기관 상태를 보지 않고 남긴다 — 파기 표시로 사람의 흔적을 숨길 수 없다", async () => {
        const { db, addMock } = dbWithOrg({ purgeStartedAt: { seconds: 1 } });
        await handleAuditWrite("activityRecords" as any, systemDelete({ orgId: "org-purge-3" }, "admin-1") as any);
        expect(db.doc).not.toHaveBeenCalledWith("organizations/org-purge-3");
        expect(addMock).toHaveBeenCalledTimes(1);
    });

    it("직원 계정(users) 서버 삭제는 권한 기록이라 파기 중이어도 남긴다", async () => {
        const { addMock } = dbWithOrg({ purgeStartedAt: { seconds: 1 } });
        await handleAuditWrite("users" as any, systemDelete({ organizationId: "org-purge-4", role: "employee" }) as any);
        expect(addMock).toHaveBeenCalledTimes(1);
    });
});
