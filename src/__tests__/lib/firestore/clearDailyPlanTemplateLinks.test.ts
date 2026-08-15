/**
 * 계획틀 삭제 시 월별활동 링크 해제 단위 테스트.
 *
 * 배경: 삭제 확인 문구는 "삭제하면 해당 이용자의 연결이 해제됩니다" 라고 약속했는데
 * 실제로는 아무것도 끊지 않아서, `dailyPlanTemplateId` 가 사라진 계획틀을 계속 가리켰다.
 * 게다가 화면의 사용 현황은 **이번 달만** 세므로, 지난달에만 쓰인 계획틀은 "0명" 으로 보이고
 * 경고 없이 지워져 지난달 문서에 끊어진 참조가 남았다.
 *
 * 그래서 여기서 검증하는 건 두 가지다:
 *  1. 해제가 **월 조건 없이** (전 기간) 이뤄진다 — 쿼리에 yearMonth 가 없어야 한다.
 *  2. 문서를 지우지 않고 `dailyPlanTemplateId` 필드만 떨군다 — 월별활동에는 계획틀 외의
 *     정보도 들어 있고, rules 의 templateOnlyUpdate() 도 이 두 필드만 허용한다.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetDocs = vi.fn();
const mockBatchUpdate = vi.fn();
const mockBatchCommit = vi.fn();
const mockWhere = vi.fn((field: string, _op: string, value: unknown) => ({ field, value }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, col: string) => ({ col })),
  doc: vi.fn(),
  setDoc: vi.fn(),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  query: vi.fn((base: unknown, ...rest: unknown[]) => ({ base, rest })),
  where: (...args: [string, string, unknown]) => mockWhere(...args),
  deleteField: () => 'DELETE_FIELD',
  serverTimestamp: () => 'SERVER_TIMESTAMP',
  writeBatch: () => ({ update: mockBatchUpdate, commit: mockBatchCommit }),
  // schemas/common.ts 가 z.instanceof(Timestamp) 로 참조하므로 클래스 형태가 필요하다
  Timestamp: class {
    static now() { return { toDate: () => new Date() }; }
    static fromDate(d: Date) { return { toDate: () => d }; }
    toDate() { return new Date(); }
  },
}));

vi.mock('../../../lib/firebase', () => ({ db: {} }));
vi.mock('../../../lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));
vi.mock('../../../lib/firestore/parseDoc', () => ({ createDocParser: () => vi.fn() }));

import { clearDailyPlanTemplateLinks } from '../../../lib/firestore/beneficiaryMonthlyActivities';

const docsOf = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ ref: { id: `doc${i}` } }));

describe('clearDailyPlanTemplateLinks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBatchCommit.mockResolvedValue(undefined);
  });

  it('가리키는 문서가 없으면 아무것도 쓰지 않고 0을 돌려준다', async () => {
    mockGetDocs.mockResolvedValue({ empty: true, size: 0, docs: [] });

    await expect(clearDailyPlanTemplateLinks('org1', 'tmpl1')).resolves.toBe(0);
    expect(mockBatchUpdate).not.toHaveBeenCalled();
    expect(mockBatchCommit).not.toHaveBeenCalled();
  });

  it('문서를 지우지 않고 dailyPlanTemplateId 필드만 떨군다', async () => {
    mockGetDocs.mockResolvedValue({ empty: false, size: 2, docs: docsOf(2) });

    const cleared = await clearDailyPlanTemplateLinks('org1', 'tmpl1');

    expect(cleared).toBe(2);
    expect(mockBatchUpdate).toHaveBeenCalledTimes(2);
    // rules 의 templateOnlyUpdate() 가 이 두 키만 허용한다 — 다른 키가 섞이면 저장이 거부된다
    expect(mockBatchUpdate).toHaveBeenCalledWith(
      { id: 'doc0' },
      { dailyPlanTemplateId: 'DELETE_FIELD', updatedAt: 'SERVER_TIMESTAMP' }
    );
  });

  it('월 조건 없이 전 기간을 대상으로 한다 — 지난달 링크도 끊어야 한다', async () => {
    mockGetDocs.mockResolvedValue({ empty: false, size: 1, docs: docsOf(1) });

    await clearDailyPlanTemplateLinks('org1', 'tmpl1');

    const queriedFields = mockWhere.mock.calls.map(([field]) => field);
    expect(queriedFields).toEqual(['orgId', 'dailyPlanTemplateId']);
    expect(queriedFields).not.toContain('yearMonth');
  });

  it('배치 한도를 넘는 건수는 나눠 커밋한다', async () => {
    mockGetDocs.mockResolvedValue({ empty: false, size: 900, docs: docsOf(900) });

    const cleared = await clearDailyPlanTemplateLinks('org1', 'tmpl1');

    expect(cleared).toBe(900);
    expect(mockBatchUpdate).toHaveBeenCalledTimes(900);
    expect(mockBatchCommit).toHaveBeenCalledTimes(3); // 400 + 400 + 100
  });
});
