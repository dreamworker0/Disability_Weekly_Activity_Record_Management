import { describe, it, expect, vi, beforeEach } from 'vitest';

// saveVoucherRows 가 기존 모달 저장 동작(필드 형상·행별 yearMonth·청크 배치)을 보존하는지 검증.
const mockSet = vi.fn();
const mockCommit = vi.fn().mockResolvedValue(undefined);
// 중복 확인용 기존 문서 조회 — 기본은 빈 달
const mockGetDocs = vi.fn();

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => 'col-ref'),
  doc: vi.fn(() => ({ id: 'doc-id' })),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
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

import { countVoucherRowDuplicates, saveVoucherRows } from '../../../lib/firestore/voucherPayments';

describe('saveVoucherRows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetDocs.mockResolvedValue({ docs: [] });
  });

  it('각 행을 orgId·yearMonth·uploadedBy·createdAt·totalMinutes 형상으로 저장한다', async () => {
    const rows = [{ recipientName: '홍길동', usedHours: 10 } as never];
    const { saved, skipped } = await saveVoucherRows('org-1', rows, { uploadedBy: '김관리', fallbackYearMonth: '2026-06' });

    expect(saved).toBe(1);
    expect(skipped).toBe(0);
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
    const { saved } = await saveVoucherRows('org-1', rows, { uploadedBy: 'x', fallbackYearMonth: '2026-06' });

    expect(saved).toBe(300);
    expect(mockSet).toHaveBeenCalledTimes(300);
    // 250 + 50 → 2회 커밋
    expect(mockCommit).toHaveBeenCalledTimes(2);
  });

  it('빈 배열이면 아무것도 커밋하지 않는다', async () => {
    const { saved } = await saveVoucherRows('org-1', [], { uploadedBy: 'x', fallbackYearMonth: '2026-06' });
    expect(saved).toBe(0);
    expect(mockCommit).not.toHaveBeenCalled();
  });

  it('행에 orgId 가 주입돼도 서버 orgId 로 덮어써 교차 조직 오염을 막는다', async () => {
    const rows = [{ beneficiaryName: '홍길동', orgId: 'evil-org' } as never];
    await saveVoucherRows('org-1', rows, { uploadedBy: 'x', fallbackYearMonth: '2026-06' });
    const saved = mockSet.mock.calls[0][1];
    expect(saved.orgId).toBe('org-1');
  });

  describe('이미 저장된 같은 결제는 건너뛴다 (중복 업로드 방지)', () => {
    const row = (over: Record<string, unknown> = {}) => ({
      seq: 3, approvedAt: '2026-06-02 16:14:25', paymentType: '정상결제', businessType: '주간활동',
      serviceType: '주간활동서비스', beneficiaryName: '홍길동', headcount: '1인', staffName: '김지원',
      amount: 89_830, usedHours: 6.5, startTime: '06-02 09:54', endTime: '06-02 16:13',
      paymentMethod: '전용단말기', ...over,
    }) as never;
    /** 저장돼 있는 문서 형상 — 정본 이름(2026-10 이후 업로드) */
    const stored = (over: Record<string, unknown> = {}) => ({
      ...(row() as object), totalMinutes: 390, orgId: 'org-1', yearMonth: '2026-06',
      uploadedBy: '이전 업로더', createdAt: '2026-07-02T09:05:00.000Z', ...over,
    });
    const existing = (...docs: Record<string, unknown>[]) =>
      mockGetDocs.mockResolvedValue({ docs: docs.map((d, i) => ({ id: `old-${i}`, data: () => d })) });

    it('같은 행을 다시 올리면 저장하지 않는다', async () => {
      existing(stored());
      const result = await saveVoucherRows('org-1', [row()], { uploadedBy: 'x', fallbackYearMonth: '2026-06' });
      expect(result).toEqual({ saved: 0, skipped: 1 });
      expect(mockSet).not.toHaveBeenCalled();
      expect(mockCommit).not.toHaveBeenCalled();
    });

    it('레거시 이름으로 저장된 문서(providerName·usedHours)와도 같은 결제로 판정한다', async () => {
      const { staffName: _s, headcount: _h, ...rest } = stored() as Record<string, unknown>;
      existing({ ...rest, totalMinutes: undefined, providerName: '김지원', targetPersonnel: '1인' });
      const result = await saveVoucherRows('org-1', [row()], { uploadedBy: 'x', fallbackYearMonth: '2026-06' });
      expect(result).toEqual({ saved: 0, skipped: 1 });
    });

    it('내용이 하나라도 다르면 새 결제로 저장한다 (순번·금액)', async () => {
      existing(stored());
      const result = await saveVoucherRows('org-1', [row({ seq: 4 }), row({ amount: 6_910 })], { uploadedBy: 'x', fallbackYearMonth: '2026-06' });
      expect(result).toEqual({ saved: 2, skipped: 0 });
    });

    it('개수 기준 — 파일에 같은 행이 둘이고 저장된 게 하나면 하나만 더 저장한다', async () => {
      existing(stored());
      const result = await saveVoucherRows('org-1', [row(), row()], { uploadedBy: 'x', fallbackYearMonth: '2026-06' });
      expect(result).toEqual({ saved: 1, skipped: 1 });
    });

    it('감사 배치 마커의 건수는 실제로 저장한 건수다', async () => {
      existing(stored());
      await saveVoucherRows('org-1', [row(), row({ seq: 4 })], { uploadedBy: 'x', fallbackYearMonth: '2026-06' });
      expect(mockSet).toHaveBeenCalledTimes(1);
      expect(mockSet.mock.calls[0][1]._auditBulk.n).toBe(1);
    });

    it('countVoucherRowDuplicates 는 저장과 같은 기준으로 건수만 세고 쓰지 않는다', async () => {
      existing(stored());
      const result = await countVoucherRowDuplicates('org-1', [row(), row(), row({ seq: 4 })], { uploadedBy: 'x', fallbackYearMonth: '2026-06' });
      expect(result).toEqual({ newCount: 2, duplicateCount: 1 });
      expect(mockSet).not.toHaveBeenCalled();
      expect(mockCommit).not.toHaveBeenCalled();
    });

    it('기존 문서를 못 읽으면 저장하지 않고 실패한다', async () => {
      mockGetDocs.mockRejectedValue(new Error('unavailable'));
      await expect(saveVoucherRows('org-1', [row()], { uploadedBy: 'x', fallbackYearMonth: '2026-06' })).rejects.toThrow('unavailable');
      expect(mockCommit).not.toHaveBeenCalled();
    });
  });
});
