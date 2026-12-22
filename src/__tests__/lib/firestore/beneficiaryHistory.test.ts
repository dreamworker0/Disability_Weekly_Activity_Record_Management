/**
 * 당사자 변경 이력(history) 저장·삭제 단위 테스트.
 *
 * 배경 두 가지:
 *  1. 문서 `history` 필드는 예전에 **최신 5건만** 캐싱하고 전체는 서브컬렉션 `hourHistories`
 *     에만 두었다. 그런데 그 서브컬렉션을 읽는 코드가 없어서, 6건을 넘기면 가장 오래된 달이
 *     문서에서 밀려나고 `getBeneficiaryHoursForMonth` 가 그 달을 "이력 없음"으로 취급해
 *     **문서의 현재 값으로 과거 달을 계산**했다. 그래서 상한을 없앴다.
 *  2. 잘못된 적용 연월로 저장된 이력을 지울 방법이 없었다. 배열에서만 빼면 서브컬렉션에
 *     원본이 남으므로, 두 곳을 같은 배치로 함께 지운다. 마지막 1건은 남긴다.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetDoc = vi.fn();
const mockUpdateDoc = vi.fn();
const mockWriteBatch = vi.fn();
const mockDoc = vi.fn((...args: unknown[]) => ({ path: args.slice(1).join('/') }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  doc: (...args: unknown[]) => mockDoc(...args),
  getDocs: vi.fn(),
  getDoc: (...args: unknown[]) => mockGetDoc(...args),
  addDoc: vi.fn(),
  updateDoc: (...args: unknown[]) => mockUpdateDoc(...args),
  query: vi.fn(),
  where: vi.fn(),
  orderBy: vi.fn(),
  serverTimestamp: () => 'mocked-server-timestamp',
  deleteField: () => 'mocked-delete-field',
  writeBatch: (...args: unknown[]) => mockWriteBatch(...args),
  // schemas/common.ts 가 z.instanceof(Timestamp) 로 참조하므로 클래스 형태가 필요하다
  Timestamp: class {
    static now() { return { toDate: () => new Date() }; }
    static fromDate(d: Date) { return { toDate: () => d }; }
    toDate() { return new Date(); }
  },
}));

vi.mock('../../../lib/firebase', () => ({ db: {} }));
vi.mock('../../../lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));

import { updateBeneficiary, deleteBeneficiaryHistoryEntry } from '../../../lib/firestore/beneficiaries';

interface HistoryItem {
  appliedYearMonth: string;
  allottedHours: number;
  cityHours: number | null;
  cityGroupType?: string | null;
  isActive: boolean;
  updatedAt: string;
  reason: string;
}

function h(appliedYearMonth: string, extra: Partial<HistoryItem> = {}): HistoryItem {
  return {
    appliedYearMonth,
    allottedHours: 132,
    cityHours: null,
    isActive: true,
    updatedAt: `${appliedYearMonth}-01T00:00:00.000Z`,
    reason: '변경',
    ...extra,
  };
}

function batchSpy() {
  const batch = { set: vi.fn(), update: vi.fn(), delete: vi.fn(), commit: vi.fn().mockResolvedValue(undefined) };
  mockWriteBatch.mockReturnValue(batch);
  return batch;
}

function beneficiaryDoc(history: HistoryItem[]) {
  return {
    exists: () => true,
    id: 'ben1',
    data: () => ({
      orgId: 'org1',
      name: '김보기',
      birthDate: '2002-08-28',
      gender: '남',
      allottedHours: 176,
      cityHours: 44,
      disabilityType: '지적',
      isActive: true,
      history,
      createdAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z',
    }),
  };
}

describe('updateBeneficiary — 이력 저장', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('이력이 5건을 넘어도 자르지 않고 전부 문서에 저장한다', async () => {
    batchSpy();
    mockGetDoc.mockResolvedValue(beneficiaryDoc([]));
    const history = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07'].map(ym => h(ym));

    await updateBeneficiary('ben1', { history });

    const saved = mockUpdateDoc.mock.calls[0][1].history as HistoryItem[];
    expect(saved).toHaveLength(7);
    // 적용 연월 내림차순 정렬
    expect(saved.map(x => x.appliedYearMonth)).toEqual([
      '2026-07', '2026-06', '2026-05', '2026-04', '2026-03', '2026-02', '2026-01',
    ]);
  });

  it('전체 이력을 hourHistories 서브컬렉션에도 동기화한다', async () => {
    const batch = batchSpy();
    mockGetDoc.mockResolvedValue(beneficiaryDoc([]));

    await updateBeneficiary('ben1', { history: [h('2026-06'), h('2026-07')] });

    expect(batch.set).toHaveBeenCalledTimes(2);
    expect(batch.commit).toHaveBeenCalledTimes(1);
  });
});

describe('deleteBeneficiaryHistoryEntry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('문서 배열에서 제거하고 같은 배치로 서브컬렉션 문서까지 지운다', async () => {
    const batch = batchSpy();
    mockGetDoc.mockResolvedValue(beneficiaryDoc([h('2026-06'), h('2026-08')]));

    await deleteBeneficiaryHistoryEntry('ben1', '2026-08');

    const updated = batch.update.mock.calls[0][1].history as HistoryItem[];
    expect(updated.map(x => x.appliedYearMonth)).toEqual(['2026-06']);
    // 서브컬렉션 문서 id 는 적용 연월이다
    expect(batch.delete).toHaveBeenCalledTimes(1);
    expect(mockDoc).toHaveBeenCalledWith({}, 'beneficiaries/ben1/hourHistories', '2026-08');
    expect(batch.commit).toHaveBeenCalledTimes(1);
  });

  it('마지막 1건은 삭제하지 않는다 (이력이 비면 과거 달이 현재 값으로 계산된다)', async () => {
    const batch = batchSpy();
    mockGetDoc.mockResolvedValue(beneficiaryDoc([h('2026-06')]));

    await expect(deleteBeneficiaryHistoryEntry('ben1', '2026-06')).rejects.toThrow('최소 1건');
    expect(batch.commit).not.toHaveBeenCalled();
  });

  it('없는 적용 연월이면 아무것도 지우지 않고 실패한다', async () => {
    const batch = batchSpy();
    mockGetDoc.mockResolvedValue(beneficiaryDoc([h('2026-06'), h('2026-08')]));

    await expect(deleteBeneficiaryHistoryEntry('ben1', '2026-07')).rejects.toThrow('찾을 수 없습니다');
    expect(batch.commit).not.toHaveBeenCalled();
  });
});
