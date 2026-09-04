/**
 * syncTerminatedBeneficiaries.test.ts — 예정 종결 도래 시 이용 상태 전환 스케줄러
 *
 * 가장 무서운 회귀는 **쿼리 하한(`terminationDate > ''`)이 빠지는 것**이다. 종결일자가 빈 문자열인
 * 기존 문서가 수백 건 있는데, 문자열 비교상 `'' <= '2026-08-13'` 이 참이라 하한이 없으면 재적
 * 이용자 전원이 하룻밤에 비활성화된다. 그 경계를 고정하는 것이 이 테스트의 목적이다.
 */
const mockGet = jest.fn();
const mockWhere = jest.fn();
const mockBatchUpdate = jest.fn();
const mockBatchCommit = jest.fn().mockResolvedValue(undefined);
const mockCollection = jest.fn();

/** `.where()` 를 체이닝하며 호출 인자를 모두 기록하는 최소 쿼리 스텁. */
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

jest.mock('firebase-admin/firestore', () => ({
    getFirestore: () => ({
        collection: (name: string) => {
            mockCollection(name);
            return makeQueryStub();
        },
        batch: () => ({ update: mockBatchUpdate, commit: mockBatchCommit }),
    }),
    FieldValue: { serverTimestamp: () => 'mock-server-timestamp' },
}));
jest.mock('firebase-functions/v2/scheduler', () => ({
    onSchedule: (_opts: unknown, handler: (...args: unknown[]) => unknown) => handler,
}));
const mockLog = jest.fn();
jest.mock('../utils/helpers', () => ({ log: (...args: unknown[]) => mockLog(...args) }));

import { runSyncTerminatedBeneficiaries } from '../scheduler/syncTerminatedBeneficiaries';

/** onSchedule 을 통과시킨 핸들러 — 인자 없이 호출한다. */
// 스케줄 래퍼(nightlyMaintenance)와 분리된 핸들러를 직접 부른다 — 캐스팅이 필요 없다.
const run = runSyncTerminatedBeneficiaries;

function docStub(id: string) {
    return { id, ref: { id } };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockResolvedValue({ empty: true, docs: [] });
});

describe('syncTerminatedBeneficiaries — 쿼리 경계', () => {
    it('beneficiaries 컬렉션을 대상으로 한다', async () => {
        await run();
        expect(mockCollection).toHaveBeenCalledWith('beneficiaries');
    });

    it("종결일자 하한을 '' 초과로 건다 — 없으면 종결일자 미입력 문서가 통째로 비활성화된다", async () => {
        await run();
        expect(mockWhere).toHaveBeenCalledWith('terminationDate', '>', '');
    });

    it('이미 비활성인 문서는 건드리지 않는다 (멱등)', async () => {
        await run();
        expect(mockWhere).toHaveBeenCalledWith('isActive', '==', true);
    });

    it('종결일 당일은 남기고 지난 것만 잡는다 — 상한이 오늘(KST) 이하', async () => {
        await run();
        const upperBound = mockWhere.mock.calls.find(
            (c) => c[0] === 'terminationDate' && c[1] === '<='
        );
        expect(upperBound).toBeDefined();
        expect(upperBound?.[2]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
});

describe('syncTerminatedBeneficiaries — 전환 처리', () => {
    it('대상이 없으면 배치를 커밋하지 않는다', async () => {
        mockGet.mockResolvedValue({ empty: true, docs: [] });
        await run();
        expect(mockBatchCommit).not.toHaveBeenCalled();
    });

    it('대상 문서의 isActive 를 false 로 내린다', async () => {
        mockGet.mockResolvedValue({ empty: false, docs: [docStub('b1'), docStub('b2')] });

        await run();

        expect(mockBatchUpdate).toHaveBeenCalledTimes(2);
        expect(mockBatchUpdate).toHaveBeenCalledWith(
            { id: 'b1' },
            expect.objectContaining({ isActive: false })
        );
        expect(mockBatchCommit).toHaveBeenCalledTimes(1);
    });

    it('400건을 넘으면 배치를 나눠 커밋한다 (Firestore 500건 상한)', async () => {
        const docs = Array.from({ length: 401 }, (_, i) => docStub(`b${i}`));
        mockGet.mockResolvedValue({ empty: false, docs });

        await run();

        expect(mockBatchUpdate).toHaveBeenCalledTimes(401);
        expect(mockBatchCommit).toHaveBeenCalledTimes(2);
    });

    it('쿼리가 실패해도 던지지 않는다 — 다음 날 실행이 밀린 분까지 정리한다', async () => {
        mockGet.mockRejectedValue(new Error('boom'));

        await expect(run()).resolves.toBeUndefined();
        expect(mockLog).toHaveBeenCalledWith(
            'ERROR',
            'syncTerminatedBeneficiaries',
            expect.any(String),
            expect.objectContaining({ error: 'boom' })
        );
    });
});
