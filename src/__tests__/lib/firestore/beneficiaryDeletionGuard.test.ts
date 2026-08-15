/**
 * 이용자 하드 삭제 가드 단위 테스트.
 *
 * 배경: `deleteBeneficiary` 는 이용자 문서와 `hourHistories` 만 지운다. 활동기록·활동계획은
 * `beneficiaryId` 를 들고 남고 캐스케이드 트리거도 없어서, 기록이 있는 이용자를 지우면
 * 주인 없는 문서가 남는다. 실제로 이용자를 전부 지운 기관에서 대시보드 '검토 대기 기록'에
 * 삭제된 사람 이름이 계속 뜨는 일이 있었다(화면이 비정규화된 beneficiaryName 을 그린다).
 *
 * 여기서 검증하는 건 두 가지다:
 *  1. 참조가 있으면 막고, 사유 문구에 무엇이 몇 건인지와 종결 처리 대안이 들어간다.
 *  2. 확인 자체가 실패하면 **막는다**(fail-closed). terminationGuard 의 fail-open 과 반대다 —
 *     삭제는 되돌릴 수 없으므로 근거를 확인 못 한 삭제는 통과시키지 않는다.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetCountFromServer = vi.fn();

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, col: string) => ({ col })),
  query: vi.fn((base: { col: string }, ...rest: unknown[]) => ({ ...base, rest })),
  where: vi.fn((field: string, _op: string, value: unknown) => ({ field, value })),
  getCountFromServer: (...args: unknown[]) => mockGetCountFromServer(...args),
}));

vi.mock('../../../lib/firebase', () => ({ db: {} }));
vi.mock('../../../lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));

import {
  assertBeneficiaryDeletable,
  countBeneficiaryReferences,
  BeneficiaryHasReferencesError,
  BeneficiaryDeletionCheckFailedError,
} from '../../../lib/firestore/beneficiaryDeletionGuard';

/** 컬렉션 이름 → 건수 로 count 응답을 흉내낸다. */
function mockCounts(byCollection: Record<string, number>) {
  mockGetCountFromServer.mockImplementation((q: { col: string }) =>
    Promise.resolve({ data: () => ({ count: byCollection[q.col] ?? 0 }) }),
  );
}

describe('beneficiaryDeletionGuard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('참조가 하나도 없으면 삭제를 통과시킨다', async () => {
    mockCounts({});
    await expect(assertBeneficiaryDeletable('org1', 'ben1', '김상운')).resolves.toBeUndefined();
  });

  it('활동기록이 남아 있으면 삭제를 막는다', async () => {
    mockCounts({ activityRecords: 6 });
    await expect(assertBeneficiaryDeletable('org1', 'ben1', '김상운')).rejects.toBeInstanceOf(
      BeneficiaryHasReferencesError,
    );
  });

  it('막을 때 무엇이 몇 건인지와 종결 처리 대안을 문구에 담는다', async () => {
    mockCounts({ activityRecords: 6, activityPlans: 2 });
    await expect(assertBeneficiaryDeletable('org1', 'ben1', '김상운')).rejects.toThrow(
      /김상운.*활동기록 6건.*활동계획 2건.*종결 처리/s,
    );
  });

  it('건수가 0인 컬렉션은 사유에 나열하지 않는다', async () => {
    mockCounts({ activityRecords: 6 });
    const refs = await countBeneficiaryReferences('org1', 'ben1');
    expect(refs).toEqual([{ label: '활동기록', count: 6 }]);
  });

  it('반 매칭만 남아 있어도 막는다 (기관 격리 필드가 organizationId 인 컬렉션)', async () => {
    mockCounts({ classMatchings: 1 });
    await expect(assertBeneficiaryDeletable('org1', 'ben1', '김상운')).rejects.toThrow(/반 매칭 1건/);
  });

  it('컬렉션마다 올바른 기관 격리 필드로 조회한다', async () => {
    mockCounts({});
    await countBeneficiaryReferences('org1', 'ben1');

    const orgFields = mockGetCountFromServer.mock.calls.map(([q]) => ({
      col: (q as { col: string }).col,
      fields: ((q as { rest: Array<{ field: string }> }).rest).map(r => r.field),
    }));

    expect(orgFields).toEqual(
      expect.arrayContaining([
        { col: 'activityRecords', fields: ['orgId', 'beneficiaryId'] },
        { col: 'classMatchings', fields: ['organizationId', 'beneficiaryId'] },
      ]),
    );
  });

  it('확인이 실패하면 통과시키지 않고 막는다 (fail-closed)', async () => {
    mockGetCountFromServer.mockRejectedValue(new Error('permission-denied'));
    await expect(assertBeneficiaryDeletable('org1', 'ben1', '김상운')).rejects.toBeInstanceOf(
      BeneficiaryDeletionCheckFailedError,
    );
  });

  it('일부만 실패해도 "참조 없음"으로 판정하지 않는다', async () => {
    mockGetCountFromServer.mockImplementation((q: { col: string }) =>
      q.col === 'classMatchings'
        ? Promise.reject(new Error('unavailable'))
        : Promise.resolve({ data: () => ({ count: 0 }) }),
    );
    await expect(assertBeneficiaryDeletable('org1', 'ben1', '김상운')).rejects.toBeInstanceOf(
      BeneficiaryDeletionCheckFailedError,
    );
  });
});
