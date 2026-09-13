/**
 * auditOrphanReferences 단위 테스트.
 *
 * 가드는 클라이언트 쪽이라 콘솔 삭제·admin 스크립트·가드 이전의 잔재를 못 막는다.
 * 이 스케줄러는 막는 대신 **발견**을 맡는다. 고아는 조용히 생기고 화면이 이상해 보일
 * 때까지 아무도 모르기 때문이다.
 *
 * 여기서 지키는 것 세 가지:
 *  1. 살아 있는 이용자를 고아로 세지 않는다 (오탐이 나면 알림을 신뢰하지 않게 된다)
 *  2. beneficiaryId 가 빈 문서(활동계획 '반 공통')를 고아로 세지 않는다
 *  3. 국외 채널(Discord)로 이용자 이름·문서 ID 를 내보내지 않는다 — 건수와 기관명만
 */
const mockSendDiscordAlert = jest.fn().mockResolvedValue(undefined);
const mockLog = jest.fn();
const mockCollection = jest.fn();

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({ collection: (name: string) => mockCollection(name) }),
}));
jest.mock("../utils/discord", () => ({
    sendDiscordAlert: (...args: unknown[]) => mockSendDiscordAlert(...args),
}));
jest.mock("../utils/helpers", () => ({
    log: (...args: unknown[]) => mockLog(...args),
}));

// onSchedule 은 핸들러를 그대로 돌려주게 해서 직접 호출한다.
jest.mock("firebase-functions/v2/scheduler", () => ({
    onSchedule: (_opts: unknown, handler: () => Promise<void>) => handler,
}));

import { runAuditOrphanReferences } from "../scheduler/auditOrphanReferences";

type Doc = { id: string; data: () => Record<string, unknown> };
const doc = (id: string, data: Record<string, unknown>): Doc => ({ id, data: () => data });

/** 이 실행이 건 범위 필터. 창 스캔이 실제로 쿼리에 걸렸는지 보려고 기록한다. */
interface WhereCall { col: string; field: string; op: string; value: unknown }
const whereCalls: WhereCall[] = [];

/**
 * 컬렉션별 반환 문서를 지정한다. `select()`·`where()` 는 체이닝만 하고 그대로 통과시킨다.
 *
 * `where` 를 빼 두면 창 스캔 경로에서 `base.where is not a function` 으로 터지고, 그 예외를
 * 함수의 try/catch 가 "감사 실패" ERROR 로 삼켜 **테스트가 무슨 일인지 못 보게 된다.**
 * 실제 Firestore 의 `select()` 는 `where()` 가 가능한 Query 를 돌려주므로 목도 그래야 한다.
 */
function stubCollections(byName: Record<string, Doc[]>) {
    whereCalls.length = 0;
    mockCollection.mockImplementation((name: string) => {
        const docs = byName[name] ?? [];
        const result = { docs, size: docs.length, empty: docs.length === 0 };
        const chain = {
            select: () => chain,
            where: (field: string, op: string, value: unknown) => {
                whereCalls.push({ col: name, field, op, value });
                return chain;
            },
            get: async () => result,
        };
        return chain;
    });
}

/** 주간(창) 실행 · 월 1회(전체) 실행의 날짜를 고정한다. 스케줄은 일요일 03:00 KST. */
const WINDOW_SUNDAY = new Date("2026-09-13T03:00:00+09:00"); // 13일 → 창
const FULL_SUNDAY = new Date("2026-09-06T03:00:00+09:00");   // 6일  → 전체

// 스케줄 래퍼(weeklyMaintenance)와 분리된 핸들러를 직접 부른다 — 캐스팅이 필요 없다.
const runAudit = runAuditOrphanReferences;

describe("auditOrphanReferences", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("고아가 없으면 알림을 보내지 않는다", async () => {
        stubCollections({
            beneficiaries: [doc("b1", { orgId: "org1" })],
            organizations: [doc("org1", { name: "테스트기관" })],
            activityRecords: [doc("r1", { orgId: "org1", beneficiaryId: "b1" })],
        });

        await runAudit();

        expect(mockSendDiscordAlert).not.toHaveBeenCalled();
        expect(mockLog).toHaveBeenCalledWith("INFO", "auditOrphanReferences", expect.stringContaining("고아 참조 없음"));
    });

    it("삭제된 이용자를 가리키는 문서를 고아로 센다", async () => {
        stubCollections({
            beneficiaries: [doc("b1", { orgId: "org1" })],
            organizations: [doc("org1", { name: "테스트기관" })],
            activityRecords: [
                doc("r1", { orgId: "org1", beneficiaryId: "b1" }),      // 살아 있음
                doc("r2", { orgId: "org1", beneficiaryId: "gone1" }),   // 고아
            ],
            classMatchings: [doc("c1", { organizationId: "org1", beneficiaryId: "gone1" })], // 고아
        });

        await runAudit();

        expect(mockSendDiscordAlert).toHaveBeenCalledTimes(1);
        const alert = mockSendDiscordAlert.mock.calls[0][0];
        expect(alert.description).toContain("2건");
        expect(alert.fields[0].name).toBe("테스트기관");
        expect(alert.fields[0].value).toContain("활동기록 1건");
        expect(alert.fields[0].value).toContain("반 매칭 1건");
    });

    it("beneficiaryId 가 빈 문서는 고아가 아니다 (활동계획 '반 공통')", async () => {
        stubCollections({
            beneficiaries: [],
            organizations: [doc("org1", { name: "테스트기관" })],
            activityPlans: [
                doc("p1", { orgId: "org1", beneficiaryId: "" }),
                doc("p2", { orgId: "org1" }),
            ],
        });

        await runAudit();

        expect(mockSendDiscordAlert).not.toHaveBeenCalled();
    });

    it("국외 채널로 이용자 이름·문서 ID 를 내보내지 않는다", async () => {
        stubCollections({
            beneficiaries: [],
            organizations: [doc("org1", { name: "테스트기관" })],
            activityRecords: [
                doc("wqo3FTbwQSi6BI9RPX0h", {
                    orgId: "org1",
                    beneficiaryId: "gone1",
                    beneficiaryName: "김상운",
                }),
            ],
        });

        await runAudit();

        const payload = JSON.stringify(mockSendDiscordAlert.mock.calls[0][0]);
        expect(payload).not.toContain("김상운");
        expect(payload).not.toContain("gone1");
        expect(payload).not.toContain("wqo3FTbwQSi6BI9RPX0h");
    });

    /**
     * 창 스캔이 **실제로 쿼리에 걸리는지** 본다. `isFullScanRun`/`windowStart` 의 단위
     * 테스트(auditOrphanScanWindow.test.ts)는 계산만 검증한다 — 계산이 맞아도 호출부에서
     * 안 쓰면 비용은 그대로다.
     */
    it("주간 실행은 날짜 필드에 범위 필터를 건다 (읽기 비용 절감이 실제로 적용된다)", async () => {
        jest.useFakeTimers().setSystemTime(WINDOW_SUNDAY);
        try {
            stubCollections({
                beneficiaries: [],
                organizations: [],
                activityRecords: [],
            });

            await runAudit();

            const rec = whereCalls.find((w) => w.col === "activityRecords");
            expect(rec).toMatchObject({ field: "date", op: ">=" });
            // 13개월 창이므로 2025-09-01 부터 (2026-09 기준)
            expect(rec?.value).toBe("2025-09-01");
            expect(mockLog).toHaveBeenCalledWith(
                "INFO", "auditOrphanReferences", expect.stringContaining("최근 13개월"),
            );
        } finally {
            jest.useRealTimers();
        }
    });

    it("매월 첫 실행은 범위 필터 없이 전체를 훑는다 (영구 공백 방지)", async () => {
        jest.useFakeTimers().setSystemTime(FULL_SUNDAY);
        try {
            stubCollections({
                beneficiaries: [],
                organizations: [],
                activityRecords: [],
            });

            await runAudit();

            expect(whereCalls).toEqual([]);
            expect(mockLog).toHaveBeenCalledWith(
                "INFO", "auditOrphanReferences", expect.stringContaining("전체 기간"),
            );
        } finally {
            jest.useRealTimers();
        }
    });

    it("스캔이 실패하면 ERROR 로 남긴다 (조용히 성공한 척하지 않는다)", async () => {
        mockCollection.mockImplementation(() => ({
            select: () => ({ get: async () => { throw new Error("unavailable"); } }),
        }));

        await runAudit();

        expect(mockLog).toHaveBeenCalledWith("ERROR", "auditOrphanReferences", expect.stringContaining("감사 실패"));
    });
});
