/**
 * archiveAccessLogs — 월간 접속기록 아카이브가 실패하면 실패로 보이는가.
 *
 * export 는 장기 실행 작업이라 시작이 성공해도 나중에 실패할 수 있다. 예전에는 시작만 하고 끝나
 * 법정 아카이브가 실패해도 성공처럼 보였다(주간 백업은 이미 완료까지 확인한다).
 */
const mockLog = jest.fn();
jest.mock("../utils/helpers", () => ({ log: (...a: unknown[]) => mockLog(...a) }));
jest.mock("firebase-admin/storage", () => ({ getStorage: jest.fn() }));
jest.mock("firebase-functions/v2/scheduler", () => ({ onSchedule: (_o: unknown, h: unknown) => h }));

import { runArchiveAccessLogs } from "../scheduler/archiveAccessLogs";

const NOW = new Date("2026-12-02T03:10:00+09:00"); // → 2026-11 아카이브

function client(progress: Array<unknown | Error>, startError?: Error) {
    const check = jest.fn();
    for (const p of progress) {
        if (p instanceof Error) check.mockRejectedValueOnce(p);
        else check.mockResolvedValueOnce(p);
    }
    return {
        databasePath: (p: string, d: string) => `projects/${p}/databases/${d}`,
        exportDocuments: startError ? jest.fn().mockRejectedValue(startError) : jest.fn().mockResolvedValue([{ name: "op-1" }]),
        checkExportDocumentsProgress: check,
    };
}

/** 가짜 시계 — sleep 이 시간을 흘려보낸다 */
function fakeTime() {
    let t = 0;
    return { clock: () => t, sleep: async (ms: number) => { t += ms; } };
}

const base = { projectId: "proj", bucketName: "bucket", now: NOW, pollIntervalMs: 10, waitBudgetMs: 100 };

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "log").mockImplementation(() => {});
});

describe("runArchiveAccessLogs", () => {
    it("직전 달을 내보내고 완료될 때까지 확인한다", async () => {
        const c = client([{ done: false }, { done: true }]);
        await expect(runArchiveAccessLogs({ ...base, ...fakeTime(), client: c })).resolves.toBe("succeeded");
        expect(c.exportDocuments).toHaveBeenCalledWith(expect.objectContaining({
            outputUriPrefix: "gs://bucket/audit-archive/accessLogs/2026-11",
            collectionIds: ["accessLogs", "auditReviews"],
        }));
        expect(c.checkExportDocumentsProgress).toHaveBeenCalledTimes(2);
        expect(mockLog).not.toHaveBeenCalled();
    });

    it("export 가 오류로 끝나면 ERROR 로 알리고 던진다 (스케줄러 재시도)", async () => {
        const c = client([{ done: true, error: { message: "PERMISSION_DENIED" } }]);
        await expect(runArchiveAccessLogs({ ...base, ...fakeTime(), client: c })).rejects.toThrow(/PERMISSION_DENIED/);
        expect(mockLog).toHaveBeenCalledWith("ERROR", "archiveAccessLogs", expect.stringContaining("2026-11"), expect.anything());
    });

    it("시작 자체가 실패하면 ERROR 로 알리고 던진다", async () => {
        const c = client([], new Error("bucket does not exist"));
        await expect(runArchiveAccessLogs({ ...base, ...fakeTime(), client: c })).rejects.toThrow(/bucket/);
        expect(mockLog).toHaveBeenCalledWith("ERROR", "archiveAccessLogs", expect.stringContaining("시작 실패"), expect.anything());
    });

    it("예산 안에 끝나지 않으면 실패로 단정하지 않고 WARNING (재시도로 export 를 겹치지 않는다)", async () => {
        const c = client(Array.from({ length: 50 }, () => ({ done: false })));
        await expect(runArchiveAccessLogs({ ...base, ...fakeTime(), client: c })).resolves.toBe("unconfirmed");
        expect(mockLog).toHaveBeenCalledWith("WARNING", "archiveAccessLogs", expect.stringContaining("끝나지 않았습니다"), expect.anything());
        expect(mockLog).not.toHaveBeenCalledWith("ERROR", expect.anything(), expect.anything(), expect.anything());
    });

    it("진행 확인 자체가 실패해도 WARNING 으로 둔다", async () => {
        const c = client([new Error("UNAVAILABLE")]);
        await expect(runArchiveAccessLogs({ ...base, ...fakeTime(), client: c })).resolves.toBe("unconfirmed");
        expect(mockLog).toHaveBeenCalledWith("WARNING", "archiveAccessLogs", expect.stringContaining("확인하지 못했습니다"), expect.anything());
    });
});
