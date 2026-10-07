import { describe, it, expect, vi, beforeEach } from 'vitest';

// saveVoucherRows 가 기존 모달 저장 동작(필드 형상·행별 yearMonth·청크 배치)을 보존하는지 검증.
const mockSet = vi.fn();
const mockCommit = vi.fn().mockResolvedValue(undefined);

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => 'col-ref'),
  doc: vi.fn(() => ({ id: 'doc-id' })),
  getDocs: vi.fn(),
  writeBatch: vi.fn(() => ({ set: mockSet, commit: mockCommit })),
  query: vi.fn(),
  where: vi.fn(),
  serverTimestamp: vi.fn(() => 'ts'),
  // 스키마 import 체인(common.ts)이 런타임에 참조하는 심볼
  Timestamp: class {},
}));
vi.mock('../../../lib/firebase', () => ({ db: {} }));
vi.mock('../../../utils/voucherParserUtils', () => ({
  // 행별 yearMonth 계산은 여기서 담당 — 폴백을 그대로 돌려줘 호출 여부만 검증한다.
  getRowYearMonth: vi.fn((_row: unknown, fallback: string) => fallback),
}));
vi.mock('../../../lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { saveVoucherRows } from '../../../lib/firestore/voucherPayments';

describe('saveVoucherRows', () => {
  beforeEach(() => vi.clearAllMocks());

  it('각 행을 orgId·yearMonth·uploadedBy·createdAt·totalMinutes 형상으로 저장한다', async () => {
    const rows = [{ recipientName: '홍길동', usedHours: 10 } as never];
    const count = await saveVoucherRows('org-1', rows, { uploadedBy: '김관리', fallbackYearMonth: '2026-06' });

    expect(count).toBe(1);
    expect(mockSet).toHaveBeenCalledTimes(1);
    // `_auditBulk` 는 감사 요약용 배치 마커라 값(uuid)이 매번 달라진다 — 형상 대조에서는
    // objectContaining 으로 빼고, 아래 별 테스트가 마커 자체를 검증한다.
    expect(mockSet).toHaveBeenCalledWith(
      { id: 'doc-id' },
      expect.objectContaining({
        orgId: 'org-1',
        yearMonth: '2026-06',
        recipientName: '홍길동',
        usedHours: 10,
        totalMinutes: 600, // 정본 시간(분) — usedHours 는 롤백 안전용으로 병행 저장
        uploadedBy: '김관리',
        createdAt: 'ts',
      }),
    );
    // 형상에 예상 밖 필드가 새로 끼어드는 것은 계속 잡는다(마커 1개만 추가 허용).
    expect(Object.keys(mockSet.mock.calls[0][1]).sort()).toEqual([
      '_auditBulk', 'createdAt', 'orgId', 'recipientName', 'totalMinutes', 'uploadedBy', 'usedHours', 'yearMonth',
    ]);
    expect(mockCommit).toHaveBeenCalledTimes(1);
  });

  it('파서 행의 정본 필드명을 그대로 저장하고, 시간(분)은 정수로 반올림한다', async () => {
    // usedHours 는 h+m/60 이라 10분이 9.999…분이 된다 — 반올림하지 않으면 분 비교가 어긋난다.
    const rows = [{ beneficiaryName: '홍길동', staffName: '김지원', headcount: '1인', retroReason: '소급', usedHours: 10 / 60 } as never];
    await saveVoucherRows('org-1', rows, { uploadedBy: 'x', fallbackYearMonth: '2026-06' });
    expect(mockSet.mock.calls[0][1]).toEqual(expect.objectContaining({
      staffName: '김지원', headcount: '1인', retroReason: '소급', totalMinutes: 10,
    }));
  });

  // 감사 트리거(functions/src/triggers/auditDataWrite.ts)가 문서마다 깨어나 accessLogs 를
  // 폭증시키지 않게, 업로드 전체가 **하나의 배치 id** 를 공유해야 한다. 청크가 나뉘어도
  // 같은 id 여야 배치당 1건으로 요약된다.
  it('업로드 전체가 같은 감사 배치 마커를 공유한다 (청크가 나뉘어도)', async () => {
    const rows = Array.from({ length: 300 }, (_, i) => ({ recipientName: `u${i}` } as never));
    await saveVoucherRows('org-1', rows, { uploadedBy: 'x', fallbackYearMonth: '2026-06' });

    const markers = mockSet.mock.calls.map(([, data]) => data._auditBulk);
    const ids = new Set(markers.map((m: { id: string }) => m.id));
    expect(ids.size).toBe(1);
    expect(markers[0]).toEqual({ id: [...ids][0], n: 300 });
  });

  it('250건 초과 시 청크 배치로 나눠 커밋한다', async () => {
    const rows = Array.from({ length: 300 }, (_, i) => ({ recipientName: `u${i}` } as never));
    const count = await saveVoucherRows('org-1', rows, { uploadedBy: 'x', fallbackYearMonth: '2026-06' });

    expect(count).toBe(300);
    expect(mockSet).toHaveBeenCalledTimes(300);
    // 250 + 50 → 2회 커밋
    expect(mockCommit).toHaveBeenCalledTimes(2);
  });

  it('빈 배열이면 아무것도 커밋하지 않는다', async () => {
    const count = await saveVoucherRows('org-1', [], { uploadedBy: 'x', fallbackYearMonth: '2026-06' });
    expect(count).toBe(0);
    expect(mockCommit).not.toHaveBeenCalled();
  });

  it('행에 orgId 가 주입돼도 서버 orgId 로 덮어써 교차 조직 오염을 막는다', async () => {
    const rows = [{ beneficiaryName: '홍길동', orgId: 'evil-org' } as never];
    await saveVoucherRows('org-1', rows, { uploadedBy: 'x', fallbackYearMonth: '2026-06' });
    const saved = mockSet.mock.calls[0][1];
    expect(saved.orgId).toBe('org-1');
  });
});
