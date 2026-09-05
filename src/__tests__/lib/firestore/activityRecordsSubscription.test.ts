import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * 활동기록 하이브리드 실시간 구독 — 읽기 비용을 줄이려고 "월 전체 onSnapshot" 을
 * "델타 동기화 + 좁은 리스너 + 주기 재대조"로 바꾼 경로다. 지금까지 테스트가 없었다.
 *
 * 여기 있는 모든 실패 모드는 **던지지 않는다**:
 *  - 폴백이 안 걸리면 화면이 그냥 갱신을 멈춘다(에러 없음).
 *  - 오프라인 중에 재동기화가 돌면 큐잉된 로컬 변경의 낙관적 UI 가 서버 상태에 덮여
 *    **사용자가 방금 입력한 것이 사라진 것처럼 보인다.**
 *  - 정리(unsubscribe)에서 인터벌·리스너를 놓치면 월을 넘길 때마다 리스너가 쌓여
 *    읽기 비용이 되레 는다 — 비용 절감이 목적이던 변경이 반대로 작동한다.
 *
 * 그래서 결과값보다 **구독의 수명주기와 폴백 조건**을 고정한다.
 */

const mockOnSnapshot = vi.fn();
const mockWhere = vi.fn((field: string, op: string, value: unknown) => ({ __where: [field, op, value] }));
const mockQuery = vi.fn((...args: unknown[]) => ({ __constraints: args.slice(1) }));

// ⚠️ vi.mock 팩토리는 파일 최상단으로 끌어올려진다 — 바깥에 선언한 클래스를 참조하면
// "Cannot access before initialization" 으로 모듈 로드 자체가 실패한다. 팩토리 안에서 만든다.
vi.mock('firebase/firestore', () => {
    class MockTimestamp {
        constructor(readonly ms: number) {}
        toDate() { return new Date(this.ms); }
        static fromMillis(ms: number) { return new MockTimestamp(ms); }
        static fromDate(d: Date) { return new MockTimestamp(d.getTime()); }
        static now() { return new MockTimestamp(Date.now()); }
    }
    return {
        collection: vi.fn(() => 'COL'),
        query: (...a: unknown[]) => mockQuery(...(a as [])),
        where: (...a: unknown[]) => mockWhere(...(a as [string, string, unknown])),
        orderBy: vi.fn((f: string) => ({ __orderBy: f })),
        onSnapshot: (...a: unknown[]) => mockOnSnapshot(...(a as [])),
        Timestamp: MockTimestamp,
    };
});

/** 모의 Timestamp 의 최소 형태 — 워터마크 검증에만 쓴다. */
type TimestampLike = { ms: number };

vi.mock('../../../lib/firebase', () => ({ db: {} }));

const mockLoggerError = vi.fn();
vi.mock('../../../lib/logger', () => ({
    logger: { error: (...a: unknown[]) => mockLoggerError(...a), warn: vi.fn() },
}));

const mockSyncMonthWithMeta = vi.fn();
const mockIsEnabled = vi.fn(() => true);
vi.mock('../../../lib/firestore/monthlySync', () => ({
    syncMonthWithMeta: (...a: unknown[]) => mockSyncMonthWithMeta(...a),
    isMonthDeltaSyncEnabled: () => mockIsEnabled(),
}));

import { subscribeActivityRecordsByMonth } from '../../../lib/firestore/activityRecordsSubscription';
import { localCache } from '../../../lib/localCache';

const ORG = 'org-1';
const YM = '2026-03';
const WATERMARK = Date.parse('2026-03-10T00:00:00.000Z');

function makeRecord(id: string, over: Record<string, unknown> = {}) {
    return {
        id,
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

/** 마지막으로 등록된 onSnapshot 의 (성공 콜백, 에러 콜백) */
function lastSnapshotHandlers() {
    const call = mockOnSnapshot.mock.calls.at(-1) as unknown[];
    return { onNext: call[1] as (snap: unknown) => void, onError: call[2] as (e: unknown) => void };
}

function changeSnap(changes: { type: string; id: string; data: Record<string, unknown> }[]) {
    return {
        docChanges: () => changes.map(c => ({ type: c.type, doc: { id: c.id, data: () => c.data } })),
        docs: changes.map(c => ({ id: c.id, data: () => c.data })),
    };
}

/** 초기 동기화 Promise 가 풀릴 때까지 마이크로태스크를 흘려보낸다. */
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

let unsubSpies: ReturnType<typeof vi.fn>[] = [];
let liveSubscriptions: (() => void)[] = [];

/**
 * 테스트가 만든 구독을 추적해 뒤에서 반드시 정리한다.
 *
 * 정리하지 않으면 앞선 테스트의 구독이 **같은 localCache 키를 계속 듣고 있어서**,
 * 뒤 테스트에서 무효화 한 번에 재동기화가 여러 번 일어난다(실제로 그랬다).
 * 이건 테스트 격리 문제이자 이 모듈이 정리를 제대로 해야 하는 이유이기도 하다.
 */
function subscribe(onUpdate: (records: unknown[]) => void = vi.fn()) {
    const unsubscribe = subscribeActivityRecordsByMonth(ORG, YM, onUpdate as never);
    liveSubscriptions.push(unsubscribe);
    return unsubscribe;
}

beforeEach(() => {
    vi.clearAllMocks();
    localCache.clear();
    unsubSpies = [];
    liveSubscriptions = [];
    mockIsEnabled.mockReturnValue(true);
    mockOnSnapshot.mockImplementation(() => {
        const spy = vi.fn();
        unsubSpies.push(spy);
        return spy;
    });
    mockSyncMonthWithMeta.mockResolvedValue({ docs: [makeRecord('r1')], watermark: WATERMARK });
});

afterEach(() => {
    liveSubscriptions.forEach(u => u());
    liveSubscriptions = [];
    vi.useRealTimers();
});

describe('킬 스위치', () => {
    it('델타 동기화가 꺼져 있으면 월 전체 리스너를 쓴다', () => {
        mockIsEnabled.mockReturnValue(false);
        const onUpdate = vi.fn();
        subscribe(onUpdate);

        expect(mockSyncMonthWithMeta).not.toHaveBeenCalled();
        expect(mockOnSnapshot).toHaveBeenCalledTimes(1);
        // 풀 리스너는 월 전체를 date 범위로 구독한다 (updatedAt 워터마크 없음).
        const fields = mockWhere.mock.calls.map(c => c[0]);
        expect(fields).toContain('orgId');
        expect(fields).not.toContain('updatedAt');
    });
});

describe('하이브리드 초기화', () => {
    it('델타 동기화로 먼저 그리고, 워터마크 이후만 구독한다', async () => {
        const onUpdate = vi.fn();
        subscribe(onUpdate);
        await flush();

        expect(onUpdate).toHaveBeenCalledWith([expect.objectContaining({ id: 'r1' })]);

        const updatedAtWhere = mockWhere.mock.calls.find(c => c[0] === 'updatedAt');
        expect(updatedAtWhere?.[1]).toBe('>');
        // 시계 오차 흡수용 5분 중첩 — 이게 사라지면 기기 간 시계 차이만큼의 변경을 놓친다.
        expect((updatedAtWhere?.[2] as TimestampLike).ms).toBe(WATERMARK - 5 * 60 * 1000);
        expect(mockWhere.mock.calls.map(c => c[0])).toContain('orgId');
    });

    it('구독은 orgId 로 좁힌다', async () => {
        subscribe();
        await flush();
        expect(mockWhere.mock.calls).toContainEqual(['orgId', '==', ORG]);
    });
});

describe('좁은 리스너가 실시간 변경을 반영한다', () => {
    it('추가·수정은 즉시 반영된다', async () => {
        const onUpdate = vi.fn();
        subscribe(onUpdate);
        await flush();
        onUpdate.mockClear();

        lastSnapshotHandlers().onNext(changeSnap([
            { type: 'added', id: 'r2', data: makeRecord('r2', { beneficiaryName: '가나다' }) },
        ]));

        const emitted = onUpdate.mock.calls.at(-1)?.[0] as { id: string }[];
        expect(emitted.map(r => r.id).sort()).toEqual(['r1', 'r2']);
    });

    it('좁은 집합 안의 삭제는 목록에서 빠진다', async () => {
        const onUpdate = vi.fn();
        subscribe(onUpdate);
        await flush();
        onUpdate.mockClear();

        lastSnapshotHandlers().onNext(changeSnap([
            { type: 'removed', id: 'r1', data: makeRecord('r1') },
        ]));
        expect(onUpdate.mock.calls.at(-1)?.[0]).toEqual([]);
    });

    // 바뀐 게 없는 스냅샷까지 emit 하면 상위 훅의 리렌더가 헛돈다.
    it('변경이 없으면 알리지 않는다', async () => {
        const onUpdate = vi.fn();
        subscribe(onUpdate);
        await flush();
        onUpdate.mockClear();

        lastSnapshotHandlers().onNext(changeSnap([]));
        expect(onUpdate).not.toHaveBeenCalled();
    });
});

describe('폴백 — 실패해도 화면이 멈추지 않는다', () => {
    it('초기 동기화가 실패하면 월 전체 리스너로 되돌아간다', async () => {
        mockSyncMonthWithMeta.mockRejectedValue(new Error('index missing'));
        subscribe();
        await flush();

        expect(mockLoggerError).toHaveBeenCalled();
        // 좁은 리스너는 붙지 못했고, 폴백 리스너 하나가 붙었다.
        expect(mockOnSnapshot).toHaveBeenCalledTimes(1);
        expect(mockWhere.mock.calls.map(c => c[0])).not.toContain('updatedAt');
    });

    it('좁은 리스너 오류도 월 전체 리스너로 폴백한다', async () => {
        subscribe();
        await flush();
        expect(mockOnSnapshot).toHaveBeenCalledTimes(1);

        lastSnapshotHandlers().onError(new Error('permission-denied'));
        expect(mockOnSnapshot).toHaveBeenCalledTimes(2);
        expect(unsubSpies[0]).toHaveBeenCalled();   // 좁은 리스너를 먼저 정리한다
    });
});

describe('재동기화', () => {
    it('같은 기기 mutation(localCache 무효화) 뒤 디바운스해서 한 번만 재동기화한다', async () => {
        vi.useFakeTimers();
        subscribe();
        await vi.advanceTimersByTimeAsync(0);
        expect(mockSyncMonthWithMeta).toHaveBeenCalledTimes(1);

        // 일괄 쓰기처럼 연달아 무효화되어도 재동기화는 1회로 합쳐진다.
        localCache.invalidate(`activityRecords_${ORG}_${YM}`);
        localCache.invalidate(`activityRecords_${ORG}_${YM}`);
        localCache.invalidate(`activityRecords_${ORG}_${YM}`);
        await vi.advanceTimersByTimeAsync(500);

        expect(mockSyncMonthWithMeta).toHaveBeenCalledTimes(2);
    });

    /**
     * ⚠️ 이게 이 파일에서 가장 중요한 테스트다. 오프라인 중에 재동기화가 돌면 서버 기준
     * 캐시가 로컬 상태를 덮어, 사용자가 방금 입력하고 큐에 들어간 변경이 **화면에서
     * 사라진 것처럼 보인다.** 재접속 뒤 주기/탭복귀 재동기화가 정합성을 회복한다.
     */
    it('오프라인이면 재동기화하지 않는다', async () => {
        vi.useFakeTimers();
        subscribe();
        await vi.advanceTimersByTimeAsync(0);
        expect(mockSyncMonthWithMeta).toHaveBeenCalledTimes(1);

        const spy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        localCache.invalidate(`activityRecords_${ORG}_${YM}`);
        await vi.advanceTimersByTimeAsync(500);
        expect(mockSyncMonthWithMeta).toHaveBeenCalledTimes(1);

        spy.mockReturnValue(true);
        localCache.invalidate(`activityRecords_${ORG}_${YM}`);
        await vi.advanceTimersByTimeAsync(500);
        expect(mockSyncMonthWithMeta).toHaveBeenCalledTimes(2);
        spy.mockRestore();
    });

    // 타기기 삭제는 좁은 리스너로 오지 않는다 — 5분 재대조가 유일한 회수 경로다.
    it('5분마다 재대조한다', async () => {
        vi.useFakeTimers();
        subscribe();
        await vi.advanceTimersByTimeAsync(0);

        await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
        expect(mockSyncMonthWithMeta).toHaveBeenCalledTimes(2);
    });

    it('동기화가 늦게 도착해도 그 사이 도착한 새 문서를 지우지 않는다', async () => {
        const onUpdate = vi.fn();
        subscribe(onUpdate);
        await flush();

        // 워터마크보다 새로운 문서가 좁은 리스너로 먼저 도착
        const fresh = makeRecord('r-new', { updatedAt: new Date(WATERMARK + 60_000).toISOString() });
        lastSnapshotHandlers().onNext(changeSnap([{ type: 'added', id: 'r-new', data: fresh }]));

        // 그 문서를 아직 모르는 동기화 결과가 뒤늦게 도착
        mockSyncMonthWithMeta.mockResolvedValue({ docs: [makeRecord('r1')], watermark: WATERMARK });
        localCache.invalidate(`activityRecords_${ORG}_${YM}`);
        await new Promise<void>(r => setTimeout(r, 600));

        const emitted = onUpdate.mock.calls.at(-1)?.[0] as { id: string }[];
        expect(emitted.map(r => r.id).sort()).toEqual(['r-new', 'r1']);
    });
});

describe('정리(unsubscribe)', () => {
    /**
     * 월을 넘길 때마다 리스너·인터벌이 남으면 읽기 비용이 되레 는다 — 비용을 줄이려던
     * 변경이 반대로 작동한다. 눈에 보이는 증상이 없어 더 위험하다.
     */
    it('구독 해제가 리스너·인터벌·이벤트 핸들러를 모두 걷는다', async () => {
        vi.useFakeTimers();
        const removeSpy = vi.spyOn(document, 'removeEventListener');
        const unsubscribe = subscribe();
        await vi.advanceTimersByTimeAsync(0);

        unsubscribe();

        expect(unsubSpies[0]).toHaveBeenCalled();
        expect(removeSpy).toHaveBeenCalledWith('visibilitychange', expect.any(Function));

        // 해제 뒤에는 주기 재대조도 멈춘다.
        const before = mockSyncMonthWithMeta.mock.calls.length;
        await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
        expect(mockSyncMonthWithMeta).toHaveBeenCalledTimes(before);
        removeSpy.mockRestore();
    });

    it('초기화가 끝나기 전에 해제해도 리스너를 붙이지 않는다', async () => {
        let resolveSync: (v: unknown) => void = () => {};
        mockSyncMonthWithMeta.mockReturnValue(new Promise(r => { resolveSync = r; }));

        const unsubscribe = subscribe();
        unsubscribe();
        resolveSync({ docs: [makeRecord('r1')], watermark: WATERMARK });
        await flush();

        expect(mockOnSnapshot).not.toHaveBeenCalled();
    });
});
