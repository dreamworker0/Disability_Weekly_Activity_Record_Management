import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * 활동기록 **조회** 경로 — 이 저장소에서 가장 조용하게 고장날 수 있는 곳이다.
 *
 * 멀티테넌트 격리의 실질 조건은 "모든 조회가 `orgId` 를 건다"이다. `firestore.rules` 가
 * 1차 방어지만, 규칙은 **쿼리를 좁혀 주지 않는다** — `where('orgId', ...)` 를 빠뜨린 쿼리는
 * 규칙에 막혀 그냥 `permission-denied` 로 실패하거나(기능 고장), 규칙이 회귀하면 남의 기관
 * 문서를 그대로 내준다. 어느 쪽이든 테스트 없이는 배포 뒤에야 안다.
 *
 * 그래서 이 파일은 함수별 결과값보다 **쿼리 제약**을 고정한다.
 */

const mockCollection = vi.fn(() => 'COL');
const mockDoc = vi.fn(() => 'DOC');
const mockGetDoc = vi.fn();
const mockGetDocs = vi.fn();
const mockGetDocsFromCache = vi.fn();
const mockGetCountFromServer = vi.fn();
const mockWhere = vi.fn((field: string, op: string, value: unknown) => ({ __where: [field, op, value] }));
const mockOrderBy = vi.fn((field: string, dir?: string) => ({ __orderBy: [field, dir ?? 'asc'] }));
const mockLimit = vi.fn((n: number) => ({ __limit: n }));
const mockQuery = vi.fn((...args: unknown[]) => ({ __constraints: args.slice(1) }));

vi.mock('firebase/firestore', () => ({
    collection: (...a: unknown[]) => mockCollection(...(a as [])),
    doc: (...a: unknown[]) => mockDoc(...(a as [])),
    getDoc: (...a: unknown[]) => mockGetDoc(...(a as [])),
    getDocs: (...a: unknown[]) => mockGetDocs(...(a as [])),
    getDocsFromCache: (...a: unknown[]) => mockGetDocsFromCache(...(a as [])),
    getCountFromServer: (...a: unknown[]) => mockGetCountFromServer(...(a as [])),
    query: (...a: unknown[]) => mockQuery(...(a as [])),
    where: (...a: unknown[]) => mockWhere(...(a as [string, string, unknown])),
    orderBy: (...a: unknown[]) => mockOrderBy(...(a as [string, string])),
    limit: (...a: unknown[]) => mockLimit(...(a as [number])),
    // schemas/common 이 z.instanceof(Timestamp) 로 참조한다 — 모의 모듈에 없으면
    // 스키마 모듈 로드 자체가 실패해 테스트가 한 건도 돌지 않는다.
    Timestamp: class MockTimestamp {
        constructor(private readonly d: Date) {}
        toDate() { return this.d; }
        static fromDate(d: Date) { return new MockTimestamp(d); }
        static now() { return new MockTimestamp(new Date()); }
    },
}));

vi.mock('../../../lib/firebase', () => ({ db: {} }));

const mockLoggerWarn = vi.fn();
vi.mock('../../../lib/logger', () => ({
    logger: { warn: (...a: unknown[]) => mockLoggerWarn(...a), error: vi.fn() },
}));

// 월 조회는 델타 동기화·로컬 캐시를 탄다. 이 파일의 관심사는 쿼리 제약이라
// 캐시는 항상 미스로, 동기화는 그대로 통과시키는 얇은 스텁으로 둔다.
const mockSyncMonth = vi.fn();
const mockPeekMonthCache = vi.fn();
vi.mock('../../../lib/firestore/monthlySync', () => ({
    syncMonth: (...a: unknown[]) => mockSyncMonth(...a),
    peekMonthCache: (...a: unknown[]) => mockPeekMonthCache(...a),
}));

import {
    getActivityRecordsByMonth,
    getMonthlyMyActivityRecords,
    getActivityRecordsByBeneficiary,
    getActivityRecordById,
    getTodayActivityCount,
    getRecentActivityRecords,
    getActivityRecordsByBeneficiariesAndDate,
    getPendingReviewRecords,
    getTodayActivities,
} from '../../../lib/firestore/activityRecordsQueries';
import { localCache } from '../../../lib/localCache';

const ORG = 'org-mine';
const OTHER = 'org-theirs';

/** 지금까지 만들어진 모든 where 절을 [field, op, value] 로 돌려준다. */
function whereCalls(): [string, string, unknown][] {
    return mockWhere.mock.calls as unknown as [string, string, unknown][];
}

function docSnap(id: string, data: Record<string, unknown>) {
    return { id, data: () => data, exists: () => true };
}

function makeRecord(over: Record<string, unknown> = {}) {
    return {
        orgId: ORG,
        beneficiaryId: 'b1',
        beneficiaryName: '홍길동',
        date: '2026-03-05',
        timeSlot: '오전',
        createdBy: 'u1',
        createdAt: '2026-03-05T00:00:00.000Z',
        updatedAt: '2026-03-05T00:00:00.000Z',
        status: 'completed',
        ...over,
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    localCache.clear();
    mockGetDocs.mockResolvedValue({ docs: [] });
    mockGetDocsFromCache.mockResolvedValue({ docs: [] });
    mockGetCountFromServer.mockResolvedValue({ data: () => ({ count: 0 }) });
    mockSyncMonth.mockResolvedValue([]);
    mockPeekMonthCache.mockResolvedValue(null);
});

afterEach(() => {
    vi.useRealTimers();
});

describe('활동기록 조회 — 모든 경로가 orgId 로 좁힌다', () => {
    // 서버를 실제로 때리는 조회들. 월 조회의 기본 경로는 syncMonth 가 대신 쿼리하므로
    // 여기서 제외하고 아래에서 따로 본다.
    const cases: [string, () => Promise<unknown>][] = [
        ['getMonthlyMyActivityRecords', () => getMonthlyMyActivityRecords(ORG, 'u1', '2026-03')],
        ['getActivityRecordsByBeneficiary', () => getActivityRecordsByBeneficiary(ORG, 'b1', '2026-03')],
        ['getTodayActivityCount', () => getTodayActivityCount(ORG)],
        ['getRecentActivityRecords', () => getRecentActivityRecords(ORG)],
        ['getActivityRecordsByBeneficiariesAndDate', () => getActivityRecordsByBeneficiariesAndDate(ORG, ['b1'], '2026-03-05')],
        ['getPendingReviewRecords', () => getPendingReviewRecords(ORG)],
        ['getTodayActivities', () => getTodayActivities(ORG)],
        ['getActivityRecordsByMonth(fromCache)', () => getActivityRecordsByMonth(ORG, '2026-03', { fromCache: true })],
    ];

    it.each(cases)('%s 는 orgId 동등 조건을 건다', async (_name, run) => {
        await run();
        expect(whereCalls()).toContainEqual(['orgId', '==', ORG]);
    });
});

describe('getActivityRecordById — 코드 레벨 격리 재확인', () => {
    it('내 기관 문서는 돌려준다', async () => {
        mockGetDoc.mockResolvedValue(docSnap('r1', makeRecord()));
        const found = await getActivityRecordById(ORG, 'r1');
        expect(found?.id).toBe('r1');
    });

    /**
     * 단건 조회는 문서 id 로 바로 읽어 `where` 를 걸 수 없다. 그래서 읽은 **뒤에** orgId 를
     * 확인한다. rules 가 회귀해도 여기서 한 번 더 막는 것이 이 코드의 존재 이유이므로,
     * 이 테스트가 깨지면 그 방어가 사라진 것이다.
     */
    it('다른 기관 문서는 null 이고, 조용히 넘어가지 않는다', async () => {
        mockGetDoc.mockResolvedValue(docSnap('r1', makeRecord({ orgId: OTHER })));
        const found = await getActivityRecordById(ORG, 'r1');
        expect(found).toBeNull();
        expect(mockLoggerWarn).toHaveBeenCalledWith(expect.stringContaining('[org-isolation]'));
    });

    it('없는 문서는 null', async () => {
        mockGetDoc.mockResolvedValue({ exists: () => false });
        expect(await getActivityRecordById(ORG, 'nope')).toBeNull();
    });
});

describe('getActivityRecordsByMonth', () => {
    it('기본 경로는 델타 동기화를 태우고, 같은 인자 재호출은 캐시로 답한다', async () => {
        mockSyncMonth.mockResolvedValue([makeRecord({ beneficiaryName: '나' }), makeRecord({ beneficiaryName: '가' })]);
        const first = await getActivityRecordsByMonth(ORG, '2026-03');
        const second = await getActivityRecordsByMonth(ORG, '2026-03');

        expect(mockSyncMonth).toHaveBeenCalledTimes(1);
        expect(second).toEqual(first);
        // 표시 순서는 (날짜, 이용자명). syncMonth 는 (date, id) 순으로 주므로 재정렬이 필요하다.
        expect(first.map(r => r.beneficiaryName)).toEqual(['가', '나']);
    });

    it('기관이 다르면 캐시를 공유하지 않는다', async () => {
        await getActivityRecordsByMonth(ORG, '2026-03');
        await getActivityRecordsByMonth(OTHER, '2026-03');
        expect(mockSyncMonth).toHaveBeenCalledTimes(2);
        expect(mockSyncMonth.mock.calls.map(c => (c[0] as { orgId: string }).orgId)).toEqual([ORG, OTHER]);
    });

    // 콜드 로딩 첫 페인트 경로. 월 델타 캐시가 있으면 Firestore 를 아예 건드리지 않아야 한다 —
    // 여기서 서버를 타면 "캐시 우선"이라는 설계가 조용히 무너진다.
    it('fromCache 는 월 캐시가 있으면 Firestore 를 읽지 않는다', async () => {
        mockPeekMonthCache.mockResolvedValue([makeRecord()]);
        const rows = await getActivityRecordsByMonth(ORG, '2026-03', { fromCache: true });
        expect(rows).toHaveLength(1);
        expect(mockGetDocsFromCache).not.toHaveBeenCalled();
        expect(mockGetDocs).not.toHaveBeenCalled();
    });

    it('fromCache 는 월 캐시가 없으면 SDK 캐시로 폴백하고 서버는 안 탄다', async () => {
        mockPeekMonthCache.mockResolvedValue(null);
        mockGetDocsFromCache.mockResolvedValue({ docs: [docSnap('r1', makeRecord())] });
        const rows = await getActivityRecordsByMonth(ORG, '2026-03', { fromCache: true });
        expect(rows).toHaveLength(1);
        expect(mockGetDocs).not.toHaveBeenCalled();
    });
});

describe('getActivityRecordsByBeneficiariesAndDate — in 쿼리 10개 제한', () => {
    it('이용자가 없으면 조회하지 않는다', async () => {
        expect(await getActivityRecordsByBeneficiariesAndDate(ORG, [], '2026-03-05')).toEqual([]);
        expect(mockGetDocs).not.toHaveBeenCalled();
    });

    /**
     * Firestore `in` 은 10개가 상한이다. 11명짜리 반에서 청크 분할이 사라지면 쿼리가
     * **던지지 않고** 실패하거나 일부만 돌아온다 — 화면에는 "기록 없음"으로 보인다.
     */
    it('11명이면 10 + 1 로 쪼개 조회한다', async () => {
        const ids = Array.from({ length: 11 }, (_, i) => `b${i}`);
        await getActivityRecordsByBeneficiariesAndDate(ORG, ids, '2026-03-05');

        expect(mockGetDocs).toHaveBeenCalledTimes(2);
        const inClauses = whereCalls().filter(([, op]) => op === 'in').map(([, , v]) => v as string[]);
        expect(inClauses.map(c => c.length)).toEqual([10, 1]);
        expect(inClauses.flat()).toEqual(ids);
    });

    it('청크 결과를 모두 합쳐 돌려준다', async () => {
        const ids = Array.from({ length: 11 }, (_, i) => `b${i}`);
        mockGetDocs
            .mockResolvedValueOnce({ docs: Array.from({ length: 10 }, (_, i) => docSnap(`r${i}`, makeRecord())) })
            .mockResolvedValueOnce({ docs: [docSnap('r10', makeRecord())] });
        const rows = await getActivityRecordsByBeneficiariesAndDate(ORG, ids, '2026-03-05');
        expect(rows).toHaveLength(11);
    });
});

describe('오늘 기준 조회는 로컬 날짜를 쓴다', () => {
    /**
     * `toISOString()` 은 UTC 라 KST 자정~오전 9시 사이에 **전날**을 가리킨다. 그 시간대에
     * 대시보드가 빈 화면이 되는 종류의 버그라 눈에 잘 안 띈다.
     */
    it('KST 새벽에도 그날 날짜로 조회한다', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-03-05T01:00:00+09:00'));
        await getTodayActivities(ORG);
        expect(whereCalls()).toContainEqual(['date', '==', '2026-03-05']);

        vi.clearAllMocks();
        mockGetCountFromServer.mockResolvedValue({ data: () => ({ count: 3 }) });
        expect(await getTodayActivityCount(ORG)).toBe(3);
        expect(whereCalls()).toContainEqual(['date', '==', '2026-03-05']);
    });
});

describe('목록 조회의 상한', () => {
    it('최근 기록은 기본 5건', async () => {
        await getRecentActivityRecords(ORG);
        expect(mockLimit).toHaveBeenCalledWith(5);
    });

    // 상한이 사라지면 확인 대기가 밀린 기관에서 화면이 수천 줄이 된다.
    it('확인 대기 기록은 50건으로 자른다', async () => {
        await getPendingReviewRecords(ORG);
        expect(mockLimit).toHaveBeenCalledWith(50);
        expect(whereCalls()).toContainEqual(['status', '==', 'pending_review']);
    });
});
