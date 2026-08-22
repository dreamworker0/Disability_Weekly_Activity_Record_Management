/**
 * reminderDedup — 기관별 리마인더 중복 발송 가드 단위 테스트.
 *
 * 이 가드가 없으면 정기 스케줄러와 수동 일괄 발송이 같은 기관에 겹쳐 알림톡이 두 번 간다
 * (건당 발송 비용 + 이용자 민원). 선점 실패 시 **보내지 않는 쪽**으로 기울이는 것도
 * 의도한 설계이므로 함께 고정한다.
 */
const mockTxGet = jest.fn();
const mockTxSet = jest.fn();
const mockDocSet = jest.fn().mockResolvedValue(undefined);
const mockRunTransaction = jest.fn();

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: () => ({
            doc: () => ({
                collection: () => ({ doc: () => ({ set: mockDocSet }) }),
            }),
        }),
        runTransaction: mockRunTransaction,
    }),
}));

import {
    claimReminderSlot,
    releaseReminderSlot,
    REMINDER_DEDUP_WINDOW_MS,
} from "../utils/reminderDedup";

const NOW = 1_800_000_000_000;

/** 실제 runTransaction 처럼 콜백을 실행해 주는 기본 구현. */
function runsTransaction() {
    mockRunTransaction.mockImplementation((fn: (tx: unknown) => Promise<unknown>) =>
        fn({ get: mockTxGet, set: mockTxSet })
    );
}

describe("claimReminderSlot", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        runsTransaction();
        jest.spyOn(console, "error").mockImplementation(() => undefined);
    });

    it("기록이 없는 기관은 선점에 성공한다", async () => {
        mockTxGet.mockResolvedValue({ exists: false, data: () => undefined });
        await expect(claimReminderSlot("org-1", "manual", NOW)).resolves.toBe(true);
        expect(mockTxSet).toHaveBeenCalledWith(
            expect.anything(),
            { lastSentAt: NOW, lastSentBy: "manual" },
            { merge: true }
        );
    });

    it("창 안에 이미 보낸 기관은 거절하고 기록을 덮어쓰지 않는다", async () => {
        mockTxGet.mockResolvedValue({ exists: true, data: () => ({ lastSentAt: NOW - 1000 }) });
        await expect(claimReminderSlot("org-1", "manual", NOW)).resolves.toBe(false);
        expect(mockTxSet).not.toHaveBeenCalled();
    });

    it("창을 벗어나면 다시 선점한다 (다음 주 정기 발송을 막지 않는다)", async () => {
        mockTxGet.mockResolvedValue({
            exists: true,
            data: () => ({ lastSentAt: NOW - REMINDER_DEDUP_WINDOW_MS - 1 }),
        });
        await expect(claimReminderSlot("org-1", "scheduled", NOW)).resolves.toBe(true);
    });

    it("창 경계(정확히 7일)에서는 선점을 허용한다", async () => {
        mockTxGet.mockResolvedValue({
            exists: true,
            data: () => ({ lastSentAt: NOW - REMINDER_DEDUP_WINDOW_MS }),
        });
        await expect(claimReminderSlot("org-1", "scheduled", NOW)).resolves.toBe(true);
    });

    it("해제된 기록(lastSentAt 0)은 즉시 재선점할 수 있다", async () => {
        // 발송 실패로 되돌린 기관은 다음 시도에서 다시 가야 한다.
        mockTxGet.mockResolvedValue({ exists: true, data: () => ({ lastSentAt: 0 }) });
        await expect(claimReminderSlot("org-1", "manual", NOW)).resolves.toBe(true);
    });

    it("lastSentAt 이 깨진 문서는 미발송으로 보고 선점한다", async () => {
        mockTxGet.mockResolvedValue({ exists: true, data: () => ({ lastSentAt: "이상한값" }) });
        await expect(claimReminderSlot("org-1", "manual", NOW)).resolves.toBe(true);
    });

    it("Firestore 장애 시에는 보내지 않는 쪽으로 막는다", async () => {
        // 통과시키면 중복 발송이 된다. 알림톡은 재발송보다 미발송이 덜 나쁘다.
        mockRunTransaction.mockRejectedValue(new Error("UNAVAILABLE"));
        await expect(claimReminderSlot("org-1", "manual", NOW)).resolves.toBe(false);
    });
});

describe("releaseReminderSlot", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, "error").mockImplementation(() => undefined);
    });

    it("선점을 0 으로 되돌려 재시도를 허용한다", async () => {
        await releaseReminderSlot("org-1");
        expect(mockDocSet).toHaveBeenCalledWith({ lastSentAt: 0 }, { merge: true });
    });

    it("되돌리기가 실패해도 던지지 않는다 (전체 발송을 멈추지 않는다)", async () => {
        mockDocSet.mockRejectedValueOnce(new Error("UNAVAILABLE"));
        await expect(releaseReminderSlot("org-1")).resolves.toBeUndefined();
    });
});
