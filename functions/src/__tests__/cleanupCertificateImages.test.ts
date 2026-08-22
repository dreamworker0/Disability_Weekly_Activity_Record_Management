/**
 * cleanupCertificateImages.test.ts — 증빙서류 사본 보존기간 파기 스케줄러
 *
 * 이 스케줄러가 존재하는 이유는 **민감정보를 오래 들고 있지 않기 위해서**다.
 * 예전에는 승인 건만 지워서, 부적합해서 거절한 서류일수록 영구히 남는 거꾸로 된
 * 구조였다(증빙서류 자리에 상담일지가 올라온 사례가 실제로 그 상태였다).
 *
 * 그래서 고정하는 것:
 *   1. approved·rejected·pending **세 상태 모두** 대상이다
 *   2. 상태마다 기준 필드와 보존기간이 다르다 (pending 은 검토 중이라 더 길다)
 *   3. 지운 뒤에는 흔적을 남긴다 — 화면에서 '미제출'과 '파기됨'이 구분돼야 한다
 */
const mockWhere = jest.fn();
const mockGet = jest.fn();
const mockUpdate = jest.fn().mockResolvedValue(undefined);
const mockFileExists = jest.fn();
const mockFileDelete = jest.fn().mockResolvedValue(undefined);

/** `.where()` 체이닝 인자를 기록하는 최소 쿼리 스텁. 쿼리마다 새로 만든다. */
function makeQueryStub() {
    const stub: Record<string, unknown> = {
        where: (...args: unknown[]) => {
            mockWhere(...args);
            return stub;
        },
        get: () => mockGet(),
    };
    return stub;
}

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({ collection: () => makeQueryStub() }),
    FieldValue: { serverTimestamp: () => "mock-server-timestamp" },
    Timestamp: { fromDate: (date: Date) => ({ __date: date }) },
    QueryDocumentSnapshot: class {},
}));

jest.mock("firebase-admin/storage", () => ({
    getStorage: () => ({
        bucket: () => ({
            file: () => ({ exists: () => mockFileExists(), delete: () => mockFileDelete() }),
        }),
    }),
}));

jest.mock("firebase-functions/v2/scheduler", () => ({
    onSchedule: (_opts: unknown, handler: () => Promise<void>) => handler,
}));

const mockLog = jest.fn();
jest.mock("../utils/helpers", () => ({ log: (...args: unknown[]) => mockLog(...args) }));

import { runCleanupCertificateImages } from "../scheduler/cleanupCertificateImages";

// 스케줄 래퍼(nightlyMaintenance)와 분리된 핸들러를 직접 부른다 — 캐스팅이 필요 없다.
const run = runCleanupCertificateImages;

/** 기관 문서 스냅샷 흉내. ref.update 호출을 잡아 둔다. */
function orgDoc(id: string, data: Record<string, unknown>) {
    return { id, data: () => data, ref: { update: mockUpdate } };
}

/** where() 로 넘어간 (필드, 연산자, 값) 3요소 중 필드명만 뽑는다. */
function whereFields(): string[] {
    return mockWhere.mock.calls.map(call => String(call[0]));
}

beforeEach(() => {
    jest.clearAllMocks();
    mockFileExists.mockResolvedValue([true]);
    mockFileDelete.mockResolvedValue(undefined);
    mockUpdate.mockResolvedValue(undefined);
    mockGet.mockResolvedValue({ docs: [] });
});

describe("cleanupCertificateImages — 보존기간 파기", () => {
    describe("세 상태를 모두 조회한다", () => {
        it("approved·rejected·pending 을 각각 조회한다", async () => {
            await run();

            const statusValues = mockWhere.mock.calls
                .filter(call => call[0] === "status")
                .map(call => call[2]);
            expect(statusValues).toEqual(expect.arrayContaining(["approved", "rejected", "pending"]));
        });

        // ⭐ 회귀 방지: 거절 건이 빠지면 부적합 서류가 영구히 남는다.
        it("상태별 기준 필드를 쓴다 (approvedAt·rejectedAt·createdAt)", async () => {
            await run();

            expect(whereFields()).toEqual(expect.arrayContaining(["approvedAt", "rejectedAt", "createdAt"]));
        });

        it("pending 은 검토 중이라 더 긴 보존기간을 쓴다", async () => {
            await run();

            const cutoffOf = (field: string) => {
                const call = mockWhere.mock.calls.find(c => c[0] === field);
                return (call?.[2] as { __date: Date }).__date.getTime();
            };
            // 보존기간이 길수록 기준 시각(컷오프)이 과거다.
            expect(cutoffOf("createdAt")).toBeLessThan(cutoffOf("rejectedAt"));
            // 보존기간이 같으면 컷오프도 **정확히** 같다 — 한 실행은 하나의 기준 시각을 쓴다.
            // 규칙마다 new Date() 를 부르면 여기가 느린 러너에서 몇 ms 차이로 깨진다(실제 발생).
            expect(cutoffOf("approvedAt")).toEqual(cutoffOf("rejectedAt"));
        });
    });

    describe("파기 처리", () => {
        it("Storage 파일을 지우고 URL 을 비운다", async () => {
            mockGet.mockResolvedValueOnce({
                docs: [orgDoc("org-1", { name: "예가원", uniqueNumberImageUrl: "https://example/a.pdf" })],
            });

            await run();

            expect(mockFileDelete).toHaveBeenCalled();
            expect(mockUpdate).toHaveBeenCalledWith(
                expect.objectContaining({ uniqueNumberImageUrl: "" }),
            );
        });

        // ⭐ 이 흔적이 없으면 운영자가 파기된 건을 '서류 미제출'로 오해한다.
        it("파기 시각을 기록한다", async () => {
            mockGet.mockResolvedValueOnce({
                docs: [orgDoc("org-1", { name: "예가원", uniqueNumberImageUrl: "https://example/a.pdf" })],
            });

            await run();

            expect(mockUpdate).toHaveBeenCalledWith(
                expect.objectContaining({ certificateImageDeletedAt: "mock-server-timestamp" }),
            );
        });

        it("이미 비어 있는 문서는 건드리지 않는다", async () => {
            mockGet.mockResolvedValueOnce({ docs: [orgDoc("org-1", { name: "예가원", uniqueNumberImageUrl: "" })] });

            await run();

            expect(mockFileDelete).not.toHaveBeenCalled();
            expect(mockUpdate).not.toHaveBeenCalled();
        });

        it("Storage 에 파일이 없으면 삭제를 시도하지 않는다", async () => {
            mockFileExists.mockResolvedValue([false]);
            mockGet.mockResolvedValueOnce({
                docs: [orgDoc("org-1", { name: "예가원", uniqueNumberImageUrl: "https://example/a.pdf" })],
            });

            await run();

            expect(mockFileDelete).not.toHaveBeenCalled();
            // 그래도 URL 은 정리한다 — 실제 파일이 없는데 URL 만 남는 상태를 없앤다.
            expect(mockUpdate).toHaveBeenCalled();
        });
    });

    describe("실패를 삼키지 않는다", () => {
        // 파기 실패가 조용히 지나가면 민감정보가 무기한 잔존한다.
        it("한 건이 실패해도 나머지를 계속 처리하고 에러를 기록한다", async () => {
            mockFileDelete.mockRejectedValueOnce(new Error("storage down"));
            mockGet.mockResolvedValueOnce({
                docs: [
                    orgDoc("org-1", { name: "실패기관", uniqueNumberImageUrl: "https://example/a.pdf" }),
                    orgDoc("org-2", { name: "정상기관", uniqueNumberImageUrl: "https://example/b.pdf" }),
                ],
            });

            await run();

            expect(mockLog).toHaveBeenCalledWith(
                "ERROR",
                "cleanupCertificateImages",
                expect.stringContaining("실패기관"),
                expect.anything(),
            );
            // 두 번째 기관은 정상 처리된다
            expect(mockUpdate).toHaveBeenCalled();
        });
    });
});
