/**
 * maintenanceRunner — 배치를 한 함수로 묶을 때 잃으면 안 되는 두 성질을 고정한다.
 *
 * 1. **실패 격리** — 앞 작업이 던져도 뒤 작업이 돈다. (합치기 전에는 별도 함수라 당연했다)
 * 2. **실패 신호** — 그렇다고 삼키지 않는다. 하나라도 실패하면 던져서 스케줄러 재시도·
 *    실패 알림이 종전처럼 걸리게 한다.
 *
 * 둘 중 하나만 지키면 합치기가 퇴보가 된다 — 격리 없이는 한 작업이 나머지를 죽이고,
 * 신호 없이는 실패가 로그에만 남아 아무도 모른다.
 */
const mockLog = jest.fn();
jest.mock("../utils/helpers", () => ({ log: (...a: unknown[]) => mockLog(...a) }));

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

    it("모두 성공하면 던지지 않는다", async () => {
        await expect(runMaintenanceTasks("test", [
            { name: "a", run: async () => undefined },
        ])).resolves.toBeUndefined();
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
        await expect(runMaintenanceTasks("test", [])).resolves.toBeUndefined();
        expect(mockLog).not.toHaveBeenCalled();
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
    it("새벽·주간 작업 목록이 겹치지 않고, 기대한 7개를 정확히 덮는다", async () => {
        const { NIGHTLY_TASKS } = await import("../scheduler/nightlyMaintenance");
        const { WEEKLY_TASKS } = await import("../scheduler/weeklyMaintenance");

        const nightly = NIGHTLY_TASKS.map((t) => t.name);
        const weekly = WEEKLY_TASKS.map((t) => t.name);

        // (1) 교집합 없음
        expect(nightly.filter((n) => weekly.includes(n))).toEqual([]);

        // (2) 합치기 전 개별 스케줄 함수였던 7개가 하나도 빠지지 않았다
        expect([...nightly, ...weekly].sort()).toEqual([
            "auditOrphanReferences",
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

    it("새벽 정비는 종결 반영을 맨 먼저 돌린다 (뒤 작업이 이용 상태를 읽는다)", async () => {
        const { NIGHTLY_TASKS } = await import("../scheduler/nightlyMaintenance");
        expect(NIGHTLY_TASKS.map((t) => t.name)[0]).toBe("syncTerminatedBeneficiaries");
    });
});
