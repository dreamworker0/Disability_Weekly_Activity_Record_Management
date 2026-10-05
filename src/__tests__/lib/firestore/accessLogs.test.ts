import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 접속기록 월 조회 — 테마 자동 저장 기록 제외 경로.
 *
 * 법정 기록이라 **조용히 빠지는 것이 가장 나쁜 실패**다. 그래서 걸러 읽은 결과는
 * 「읽은 수 + 제외 수 == 총 건수」일 때만 쓰고, 어긋나면 전부 읽는지를 고정한다.
 */

type Where = [string, string, unknown];
const mockGetDocs = vi.fn();
const mockGetCount = vi.fn();
const mockWhere = vi.fn((f: string, op: string, v: unknown) => ({ __where: [f, op, v] as Where }));
const mockQuery = vi.fn((...args: unknown[]) => ({ __constraints: args.slice(1) as { __where: Where }[] }));

vi.mock('firebase/firestore', () => ({
    collection: vi.fn(() => 'COL'),
    addDoc: vi.fn(),
    serverTimestamp: vi.fn(),
    getDocs: (...a: unknown[]) => mockGetDocs(...a),
    getCountFromServer: (...a: unknown[]) => mockGetCount(...a),
    query: (...a: unknown[]) => mockQuery(...a),
    where: (...a: unknown[]) => mockWhere(...(a as [string, string, unknown])),
    Timestamp: class MockTimestamp {
        constructor(private readonly d: Date) {}
        toDate() { return this.d; }
    },
}));
vi.mock('../../../lib/firebase', () => ({ db: {} }));
vi.mock('../../../lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));

import { getAccessLogsByMonth } from '../../../lib/firestore/accessLogs';

const docsOf = (ids: string[]) => ({
    docs: ids.map(id => ({ id, data: () => ({ yearMonth: '2026-09', at: '2026-09-01T00:00:00.000Z', action: 'read' }) })),
});
const count = (n: number) => ({ data: () => ({ count: n }) });
const whereOf = (q: { __constraints: { __where: Where }[] }) => q.__constraints.map(c => c.__where);
const isThemeCount = (q: { __constraints: { __where: Where }[] }) =>
    whereOf(q).some(([f, op]) => f === 'changedFields' && op === '==');

/** total·theme 건수와, 쿼리 종류별 반환 문서를 정해 둔다 */
function setup(opts: { total: number; theme: number; notTheme: string[]; client: string[]; all: string[]; failFiltered?: boolean }) {
    mockGetCount.mockImplementation(async (q) => count(isThemeCount(q) ? opts.theme : opts.total));
    mockGetDocs.mockImplementation(async (q) => {
        const w = whereOf(q);
        if (w.some(([f, op]) => f === 'changedFields' && op === '!=')) {
            if (opts.failFiltered) throw new Error('index not ready');
            return docsOf(opts.notTheme);
        }
        if (w.some(([f]) => f === 'source')) return docsOf(opts.client);
        return docsOf(opts.all);
    });
}

describe('getAccessLogsByMonth', () => {
    beforeEach(() => { vi.clearAllMocks(); });

    it('테마 기록이 적으면 거르지 않고 전부 읽는다', async () => {
        setup({ total: 3, theme: 2, notTheme: [], client: [], all: ['a', 'b', 'c'] });
        const r = await getAccessLogsByMonth('org', '2026-09');
        expect(r.logs).toHaveLength(3);
        expect(r.excludedThemeCount).toBe(0);
    });

    it('테마 기록이 많고 건수가 맞으면 걸러 읽는다 (클라이언트 기록 포함, 중복 제거)', async () => {
        setup({ total: 1003, theme: 1000, notTheme: ['t1', 's1'], client: ['c1', 's1'], all: [] });
        const r = await getAccessLogsByMonth('org', '2026-09');
        expect(r.logs.map(l => l.id).sort()).toEqual(['c1', 's1', 't1']);
        expect(r.totalCount).toBe(1003);
        expect(r.excludedThemeCount).toBe(1000);
    });

    it('건수가 어긋나면 누락을 의심해 전부 읽는다', async () => {
        setup({ total: 1005, theme: 1000, notTheme: ['t1'], client: ['c1'], all: ['x1', 'x2', 'x3'] });
        const r = await getAccessLogsByMonth('org', '2026-09');
        expect(r.excludedThemeCount).toBe(0);
        expect(r.logs).toHaveLength(3);
    });

    /**
     * 2026-10-05 Sentry 13(`1543+11703≠13243`): 진행 중인 달은 건수를 센 뒤 읽기 전에 새 기록이
     * 들어와 읽은 쪽이 많아진다. 다시 세면 정확히 맞았다 — 누락이 아니므로 전부 다시 읽지 않는다.
     */
    it('읽은 쪽이 조금 많은 것은 집계 뒤 새로 쓰인 기록이다 — 걸러 읽은 결과를 쓰고 숫자를 맞춘다', async () => {
        setup({ total: 1002, theme: 1000, notTheme: ['t1', 'new1'], client: ['c1', 'new2'], all: ['x1'] });
        const r = await getAccessLogsByMonth('org', '2026-10');
        expect(r.excludedThemeCount).toBe(1000);
        expect(r.logs.map(l => l.id).sort()).toEqual(['c1', 'new1', 'new2', 't1']);
        expect(r.totalCount).toBe(1004);
        expect(mockGetDocs).toHaveBeenCalledTimes(2);   // 전체 읽기로 떨어지지 않았다
    });

    it('읽은 쪽이 여유보다 훨씬 많으면 동시 쓰기로 설명되지 않는다 — 전부 읽는다', async () => {
        const many = Array.from({ length: 150 }, (_, i) => `n${i}`);
        setup({ total: 1002, theme: 1000, notTheme: many, client: [], all: ['x1', 'x2'] });
        const r = await getAccessLogsByMonth('org', '2026-10');
        expect(r.excludedThemeCount).toBe(0);
        expect(r.logs.map(l => l.id)).toEqual(['x1', 'x2']);
    });

    it('걸러 읽기 쿼리가 실패하면(색인 생성 전 등) 전부 읽는다', async () => {
        setup({ total: 1002, theme: 1000, notTheme: [], client: [], all: ['x1'], failFiltered: true });
        const r = await getAccessLogsByMonth('org', '2026-09');
        expect(r.excludedThemeCount).toBe(0);
        expect(r.logs.map(l => l.id)).toEqual(['x1']);
    });
});
