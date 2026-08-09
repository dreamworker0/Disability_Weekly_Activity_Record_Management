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
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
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
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await expect(handleAuditWrite("activityRecords" as any, createEvent(after) as any)).resolves.toBeUndefined();

        // 정상 경합이므로 에러 로그를 남기지 않는다
        expect(errSpy).not.toHaveBeenCalled();
        errSpy.mockRestore();
    });

    it("마커 없는 단건 create 는 기존대로 문서 단위 로그를 남긴다", async () => {
        const after = { orgId: "org-a", beneficiaryId: "ben-2" };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await handleAuditWrite("activityRecords" as any, createEvent(after, "rec-2") as any);

        expect(addMock).toHaveBeenCalledTimes(1);
        expect(createMock).not.toHaveBeenCalled();
        const entry = addMock.mock.calls[0][0];
        expect(entry.action).toBe("create");
        expect(entry.subjectIds).toEqual(["ben-2"]); // 단건은 정보주체를 남긴다
        expect(entry.isBulk).toBeUndefined();
    });
});
