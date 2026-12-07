/**
 * maintenanceRunner — 배치를 한 함수로 묶을 때 잃으면 안 되는 세 성질을 고정한다.
 *
 * 1. **실패 격리** — 앞 작업이 던져도 뒤 작업이 돈다. (합치기 전에는 별도 함수라 당연했다)
 * 2. **실패 신호** — 그렇다고 삼키지 않는다. 하나라도 실패하면 던져서 스케줄러 재시도·
 *    실패 알림이 종전처럼 걸리게 한다.
 * 3. **선행 성공 조건** — 격리가 곤란한 조합(백업 → 영구 삭제)은 `requires` 로 막는다.
 *    배열 순서는 실행 순서일 뿐 보장이 아니다.
 *
 * 셋 중 하나만 빠져도 합치기가 퇴보가 된다 — 격리 없이는 한 작업이 나머지를 죽이고,
 * 신호 없이는 실패가 로그에만 남아 아무도 모르며, 선행 조건 없이는 되돌릴 근거 없이 지운다.
 */
const mockLog = jest.fn();
jest.mock("../utils/helpers", () => ({ log: (...a: unknown[]) => mockLog(...a) }));
// 새벽 정비의 점검 알림 작업이 import 한다 — 모듈 로드 시 getFirestore() 를 부르므로 배선 검증에선 막아 둔다
jest.mock("../utils/sendNotification", () => ({ createInAppNotification: jest.fn(), sendPushToUser: jest.fn() }));

import {
    runMaintenanceTasks,
    MaintenancePartialFailureError,
} from "../scheduler/maintenanceRunner";

describe("runMaintenanceTasks", () => {
    beforeEach(() => jest.clearAllMocks());

    it("작업을 선언 순서대로 실행한다 (백업 → 파기 같은 순서 의존이 있다)", async () => {
        const order: string[] = [];
        await runMaintenanceTasks("test", [
            { name: "a", run: async () => { order.push("a"); } },
            { name: "b", run: async () => { order.push("b"); } },
            { name: "c", run: async () => { order.push("c"); } },
        ]);
        expect(order).toEqual(["a", "b", "c"]);
    });

    it("모두 성공하면 던지지 않고 집계를 돌려준다", async () => {
        // 반환값은 "무엇이 보류됐나"를 호출측·테스트가 볼 수 있게 하려고 넓혔다
        // (예전에는 void 였다). 보류는 로그에만 남으면 아무도 모른다.
        await expect(runMaintenanceTasks("test", [
            { name: "a", run: async () => undefined },
        ])).resolves.toEqual({ succeeded: ["a"], unconfirmed: [], failed: [], skipped: [] });
    });

    it("앞 작업이 실패해도 뒤 작업을 계속 돌린다", async () => {
        const ran: string[] = [];
        await expect(runMaintenanceTasks("test", [
            { name: "boom", run: async () => { throw new Error("실패"); } },
            { name: "after", run: async () => { ran.push("after"); } },
        ])).rejects.toThrow(MaintenancePartialFailureError);

        expect(ran).toEqual(["after"]); // ← 격리
    });

    it("실패한 작업 이름을 모아 던진다", async () => {
        let err: unknown;
        try {
            await runMaintenanceTasks("test", [
                { name: "one", run: async () => { throw new Error("x"); } },
                { name: "ok", run: async () => undefined },
                { name: "two", run: async () => { throw new Error("y"); } },
            ]);
        } catch (e) { err = e; }

        const e = err as MaintenancePartialFailureError;
        expect(e.failed).toEqual(["one", "two"]);
        expect(e.message).toContain("one, two");
    });

    it("실패를 삼키지 않는다 — 로그와 예외 둘 다 남긴다", async () => {
        await expect(runMaintenanceTasks("nightly", [
            { name: "boom", run: async () => { throw new Error("원인문구"); } },
        ])).rejects.toThrow(/정비 작업 1건 실패/);

        expect(mockLog).toHaveBeenCalledWith(
            "ERROR", "nightly", expect.stringContaining("boom"),
            expect.objectContaining({ error: "원인문구" }),
        );
    });

    it("성공한 작업도 이름과 소요시간을 남긴다 (어디까지 갔는지 로그로 추적된다)", async () => {
        await runMaintenanceTasks("weekly", [{ name: "backupFirestore", run: async () => undefined }]);
        expect(mockLog).toHaveBeenCalledWith(
            "INFO", "weekly", expect.stringContaining("backupFirestore 완료"),
        );
    });

    it("작업이 없으면 아무 일도 하지 않는다", async () => {
        await expect(runMaintenanceTasks("test", []))
            .resolves.toEqual({ succeeded: [], unconfirmed: [], failed: [], skipped: [] });
        expect(mockLog).not.toHaveBeenCalled();
    });
});

/**
 * ⭐ 선행 성공 조건 — 이번 수정의 본체.
 *
 * 예전에는 "백업이 먼저다" 가 **배열 순서**로만 표현돼 있었다. 작업별 try/catch 격리가
 * 그 위에 얹히면서, 백업이 실패한 주에도 뒤의 영구 삭제가 그대로 돌았다.
 */
describe("runMaintenanceTasks — 선행 성공 조건(requires)", () => {
    beforeEach(() => jest.clearAllMocks());

    it("선행이 실패하면 그 작업을 건너뛴다 (되돌릴 근거 없이 지우지 않는다)", async () => {
        const purged = jest.fn();
        await expect(runMaintenanceTasks("weekly", [
            { name: "backup", run: async () => { throw new Error("권한 없음"); } },
            { name: "purge", run: purged, requires: ["backup"] },
        ])).rejects.toThrow(MaintenancePartialFailureError);

        expect(purged).not.toHaveBeenCalled();
    });

    it("선행에 걸리지 않은 뒤 작업은 계속 돈다 (격리는 그대로)", async () => {
        const purged = jest.fn();
        const audited = jest.fn();
        await expect(runMaintenanceTasks("weekly", [
            { name: "backup", run: async () => { throw new Error("권한 없음"); } },
            { name: "purge", run: purged, requires: ["backup"] },
            { name: "audit", run: audited },
        ])).rejects.toThrow(MaintenancePartialFailureError);

        expect(purged).not.toHaveBeenCalled();
        expect(audited).toHaveBeenCalled();   // ← 격리 유지
    });

    it("건너뛴 작업은 사유와 함께 ERROR 로 알린다 (조용한 보류도 사고다)", async () => {
        await expect(runMaintenanceTasks("weekly", [
            { name: "backup", run: async () => { throw new Error("권한 없음"); } },
            { name: "purge", run: jest.fn(), requires: ["backup"] },
        ])).rejects.toThrow();

        expect(mockLog).toHaveBeenCalledWith(
            "ERROR", "weekly", expect.stringContaining("purge 건너뜀"),
            expect.objectContaining({ reason: expect.stringContaining("권한 없음") }),
        );
    });

    it("던지지 않아도 confirmSuccess 가 사유를 내면 뒤 작업을 막는다", async () => {
        // 백업의 실제 실패 모드가 이것이다 — 요청은 접수됐고 함수는 정상 종료했지만
        // export 완료가 확인되지 않았다.
        const purged = jest.fn();
        const result = await runMaintenanceTasks("weekly", [
            {
                name: "backup",
                run: async () => ({ status: "unknown" }),
                confirmSuccess: (r) => ((r as { status: string }).status === "succeeded" ? null : "완료 미확인"),
            },
            { name: "purge", run: purged, requires: ["backup"] },
        ]);

        expect(purged).not.toHaveBeenCalled();
        expect(result.unconfirmed).toEqual([{ name: "backup", reason: "완료 미확인" }]);
        expect(result.skipped).toEqual([{ name: "purge", reason: expect.stringContaining("완료 미확인") }]);
    });

    it("확인 미달은 실패가 아니다 — 던지지 않아 재시도를 태우지 않는다", async () => {
        await expect(runMaintenanceTasks("weekly", [
            { name: "backup", run: async () => ({ status: "unknown" }), confirmSuccess: () => "완료 미확인" },
            { name: "purge", run: jest.fn(), requires: ["backup"] },
        ])).resolves.toMatchObject({ failed: [] });
    });

    it("confirmSuccess 가 통과시키면 뒤 작업이 돈다", async () => {
        const purged = jest.fn();
        await runMaintenanceTasks("weekly", [
            { name: "backup", run: async () => ({ status: "succeeded" }), confirmSuccess: () => null },
            { name: "purge", run: purged, requires: ["backup"] },
        ]);

        expect(purged).toHaveBeenCalled();
    });

    it("선행이 아직 돌지 않았으면(이름 오타·순서 역전) 막는다 — 오타가 조용한 통과가 되지 않게", async () => {
        const purged = jest.fn();
        const result = await runMaintenanceTasks("weekly", [
            { name: "purge", run: purged, requires: ["backupFirestoer"] },   // 오타
            { name: "backupFirestore", run: async () => undefined },
        ]);

        expect(purged).not.toHaveBeenCalled();
        expect(result.skipped[0].reason).toContain("실행되지 않았");
    });

    it("건너뛴 작업을 선행으로 건 작업도 연쇄로 건너뛴다", async () => {
        const third = jest.fn();
        await expect(runMaintenanceTasks("weekly", [
            { name: "a", run: async () => { throw new Error("x"); } },
            { name: "b", run: jest.fn(), requires: ["a"] },
            { name: "c", run: third, requires: ["b"] },
        ])).rejects.toThrow();

        expect(third).not.toHaveBeenCalled();
    });
});

/**
 * 배선 검증 — 합치기가 만들 수 있는 두 가지 사고를 막는다.
 *
 *  (1) 같은 작업이 두 러너에 모두 들어가면 하루에 두 번 돈다. 파기·영구삭제 작업에서는
 *      그게 사고다.
 *  (2) 합치는 과정에서 작업이 조용히 빠지면, 그 정비는 **아무도 모르게 영원히 안 돈다** —
 *      실패 알림조차 오지 않으므로 눈으로는 절대 못 잡는다.
 */
describe("정비 배치 배선", () => {
    // 러너 모듈은 실제 스케줄러 핸들러를 import 하므로, 모듈 평가만 되도록 최소 목킹한다.
    it("새벽·주간 작업 목록이 겹치지 않고, 기대한 작업을 정확히 덮는다", async () => {
        const { NIGHTLY_TASKS } = await import("../scheduler/nightlyMaintenance");
        const { WEEKLY_TASKS } = await import("../scheduler/weeklyMaintenance");

        const nightly = NIGHTLY_TASKS.map((t) => t.name);
        const weekly = WEEKLY_TASKS.map((t) => t.name);

        // (1) 교집합 없음
        expect(nightly.filter((n) => weekly.includes(n))).toEqual([]);

        // (2) 합치기 전 개별 스케줄 함수였던 7개 + 2026-10 추가된 점검 알림
        //     + 2026-12 onUserDelete(1세대 트리거)를 대신한 익명화 작업이 하나도 빠지지 않았다
        expect([...nightly, ...weekly].sort()).toEqual([
            "anonymizeDeletedAuthUsers",
            "auditOrphanReferences",
            "auditReviewReminder",
            "autoPurgeOrgs",
            "backupFirestore",
            "cleanupCertificateImages",
            "reconcileRevokedAccess",
            "syncHolidays",
            "syncTerminatedBeneficiaries",
        ]);
    });

    it("주간 정비는 백업을 맨 먼저 돌린다 (영구 삭제보다 앞)", async () => {
        const { WEEKLY_TASKS } = await import("../scheduler/weeklyMaintenance");
        const names = WEEKLY_TASKS.map((t) => t.name);
        expect(names[0]).toBe("backupFirestore");
        expect(names.indexOf("backupFirestore")).toBeLessThan(names.indexOf("autoPurgeOrgs"));
    });

    /**
     * 순서만으로는 부족하다 — 순서는 "돈다" 를 보장할 뿐 "성공했다" 를 보장하지 않는다.
     * 이 배선이 빠지면 백업이 실패한 주에도 영구 삭제가 그대로 돈다(예전 동작).
     */
    it("영구 삭제는 백업 성공을 선행 조건으로 건다 (순서에만 의존하지 않는다)", async () => {
        const { WEEKLY_TASKS } = await import("../scheduler/weeklyMaintenance");
        const purge = WEEKLY_TASKS.find((t) => t.name === "autoPurgeOrgs");
        expect(purge?.requires).toContain("backupFirestore");
    });

    it("백업 작업은 성공 판정(confirmSuccess)을 달고 있다 — 요청 접수는 성공이 아니다", async () => {
        const { WEEKLY_TASKS } = await import("../scheduler/weeklyMaintenance");
        const backup = WEEKLY_TASKS.find((t) => t.name === "backupFirestore");
        expect(typeof backup?.confirmSuccess).toBe("function");
        expect(backup?.confirmSuccess?.({ status: "succeeded" })).toBeNull();
        expect(backup?.confirmSuccess?.({ status: "unknown", detail: "미확인" })).toBeTruthy();
        expect(backup?.confirmSuccess?.(undefined)).toBeTruthy();   // default-deny
    });

    it("고아 참조 점검은 선행 조건 없이 돈다 (읽기 전용 — 격리 유지)", async () => {
        const { WEEKLY_TASKS } = await import("../scheduler/weeklyMaintenance");
        expect(WEEKLY_TASKS.find((t) => t.name === "auditOrphanReferences")?.requires).toBeUndefined();
    });

    it("새벽 정비는 종결 반영을 맨 먼저 돌린다 (뒤 작업이 이용 상태를 읽는다)", async () => {
        const { NIGHTLY_TASKS } = await import("../scheduler/nightlyMaintenance");
        expect(NIGHTLY_TASKS.map((t) => t.name)[0]).toBe("syncTerminatedBeneficiaries");
    });
});
