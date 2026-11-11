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

/** 실제 클라이언트처럼 crypto.randomUUID() 형식 — 형식이 틀린 id 는 요약하지 않는다 */
const BATCH_ID = "9b2d4c1e-0a6f-4e8b-9c3d-5f7a1b2c3d4e";
const OP_ID = "7e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b";

function fakeDb() {
    const addMock = jest.fn().mockResolvedValue({ id: "log-1" });
    const createMock = jest.fn().mockResolvedValue(undefined);
    const db = {
        collection: jest.fn(() => ({ add: addMock })),
        // get 은 요약 문서가 이미 있을 때(ALREADY_EXISTS) 같은 작업인지 확인하는 데 쓴다
        doc: jest.fn(() => ({ create: createMock, get: jest.fn().mockResolvedValue({ data: () => undefined }) })),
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
        const after = { orgId: "org-a", beneficiaryId: "ben-1", _auditBulk: { id: BATCH_ID, n: 50 } };
        await handleAuditWrite("activityRecords" as any, createEvent(after) as any);

        // 개별 per-doc 로그(collection.add)는 호출되지 않는다
        expect(addMock).not.toHaveBeenCalled();
        // 결정적 요약 문서에 create 로 1건만
        expect(db.doc).toHaveBeenCalledWith(`organizations/org-a/accessLogs/bulk_${BATCH_ID}`);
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
        // 기존 요약 = 같은 행위자가 방금 남긴 것 → 같은 작업
        db.doc.mockReturnValue({
            create: createMock,
            get: jest.fn().mockResolvedValue({ data: () => ({ actorUid: "admin-1", at: { toMillis: () => Date.now() } }) }),
        });
        const errSpy = jest.spyOn(console, "error").mockImplementation(() => {});

        const after = { orgId: "org-a", beneficiaryId: "ben-1", _auditBulk: { id: "5a5a5a5a-0000-4000-8000-000000000001", n: 50 } };
        await expect(handleAuditWrite("activityRecords" as any, createEvent(after) as any)).resolves.toBeUndefined();

        // 정상 경합이므로 에러 로그도, 건별 로그도 남기지 않는다
        expect(errSpy).not.toHaveBeenCalled();
        expect(addMock).not.toHaveBeenCalled();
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
    const intent = { bulkId: OP_ID, actorUid: "emp-1", resource: "activityPlans", docIds: ["plan-1", "plan-2"], n: 300 };

    afterEach(() => jest.clearAllMocks());

    it("본인 신청이 있으면 문서별 로그 대신 작업당 1건으로 접는다", async () => {
        const { db, addMock, createMock, whereMock } = dbWithIntents([intent]);
        await handleAuditWrite("activityPlans" as any, deleteEvent(before) as any);

        expect(db.collection).toHaveBeenCalledWith("organizations/org-a/auditBulkDeletes");
        expect(whereMock).toHaveBeenCalledWith("docIds", "array-contains", "plan-1");
        expect(addMock).not.toHaveBeenCalled();
        expect(db.doc).toHaveBeenCalledWith(`organizations/org-a/accessLogs/bulkdel_${OP_ID}`);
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

describe("auditDataWrite — 배치 마커 우회 방어", () => {
    // 배치 id 는 요약 로그의 문서 경로가 된다. 예전에는 형식을 보지 않아 ① "a/b" 로 doc() 예외를
    // 일으켜 기록 0건 ② 이미 있는 요약 id 를 재사용해 ALREADY_EXISTS no-op 로 기록 0건이 가능했다.
    function db(existing?: Record<string, unknown> | Error, createErr?: unknown) {
        const addMock = jest.fn().mockResolvedValue({ id: "log-1" });
        const createMock = createErr ? jest.fn().mockRejectedValue(createErr) : jest.fn().mockResolvedValue(undefined);
        const getMock = existing instanceof Error
            ? jest.fn().mockRejectedValue(existing)
            : jest.fn().mockResolvedValue({ data: () => existing });
        const whereMock = jest.fn(() => ({ limit: () => ({ get: jest.fn().mockResolvedValue({ docs: [] }) }) }));
        const fake = {
            collection: jest.fn(() => ({ add: addMock, where: whereMock })),
            doc: jest.fn(() => ({ create: createMock, get: getMock })),
        };
        (getFirestore as jest.Mock).mockReturnValue(fake);
        return { fake, addMock, createMock };
    }
    const ALREADY_EXISTS = { code: 6 };
    let seq = 0;
    /** 테스트마다 새 id — 같은 작업 확인 캐시가 인스턴스 수명 동안 남기 때문이다 */
    const freshId = () => `c0ffee00-0000-4000-8000-${String((seq += 1)).padStart(12, "0")}`;
    const created = (id: unknown, authId = "admin-1") =>
        createEvent({ orgId: "org-a", beneficiaryId: "ben-1", _auditBulk: { id, n: 99 } }, "rec-1", authId);

    let errSpy: jest.SpyInstance;
    let warnSpy: jest.SpyInstance;
    beforeEach(() => {
        errSpy = jest.spyOn(console, "error").mockImplementation(() => {});
        warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    });
    afterEach(() => {
        errSpy.mockRestore();
        warnSpy.mockRestore();
        jest.clearAllMocks();
    });

    it.each([["a/b"], ["../x"], ["short"], [""], ["x".repeat(65)], [123]])(
        "형식이 틀린 id(%p)는 요약하지 않고 건별로 남긴다 — 예외로 기록이 사라지지 않는다",
        async (badId) => {
            const { fake, addMock, createMock } = db();
            await expect(handleAuditWrite("activityRecords" as any, created(badId) as any)).resolves.toBeUndefined();
            expect(createMock).not.toHaveBeenCalled();
            expect(fake.doc).not.toHaveBeenCalled();
            expect(addMock).toHaveBeenCalledTimes(1);
            expect(addMock.mock.calls[0][0].subjectIds).toEqual(["ben-1"]);
        },
    );

    it("남이 남긴 요약의 id 를 재사용하면 건별로 남긴다", async () => {
        const { addMock } = db({ actorUid: "someone-else", at: { toMillis: () => Date.now() } }, ALREADY_EXISTS);
        await handleAuditWrite("activityRecords" as any, created(freshId()) as any);
        expect(addMock).toHaveBeenCalledTimes(1);
        expect(warnSpy).toHaveBeenCalled();
    });

    it("내가 예전에(30분 넘게 전) 남긴 요약의 id 를 재사용해도 건별로 남긴다", async () => {
        const { addMock } = db({ actorUid: "admin-1", at: { toMillis: () => Date.now() - 2 * 3600_000 } }, ALREADY_EXISTS);
        await handleAuditWrite("activityRecords" as any, created(freshId()) as any);
        expect(addMock).toHaveBeenCalledTimes(1);
    });

    it("요약 쓰기가 다른 이유로 실패하면 건별로 남긴다 (예전에는 삼켜서 0건)", async () => {
        const { addMock } = db(undefined, { code: 14 }); // UNAVAILABLE
        await handleAuditWrite("activityRecords" as any, created(freshId()) as any);
        expect(addMock).toHaveBeenCalledTimes(1);
        expect(errSpy).toHaveBeenCalled();
    });

    it("기존 요약 조회가 실패해도 건별로 남긴다", async () => {
        const { addMock } = db(new Error("unavailable"), ALREADY_EXISTS);
        await handleAuditWrite("activityRecords" as any, created(freshId()) as any);
        expect(addMock).toHaveBeenCalledTimes(1);
    });

    it("직원 계정(users) 생성은 권한 기록이라 마커가 있어도 접지 않는다", async () => {
        const { addMock, createMock } = db();
        const ev = createEvent({ organizationId: "org-a", role: "employee", _auditBulk: { id: freshId(), n: 5 } }, "u-1");
        await handleAuditWrite("users" as any, ev as any);
        expect(createMock).not.toHaveBeenCalled();
        expect(addMock).toHaveBeenCalledTimes(1);
    });

    it("일괄 삭제 신청의 bulkId 가 남의 요약과 겹치면 건별로 남긴다", async () => {
        const id = freshId();
        const addMock = jest.fn().mockResolvedValue({ id: "log-1" });
        const intents = [{ bulkId: id, actorUid: "emp-1", resource: "activityPlans", docIds: ["plan-1"], n: 2 }];
        const fake = {
            collection: jest.fn(() => ({
                add: addMock,
                where: jest.fn(() => ({ limit: () => ({ get: jest.fn().mockResolvedValue({ docs: intents.map(d => ({ data: () => d })) }) }) })),
            })),
            doc: jest.fn(() => ({
                create: jest.fn().mockRejectedValue(ALREADY_EXISTS),
                get: jest.fn().mockResolvedValue({ data: () => ({ actorUid: "admin-9", at: { toMillis: () => Date.now() } }) }),
            })),
        };
        (getFirestore as jest.Mock).mockReturnValue(fake);
        const ev = {
            data: {
                before: { exists: true, data: () => ({ orgId: "org-a", beneficiaryId: "ben-1" }) },
                after: { exists: false, data: () => undefined },
            },
            params: { docId: "plan-1" },
            authId: "emp-1",
        };
        await handleAuditWrite("activityPlans" as any, ev as any);
        expect(fake.doc).toHaveBeenCalledWith(`organizations/org-a/accessLogs/bulkdel_${id}`);
        expect(addMock).toHaveBeenCalledTimes(1);
    });
});
