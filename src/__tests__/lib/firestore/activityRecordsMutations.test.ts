import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 활동기록 **쓰기** 경로 중 기존 `activityRecords.test.ts` 가 다루지 않던 것들 —
 * 삭제, 확인/확인취소, 프로그램 일괄 변경.
 *
 * 여기서 놓치면 조용히 새는 것들:
 *  - 삭제 시 월 델타 캐시에서 id 를 안 빼면 다음 동기화의 개수 대조가 어긋나 **월 전체
 *    재페치(수천 read)로 회귀한다.** 화면은 멀쩡하고 요금만 는다.
 *  - 캐시 제거를 localCache 무효화보다 **뒤에** 하면, 무효화가 깨운 재동기화가 아직
 *    지워지지 않은 캐시를 읽어 삭제한 기록이 되살아난 것처럼 보인다.
 *  - 일괄 변경의 청크 크기가 Firestore 배치 상한(500)을 넘으면 그 배치만 통째로 실패한다.
 */

const mockDoc = vi.fn((_db: unknown, col: string, id: string) => ({ __doc: `${col}/${id}` }));
const mockDeleteDoc = vi.fn(async () => undefined);
const mockUpdateDoc = vi.fn(async (..._args: unknown[]) => undefined);
const mockBatchUpdate = vi.fn();
const mockBatchCommit = vi.fn(async () => undefined);
const mockWriteBatch = vi.fn(() => ({ update: mockBatchUpdate, commit: mockBatchCommit, set: vi.fn(), delete: vi.fn() }));

vi.mock('firebase/firestore', () => ({
    collection: vi.fn(() => 'COL'),
    doc: (...a: unknown[]) => mockDoc(...(a as [unknown, string, string])),
    deleteDoc: (...a: unknown[]) => mockDeleteDoc(...(a as [])),
    updateDoc: (...a: unknown[]) => mockUpdateDoc(...(a as [])),
    addDoc: vi.fn(async () => ({ id: 'new-id' })),
    getDoc: vi.fn(),
    getDocs: vi.fn(async () => ({ docs: [] })),
    query: vi.fn(),
    where: vi.fn(),
    orderBy: vi.fn(),
    limit: vi.fn(),
    runTransaction: vi.fn(),
    writeBatch: (...a: unknown[]) => mockWriteBatch(...(a as [])),
    serverTimestamp: () => 'SERVER_TS',
    Timestamp: { now: () => ({ toDate: () => new Date() }), fromDate: (d: Date) => ({ toDate: () => d }) },
}));

vi.mock('../../../lib/firebase', () => ({ db: {} }));

// removeIdEverywhere 는 monthlySync 가 아니라 monthCache 에 있다 — 엉뚱한 모듈을 모의하면
// 진짜 구현(IndexedDB)이 그대로 돌아 테스트가 조용히 무의미해진다.
const mockRemoveIdEverywhere = vi.fn(async (..._args: unknown[]) => undefined);
const mockDropMonths = vi.fn(async () => undefined);
vi.mock('../../../lib/monthCache', () => ({
    removeIdEverywhere: (...a: unknown[]) => mockRemoveIdEverywhere(...a),
    dropMonths: (...a: unknown[]) => mockDropMonths(...(a as [])),
}));

vi.mock('../../../lib/firestore/beneficiaries', () => ({
    getBeneficiaries: vi.fn().mockResolvedValue([]),
}));

import {
    deleteActivityRecord,
    confirmActivityRecord,
    unconfirmActivityRecord,
    batchUpdateProgramByRecordIds,
    uploadActivityRecordsBatch,
} from '../../../lib/firestore/activityRecordsMutations';
import { localCache } from '../../../lib/localCache';

beforeEach(() => {
    vi.clearAllMocks();
    localCache.clear();
});

describe('deleteActivityRecord', () => {
    it('문서를 지우고 월 캐시에서도 뺀다', async () => {
        await deleteActivityRecord('r1');
        expect(mockDeleteDoc).toHaveBeenCalledTimes(1);
        expect(mockRemoveIdEverywhere).toHaveBeenCalledWith('activityRecords', 'r1');
    });

    /**
     * 순서가 계약이다. 캐시 제거가 localCache 무효화보다 늦으면, 무효화가 깨운 하이브리드
     * 리스너의 재동기화가 **아직 그 id 가 들어 있는** 캐시를 읽는다.
     */
    it('캐시에서 뺀 뒤에 localCache 를 무효화한다', async () => {
        const order: string[] = [];
        mockRemoveIdEverywhere.mockImplementation(async () => { order.push('removeId'); });
        const unsub = localCache.subscribe('activityRecords_org-1_2026-03', () => order.push('invalidate'));

        await deleteActivityRecord('r1');
        unsub();

        expect(order).toEqual(['removeId', 'invalidate']);
    });

    it('활동기록 캐시 전체를 무효화한다 — 월 하나만이 아니다', async () => {
        const hits: string[] = [];
        const u1 = localCache.subscribe('activityRecords_org-1_2026-02', () => hits.push('2026-02'));
        const u2 = localCache.subscribe('activityRecords_org-1_2026-03', () => hits.push('2026-03'));

        await deleteActivityRecord('r1');
        u1(); u2();

        // 날짜를 옮긴 수정·삭제가 어느 달에 영향을 줄지 호출부가 모르기 때문에 접두어로 턴다.
        expect(hits.sort()).toEqual(['2026-02', '2026-03']);
    });
});

describe('확인 / 확인취소', () => {
    it('확인은 completed 로 바꾸고 updatedAt 을 서버 시각으로 찍는다', async () => {
        await confirmActivityRecord('r1');
        expect(mockUpdateDoc).toHaveBeenCalledWith(
            expect.anything(),
            { status: 'completed', updatedAt: 'SERVER_TS' },
        );
    });

    it('확인취소는 pending_review 로 되돌린다', async () => {
        await unconfirmActivityRecord('r1');
        expect(mockUpdateDoc).toHaveBeenCalledWith(
            expect.anything(),
            { status: 'pending_review', updatedAt: 'SERVER_TS' },
        );
    });

    /**
     * `updatedAt` 은 하이브리드 리스너의 워터마크 기준이다. 클라이언트 시각을 쓰면
     * 기기 시계가 느린 경우 좁은 리스너가 그 변경을 **못 보고 지나간다** — 관리자가 확인해도
     * 다른 기기 화면이 안 바뀐다.
     */
    it.each([
        ['확인', confirmActivityRecord],
        ['확인취소', unconfirmActivityRecord],
    ])('%s 은 클라이언트 시각을 쓰지 않는다', async (_l, fn) => {
        await fn('r1');
        const patch = mockUpdateDoc.mock.calls[0][1] as { updatedAt: unknown };
        expect(patch.updatedAt).toBe('SERVER_TS');
    });
});

describe('batchUpdateProgramByRecordIds', () => {
    it('대상이 없으면 아무 배치도 만들지 않는다', async () => {
        expect(await batchUpdateProgramByRecordIds([], '새 프로그램')).toBe(0);
        expect(mockWriteBatch).not.toHaveBeenCalled();
    });

    it('프로그램명만 바꾸면 시간은 건드리지 않는다', async () => {
        await batchUpdateProgramByRecordIds(['r1', 'r2'], '요리교실');
        expect(mockBatchUpdate).toHaveBeenCalledTimes(2);
        expect(mockBatchUpdate.mock.calls[0][1]).toEqual({
            programCategory: '요리교실',
            updatedAt: 'SERVER_TS',
        });
    });

    it('시간 지정이 있으면 시작·종료도 함께 바꾼다', async () => {
        await batchUpdateProgramByRecordIds(['r1'], '요리교실', { startTime: '13:00', endTime: '15:00' });
        expect(mockBatchUpdate.mock.calls[0][1]).toEqual({
            programCategory: '요리교실',
            startTime: '13:00',
            endTime: '15:00',
            updatedAt: 'SERVER_TS',
        });
    });

    /**
     * Firestore 배치 상한은 500 이다. 450 으로 자르는 것이 그 여유고, 이 경계가 무너지면
     * 큰 반의 일괄 변경만 통째로 실패한다 — 작은 기관에서는 재현되지 않는다.
     */
    it('451건이면 450 + 1 두 배치로 나눈다', async () => {
        const ids = Array.from({ length: 451 }, (_, i) => `r${i}`);
        expect(await batchUpdateProgramByRecordIds(ids, '요리교실')).toBe(451);

        expect(mockWriteBatch).toHaveBeenCalledTimes(2);
        expect(mockBatchCommit).toHaveBeenCalledTimes(2);
        expect(mockBatchUpdate).toHaveBeenCalledTimes(451);
    });

    it('정확히 450건이면 배치는 하나다', async () => {
        await batchUpdateProgramByRecordIds(Array.from({ length: 450 }, (_, i) => `r${i}`), 'x');
        expect(mockWriteBatch).toHaveBeenCalledTimes(1);
    });
});

/**
 * 일괄 업로드의 캐시 처리.
 *
 * 캐시 무효화가 **성공 경로에만** 있으면, 중간에 실패했을 때 이미 교체된 단위의 옛 문서가
 * IndexedDB 월 캐시에 남는다. 하이브리드 리스너는 타 기기 삭제를 즉시 잡지 못하므로
 * (ADR-0005) 그 유령 기록이 최대 5분간 화면에 남아, 사용자는 업로드가 안 된 줄 안다.
 */
describe('uploadActivityRecordsBatch — 캐시 무효화', () => {
    const record = (date: string, beneficiaryId: string) => ({
        date, beneficiaryId, beneficiaryName: '홍길동', timeSlot: '1교시',
        programCategory: '', startTime: '', endTime: '', status: 'completed' as const,
        supportContent: '', paymentApproved: false, paymentModified: false,
    });

    it('성공하면 영향받은 월을 폐기하고 localCache 를 무효화한다', async () => {
        const hits: string[] = [];
        const unsub = localCache.subscribe('activityRecords_org-1_2026-03', () => hits.push('invalidate'));

        const result = await uploadActivityRecordsBatch('org-1', 'uid', [record('2026-03-02', 'b1')]);
        unsub();

        expect(result.insertedCount).toBe(1);
        expect(mockDropMonths).toHaveBeenCalledWith('activityRecords', 'org-1', ['2026-03']);
        expect(hits).toEqual(['invalidate']);
    });

    it('커밋이 실패해 던져도 캐시 무효화는 실행된다 (finally)', async () => {
        mockBatchCommit.mockRejectedValueOnce(new Error('네트워크 오류'));
        const hits: string[] = [];
        const unsub = localCache.subscribe('activityRecords_org-1_2026-03', () => hits.push('invalidate'));

        await expect(uploadActivityRecordsBatch('org-1', 'uid', [record('2026-03-02', 'b1')]))
            .rejects.toThrow('네트워크 오류');
        unsub();

        expect(mockDropMonths).toHaveBeenCalledWith('activityRecords', 'org-1', ['2026-03']);
        expect(hits).toEqual(['invalidate']);
    });

    it('여러 달이 섞여 있으면 모두 폐기한다 (중복 제거)', async () => {
        await uploadActivityRecordsBatch('org-1', 'uid', [
            record('2026-03-02', 'b1'), record('2026-03-03', 'b1'), record('2026-04-01', 'b2'),
        ]);

        expect(mockDropMonths).toHaveBeenCalledWith('activityRecords', 'org-1', ['2026-03', '2026-04']);
    });

    it('요청 수가 아니라 실제 삽입 수를 돌려준다', async () => {
        const result = await uploadActivityRecordsBatch('org-1', 'uid', [
            record('2026-03-02', 'b1'), record('2026-03-02', 'b1'),
        ]);
        expect(result.insertedCount).toBe(2);
        expect(result.committed).toEqual([['2026-03-02', 'b1']]);
    });
});
