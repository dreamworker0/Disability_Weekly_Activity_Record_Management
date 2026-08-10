import { describe, it, expect, vi, beforeEach } from 'vitest';

// deleteVoucherPaymentsByIds — 잘못 올라간 결제 건만 골라 지우는 경로.
// 월 전체 재업로드 없이 정정할 수 있어야 하므로, 대상 id 만 정확히 삭제하는지 검증한다.
const mockDelete = vi.fn();
const mockCommit = vi.fn().mockResolvedValue(undefined);

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => 'col-ref'),
  doc: vi.fn((_db: unknown, col: string, id: string) => ({ path: `${col}/${id}` })),
  getDocs: vi.fn(),
  writeBatch: vi.fn(() => ({ delete: mockDelete, commit: mockCommit })),
  query: vi.fn(),
  where: vi.fn(),
  serverTimestamp: vi.fn(() => 'ts'),
  // 스키마 import 체인(common.ts)이 런타임에 참조하는 심볼
  Timestamp: class {},
}));
vi.mock('../../../lib/firebase', () => ({ db: {} }));
vi.mock('../../../utils/voucherParserUtils', () => ({
  getRowYearMonth: vi.fn((_row: unknown, fallback: string) => fallback),
}));
vi.mock('../../../lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { deleteVoucherPaymentsByIds } from '../../../lib/firestore/voucherPayments';

describe('deleteVoucherPaymentsByIds', () => {
  beforeEach(() => vi.clearAllMocks());

  it('지정한 id 의 문서만 삭제한다', async () => {
    const count = await deleteVoucherPaymentsByIds(['a', 'b']);

    expect(count).toBe(2);
    expect(mockDelete).toHaveBeenCalledTimes(2);
    expect(mockDelete.mock.calls.map(c => c[0].path)).toEqual([
      'voucherPayments/a',
      'voucherPayments/b',
    ]);
    expect(mockCommit).toHaveBeenCalledTimes(1);
  });

  it('빈 배열이면 커밋하지 않는다', async () => {
    const count = await deleteVoucherPaymentsByIds([]);
    expect(count).toBe(0);
    expect(mockCommit).not.toHaveBeenCalled();
  });

  it('중복 id 는 한 번만 삭제한다 — 같은 배치에 중복이 들어가면 커밋이 거부된다', async () => {
    const count = await deleteVoucherPaymentsByIds(['a', 'a', 'b']);
    expect(count).toBe(2);
    expect(mockDelete).toHaveBeenCalledTimes(2);
  });

  it('250건 초과 시 청크 배치로 나눠 커밋한다', async () => {
    const ids = Array.from({ length: 300 }, (_, i) => `id-${i}`);
    const count = await deleteVoucherPaymentsByIds(ids);

    expect(count).toBe(300);
    expect(mockDelete).toHaveBeenCalledTimes(300);
    // 250 + 50 → 2회 커밋
    expect(mockCommit).toHaveBeenCalledTimes(2);
  });
});
