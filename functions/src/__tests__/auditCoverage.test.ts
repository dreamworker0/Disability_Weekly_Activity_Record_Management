/**
 * auditDataWrite — 감사 대상 컬렉션 커버리지.
 *
 * ADR-0006 T1 은 "개인정보를 담는 **모든 쓰기**" 를 남긴다는 요구다. 2026-09 점검에서 넷이
 * 빠져 있었다: `beneficiaryMonthlyActivities`(특이사항·축소사유), `voucherPayments`(이용자
 * 성명·결제 이력), `hourHistories`(급여량 변경 이력, 서브컬렉션), `classMatchings`(배정).
 *
 * 이 파일은 ① 각 컬렉션이 로그를 남기는지 ② 로그가 **어느 기관의** accessLogs 로 가는지
 * (격리 필드명이 컬렉션마다 다르다 — `orgId` vs `organizationId`) ③ 정보주체 식별자가
 * 맞는지(서브컬렉션은 문서 id 가 연월이라 부모 이용자여야 한다) 를 고정한다.
 */
jest.mock("firebase-admin/firestore", () => ({
    getFirestore: jest.fn(),
    Timestamp: {
        fromDate: (d: Date) => ({ toMillis: () => d.getTime() }),
        fromMillis: (m: number) => ({ toMillis: () => m }),
    },
}));

import { getFirestore } from "firebase-admin/firestore";
import { AUDITED_COLLECTIONS, handleAuditWrite } from "../triggers/auditDataWrite";

type Entry = Record<string, unknown>;

function fakeDb() {
    const addMock = jest.fn().mockResolvedValue({ id: "log-1" });
    const createMock = jest.fn().mockResolvedValue(undefined);
    const db = {
        collection: jest.fn(() => ({ add: addMock })),
        doc: jest.fn(() => ({ create: createMock })),
    };
    return { db, addMock, createMock };
}

let db: ReturnType<typeof fakeDb>["db"];
let addMock: jest.Mock;

beforeEach(() => {
    ({ db, addMock } = fakeDb());
    (getFirestore as jest.Mock).mockReturnValue(db);
});

/** create 이벤트 하나. `params` 로 서브컬렉션 부모 id 를 넘길 수 있다. */
function createEvent(after: Entry, params: Record<string, string>, authId = "admin-1") {
    return {
        data: {
            before: { exists: false, data: () => undefined },
            after: { exists: true, data: () => after },
        },
        params,
        authId,
    };
}

/** update 이벤트 하나. */
function updateEvent(before: Entry, after: Entry, params: Record<string, string>) {
    return {
        data: {
            before: { exists: true, data: () => before },
            after: { exists: true, data: () => after },
        },
        params,
        authId: "admin-1",
    };
}

/** 기록된 로그 1건과 그 로그가 들어간 accessLogs 경로. */
function loggedOnce(): { path: string; entry: Entry } {
    expect(addMock).toHaveBeenCalledTimes(1);
    return {
        path: (db.collection as jest.Mock).mock.calls[0][0] as string,
        entry: addMock.mock.calls[0][0] as Entry,
    };
}

describe("beneficiaryMonthlyActivities — 특이사항·축소사유가 있다", () => {
    it("생성이 기록된다", async () => {
        await handleAuditWrite(
            "beneficiaryMonthlyActivities",
            createEvent(
                { orgId: "org-A", beneficiaryId: "ben-9", yearMonth: "2026-09", note: "특이사항" },
                { docId: "org-A_ben-9_2026-09" },
            ),
        );
        const { path, entry } = loggedOnce();
        expect(path).toBe("organizations/org-A/accessLogs");
        expect(entry.action).toBe("create");
        expect(entry.resource).toBe("beneficiaryMonthlyActivities");
        expect(entry.subjectIds).toEqual(["ben-9"]);
    });

    it("특이사항 수정이 필드명으로 기록된다 (값은 남기지 않는다)", async () => {
        await handleAuditWrite(
            "beneficiaryMonthlyActivities",
            updateEvent(
                { orgId: "org-A", beneficiaryId: "ben-9", note: "이전" },
                { orgId: "org-A", beneficiaryId: "ben-9", note: "이후", reducedHoursReason: "입원" },
                { docId: "d1" },
            ),
        );
        const { entry } = loggedOnce();
        expect(entry.action).toBe("update");
        expect(entry.changedFields).toEqual(expect.arrayContaining(["note", "reducedHoursReason"]));
        // 로그 본문에 개인정보 **값**이 실리지 않는다.
        expect(JSON.stringify(entry)).not.toContain("입원");
    });
});

describe("voucherPayments — 이용자 성명·결제 이력", () => {
    it("생성이 기록된다", async () => {
        await handleAuditWrite(
            "voucherPayments",
            createEvent({ orgId: "org-A", yearMonth: "2026-09", clientName: "홍길동" }, { docId: "v1" }),
        );
        const { path, entry } = loggedOnce();
        expect(path).toBe("organizations/org-A/accessLogs");
        expect(entry.resource).toBe("voucherPayments");
    });

    it("엑셀 업로드는 배치 마커로 1건으로 요약된다 (문서 수만큼 남기지 않는다)", async () => {
        // src/lib/firestore/voucherPayments.ts 가 업로드 시 이 마커를 심는다.
        const bulk = { id: "5e1d2c3b-4a59-4687-9a0b-c1d2e3f4a5b6", n: 1200 };
        for (let i = 0; i < 3; i++) {
            await handleAuditWrite(
                "voucherPayments",
                createEvent({ orgId: "org-A", _auditBulk: bulk }, { docId: `v${i}` }),
            );
        }
        // add(문서 단위 로그)는 한 번도 불리지 않고, 결정적 문서 create 로 요약된다.
        expect(addMock).not.toHaveBeenCalled();
        expect(db.doc).toHaveBeenCalledWith("organizations/org-A/accessLogs/bulk_5e1d2c3b-4a59-4687-9a0b-c1d2e3f4a5b6");
    });

    it("삭제가 기록된다 (검수 탭의 삭제 확정 경로)", async () => {
        await handleAuditWrite("voucherPayments", {
            data: {
                before: { exists: true, data: () => ({ orgId: "org-A", clientName: "홍길동" }) },
                after: { exists: false, data: () => undefined },
            },
            params: { docId: "v1" },
            authId: "admin-1",
        });
        const { entry } = loggedOnce();
        expect(entry.action).toBe("delete");
    });
});

describe("hourHistories — 서브컬렉션, 정보주체는 부모 이용자", () => {
    it("문서 id 가 아니라 부모 beneficiaryId 를 정보주체로 남긴다", async () => {
        // 문서 id 는 적용 연월(`2026-04`)이라 그대로 쓰면 정보주체가 아니다.
        await handleAuditWrite(
            "hourHistories",
            createEvent(
                { orgId: "org-A", appliedYearMonth: "2026-04", monthlyHours: 120 },
                { beneficiaryId: "ben-9", docId: "2026-04" },
            ),
        );
        const { path, entry } = loggedOnce();
        expect(path).toBe("organizations/org-A/accessLogs");
        expect(entry.resource).toBe("hourHistories");
        expect(entry.subjectIds).toEqual(["ben-9"]);
    });

    it("급여량 변경(update)이 기록된다", async () => {
        await handleAuditWrite(
            "hourHistories",
            updateEvent(
                { orgId: "org-A", monthlyHours: 120 },
                { orgId: "org-A", monthlyHours: 140 },
                { beneficiaryId: "ben-9", docId: "2026-04" },
            ),
        );
        const { entry } = loggedOnce();
        expect(entry.changedFields).toEqual(["monthlyHours"]);
    });
});

describe("classMatchings — 격리 필드가 organizationId 다", () => {
    it("organizationId 를 읽어 그 기관 accessLogs 에 남긴다", async () => {
        await handleAuditWrite(
            "classMatchings",
            createEvent(
                { organizationId: "org-A", beneficiaryId: "ben-9", group: "C반", yearMonth: "2026-09" },
                { docId: "cm1" },
            ),
        );
        const { path, entry } = loggedOnce();
        // orgId 만 보면 PLATFORM_LOG_ORG 로 새어 나간다 — 대조표(AGENTS_SHARED §4) 확인 지점.
        expect(path).toBe("organizations/org-A/accessLogs");
        expect(entry.subjectIds).toEqual(["ben-9"]);
    });

    it("담당인력 재배정(update)이 기록된다", async () => {
        await handleAuditWrite(
            "classMatchings",
            updateEvent(
                { organizationId: "org-A", beneficiaryId: "ben-9", staffIds: ["s1"] },
                { organizationId: "org-A", beneficiaryId: "ben-9", staffIds: ["s2"] },
                { docId: "cm1" },
            ),
        );
        const { entry } = loggedOnce();
        expect(entry.action).toBe("update");
        expect(entry.changedFields).toEqual(["staffIds"]);
    });

    it("같은 값으로 다시 저장하면 기록하지 않는다 (반별 매칭은 월 전체를 재저장한다)", async () => {
        const same = { organizationId: "org-A", beneficiaryId: "ben-9", staffIds: ["s1"] };
        await handleAuditWrite("classMatchings", updateEvent(same, { ...same }, { docId: "cm1" }));
        expect(addMock).not.toHaveBeenCalled();
    });
});

/**
 * 배선 — 리스트에 컬렉션을 추가하고 `index.ts` 재수출을 잊으면 트리거가 **배포되지 않는다**.
 * 컴파일도 테스트도 통과하므로 조용히 감사 공백이 생긴다. 소스를 읽어 짝을 확인한다.
 */
describe("배선 — 감사 트리거가 index.ts 에서 재수출된다", () => {
    it("auditDataWrite 의 모든 audit*Write export 가 index.ts 에 있다", () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { readFileSync } = require("fs") as typeof import("fs");
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { resolve } = require("path") as typeof import("path");

        const trigger = readFileSync(resolve(__dirname, "../triggers/auditDataWrite.ts"), "utf8");
        const index = readFileSync(resolve(__dirname, "../index.ts"), "utf8");

        const exported = [...trigger.matchAll(/^export const (audit\w+) = createTrigger\(/gm)]
            .map((m) => m[1]);

        // 감사 대상 컬렉션 수와 트리거 수가 1:1 이어야 한다 — 목록에만 넣고 트리거를
        // 안 만들면 그 컬렉션은 감사되지 않는데 아무것도 실패하지 않는다.
        expect(exported).toHaveLength(AUDITED_COLLECTIONS.length);
        for (const name of exported) {
            expect(index).toContain(name);
        }
    });
});
