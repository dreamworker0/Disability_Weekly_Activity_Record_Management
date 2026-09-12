/**
 * 연속 결석 일괄 등록·되돌리기.
 *
 * ## 되돌리기가 고친 것 (회귀 방지 대상)
 *
 * 예전 `bulkDeleteAbsenceRecords` 는 쿼리 → 메모리에서 `hidden|absent` 필터 → **id 만으로**
 * `writeBatch.delete` 였다. 조회와 삭제 사이에 다른 사용자가 그 슬롯에 실제 활동을 입력해
 * `completed` 로 바꿔도, 클라이언트 `writeBatch` 에는 precondition 이 없으므로 **그 기록까지
 * 지웠다.** 반환값도 조회 시점 건수라 화면은 "N건 되돌려졌습니다"라고 말했다.
 *
 * ## 등록이 고친 것
 *
 * 450 청크가 하루치(슬롯 수 + '기타' 1건)를 가를 수 있어, 중간 실패 시 "슬롯은 숨겨졌는데
 * 결석 표시는 없는" 날이 남았다. 그리고 "존재 확인 → 쓰기" 레이스로 같은 날이 두 번
 * 만들어졌다.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  bulkCreateAbsenceRecords,
  bulkDeleteAbsenceRecords,
  BulkAbsenceOfflineError,
  absenceRecordId,
} from '../../../lib/firestore/bulkAbsence';
import { getDocs } from 'firebase/firestore';

// --- Mock Firestore Functions ---
const mockCommit = vi.fn().mockResolvedValue(undefined);
const mockSet = vi.fn();
const mockTxDelete = vi.fn();
/** ref.id → 트랜잭션 재읽기가 돌려줄 문서 (없으면 존재하지 않음) */
let serverDocs: Record<string, Record<string, unknown> | undefined> = {};

/** 커밋마다 담긴 set 대상 id 목록 */
let committedBatches: string[][] = [];
let pendingBatch: string[] = [];

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => 'mock-collection-ref'),
  doc: vi.fn((_db, _col, id) => ({ id: id || 'mock-doc-id' })),
  getDocs: vi.fn(),
  writeBatch: vi.fn(() => {
    const ops: string[] = [];
    return {
      set: (ref: { id: string }, data: unknown) => { ops.push(ref.id); mockSet(ref, data); },
      delete: vi.fn(),
      commit: async () => {
        await mockCommit();
        committedBatches.push([...ops]);
        pendingBatch = ops;
      },
    };
  }),
  runTransaction: vi.fn(async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => fn({
    get: async (ref: { id: string }) => {
      const data = serverDocs[ref.id];
      return { exists: () => data !== undefined, data: () => data };
    },
    delete: (ref: { id: string }) => mockTxDelete(ref),
  })),
  query: vi.fn(() => 'mock-query-ref'),
  where: vi.fn((field, op, val) => ({ field, op, val })),
  orderBy: vi.fn((field, dir) => ({ field, dir })),
  serverTimestamp: vi.fn(() => 'mock-timestamp'),
}));

// --- Mock Firebase DB ---
vi.mock('../../../lib/firebase', () => ({ db: {} }));
vi.mock('../../../lib/monthCache', () => ({ removeIds: vi.fn(async () => undefined) }));

/** 조회 결과 한 건 */
const found = (id: string, data: Record<string, unknown>) => ({
  id, ref: { id }, data: () => data,
});

describe('bulkAbsence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    serverDocs = {};
    committedBatches = [];
    pendingBatch = [];
  });

  describe('bulkCreateAbsenceRecords', () => {
    it('기간 내 평일에 결석 레코드를 일괄 생성한다 (주말, 공휴일 제외)', async () => {
      // getDocs mock: 기존 레코드 없음
      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({ docs: [] });

      const params = {
        beneficiaryId: 'user-1',
        beneficiaryName: '테스트 유저',
        startDate: '2024-01-01', // 월요일
        endDate: '2024-01-07',   // 일요일
        reason: '개인사정',
        templateSlots: ['1교시', '2교시'],
        holidays: { '2024-01-01': '신정' }, // 월요일은 공휴일
      };

      const result = await bulkCreateAbsenceRecords('org-1', 'admin-1', params);

      // 대상일 산출 로직 검증:
      // 01(월-공휴일), 02(화), 03(수), 04(목), 05(금), 06(토-주말), 07(일-주말)
      // 따라서 생성 대상은 02, 03, 04, 05 총 4일
      expect(result.createdDates).toEqual(['2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05']);
      expect(result.skippedDates).toEqual([]);

      // 각 날짜당 templateSlots (2개) + '기타' 슬롯 (1개) = 3개 레코드 생성
      // 4일 * 3 = 12개의 set 호출이 일어나야 함
      expect(mockSet).toHaveBeenCalledTimes(12);

      // writeBatch commit 호출 확인
      expect(mockCommit).toHaveBeenCalledTimes(1);
    });

    it('이미 레코드(completed, pending_review, absent)가 있는 날은 건너뛴다', async () => {
      // 01-03(수)에 기존 레코드가 있다고 가정
      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({
        docs: [{ data: () => ({ date: '2024-01-03', status: 'completed' }) }],
      });

      const params = {
        beneficiaryId: 'user-1',
        beneficiaryName: '테스트 유저',
        startDate: '2024-01-01',
        endDate: '2024-01-05',
        reason: '입원',
        templateSlots: ['오전'],
        holidays: {},
      };

      const result = await bulkCreateAbsenceRecords('org-1', 'admin-1', params);

      // 01, 02, 04, 05는 생성, 03은 스킵
      expect(result.createdDates).toEqual(['2024-01-01', '2024-01-02', '2024-01-04', '2024-01-05']);
      expect(result.skippedDates).toEqual(['2024-01-03']);

      // 4일 * (templateSlots 1개 + 기타 1개) = 8개
      expect(mockSet).toHaveBeenCalledTimes(8);
      expect(mockCommit).toHaveBeenCalledTimes(1);
    });

    /**
     * ⭐ 하루치가 커밋 경계에서 갈리면, 중간 실패 시 "슬롯은 숨겨졌는데 결석 표시는 없는"
     * 날이 남는다. 하루는 통째로 한 커밋에 들어가야 한다.
     */
    it('하루치가 커밋 중간에서 갈리지 않는다', async () => {
      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({ docs: [] });

      // 하루 151건(150 슬롯 + 기타) → 450 안에 2일(302건)까지 들어가고 3일째는 다음 커밋
      const manySlots = Array.from({ length: 150 }, (_, i) => `Slot${i}`);
      const result = await bulkCreateAbsenceRecords('org-1', 'admin-1', {
        beneficiaryId: 'user-1',
        beneficiaryName: '테스트 유저',
        startDate: '2024-01-01',
        endDate: '2024-01-05', // 평일 5일
        reason: '사유',
        templateSlots: manySlots,
        holidays: {},
      });

      expect(result.createdDates).toHaveLength(5);
      expect(mockSet).toHaveBeenCalledTimes(755);
      // 각 커밋의 작업 수는 반드시 151(=하루치)의 배수다 → 하루가 쪼개지지 않았다
      expect(committedBatches.map(b => b.length)).toEqual([302, 302, 151]);
      for (const batch of committedBatches) {
        expect(batch.length % 151).toBe(0);
      }
    });

    it('하루치가 배치 한도 자체를 넘으면 쓰기 전에 거부한다', async () => {
      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({ docs: [] });
      const tooMany = Array.from({ length: 500 }, (_, i) => `Slot${i}`);

      await expect(bulkCreateAbsenceRecords('org-1', 'admin-1', {
        beneficiaryId: 'user-1', beneficiaryName: 'u', startDate: '2024-01-01', endDate: '2024-01-01',
        reason: '사유', templateSlots: tooMany, holidays: {},
      })).rejects.toThrow(/한도\(450건\)를 넘습니다/);

      expect(mockSet).not.toHaveBeenCalled();
    });

    /**
     * ⭐ "존재 확인 → 쓰기" 사이의 레이스. 문서 id 를 (이용자, 날짜, 슬롯)에서 결정적으로
     * 만들면 두 번째 쓰기가 같은 문서를 덮어써 중복이 생기지 않는다.
     */
    it('동시 두 호출이 같은 날을 만들어도 문서 id 가 같아 중복되지 않는다', async () => {
      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({ docs: [] });
      const params = {
        beneficiaryId: 'user-1', beneficiaryName: 'u', startDate: '2024-01-02', endDate: '2024-01-02',
        reason: '사유', templateSlots: ['오전'], holidays: {},
      };

      // 두 호출이 서로의 쓰기를 못 본 채 동시에 진행된다(둘 다 기존 기록 없음으로 판정)
      await Promise.all([
        bulkCreateAbsenceRecords('org-1', 'admin-1', params),
        bulkCreateAbsenceRecords('org-1', 'admin-2', params),
      ]);

      const ids = mockSet.mock.calls.map(c => (c[0] as { id: string }).id);
      expect(ids).toHaveLength(4);              // 두 호출 × (슬롯 1 + 기타 1)
      expect(new Set(ids).size).toBe(2);        // ← 서로 같은 문서를 가리킨다 (중복 없음)
    });

    it('슬롯 이름이 중복되면 한 번만 만든다 (같은 배치에 같은 문서를 두 번 쓰지 않는다)', async () => {
      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({ docs: [] });

      await bulkCreateAbsenceRecords('org-1', 'admin-1', {
        beneficiaryId: 'user-1', beneficiaryName: 'u', startDate: '2024-01-02', endDate: '2024-01-02',
        reason: '사유', templateSlots: ['오전', '오전'], holidays: {},
      });

      const ids = pendingBatch;
      expect(new Set(ids).size).toBe(ids.length);
    });

    it("'기타' 라는 이름의 슬롯이 있어도 결석 레코드와 id 가 겹치지 않는다", () => {
      expect(absenceRecordId('b', 'd', '기타')).not.toBe(absenceRecordId('b', 'd', null));
      expect(absenceRecordId('b', 'd', 'absent')).not.toBe(absenceRecordId('b', 'd', null));
    });

    it('슬래시가 든 슬롯 이름도 유효한 문서 ID 를 만든다', () => {
      expect(absenceRecordId('b', '2024-01-02', '오전/오후')).not.toContain('/');
    });

    it('Firestore 오류 발생 시 예외를 던진다', async () => {
      // getDocs에서 강제 에러 발생 (트랜잭션/네트워크 에러 모의)
      (getDocs as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('Firebase Error'));

      const params = {
        beneficiaryId: 'u1',
        beneficiaryName: 'u1',
        startDate: '2024-01-01',
        endDate: '2024-01-02',
        reason: '에러테스트',
        templateSlots: ['1'],
        holidays: {},
      };

      await expect(bulkCreateAbsenceRecords('org-1', 'u1', params)).rejects.toThrow('Firebase Error');
      expect(mockSet).not.toHaveBeenCalled();
    });
  });

  describe('bulkDeleteAbsenceRecords', () => {
    it('hidden 및 absent 상태의 레코드만 삭제한다', async () => {
      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({
        docs: [
          found('doc1', { status: 'hidden', date: '2024-01-01' }),
          found('doc2', { status: 'completed', date: '2024-01-01' }), // 삭제 대상 아님
          found('doc3', { status: 'absent', date: '2024-01-01' }),
        ],
      });
      serverDocs = {
        doc1: { status: 'hidden', date: '2024-01-01' },
        doc3: { status: 'absent', date: '2024-01-01' },
      };

      const result = await bulkDeleteAbsenceRecords('org-1', 'user-1', ['2024-01-01']);

      expect(result.deletedIds).toEqual(['doc1', 'doc3']);
      expect(result.conflicts).toEqual([]);
      expect(mockTxDelete).toHaveBeenCalledTimes(2);
    });

    /**
     * ⭐ 이번 수정의 본체. 조회 직후 다른 사용자가 그 슬롯에 실제 활동을 입력했다.
     */
    it('조회 직후 다른 사용자가 completed 로 바꾼 문서는 보존하고 충돌로 알린다', async () => {
      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({
        docs: [
          found('doc1', { status: 'hidden', date: '2024-01-01' }),
          found('doc2', { status: 'hidden', date: '2024-01-02' }),
        ],
      });
      // 삭제 직전 서버 상태: doc2 가 completed 로 바뀌었다
      serverDocs = {
        doc1: { status: 'hidden', date: '2024-01-01' },
        doc2: { status: 'completed', date: '2024-01-02' },
      };

      const result = await bulkDeleteAbsenceRecords('org-1', 'user-1', ['2024-01-01', '2024-01-02']);

      expect(result.deletedIds).toEqual(['doc1']);
      expect(result.conflicts).toEqual([
        { id: 'doc2', date: '2024-01-02', reason: 'changed', status: 'completed' },
      ]);
      expect(mockTxDelete).toHaveBeenCalledTimes(1);
      expect(mockTxDelete.mock.calls[0][0].id).toBe('doc1');
    });

    it('상태는 그대로여도 updatedAt 이 바뀌었으면 보존한다', async () => {
      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({
        docs: [found('doc1', { status: 'hidden', date: '2024-01-01', updatedAt: '2024-01-01T00:00:00.000Z' })],
      });
      serverDocs = { doc1: { status: 'hidden', date: '2024-01-01', updatedAt: '2024-01-09T00:00:00.000Z' } };

      const result = await bulkDeleteAbsenceRecords('org-1', 'user-1', ['2024-01-01']);

      expect(result.deletedIds).toEqual([]);
      expect(result.conflicts[0]).toMatchObject({ id: 'doc1', reason: 'changed' });
      expect(mockTxDelete).not.toHaveBeenCalled();
    });

    it('그사이 이미 삭제된 문서는 missing 으로 알린다 (삭제 시도하지 않는다)', async () => {
      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({
        docs: [found('doc1', { status: 'hidden', date: '2024-01-01' })],
      });
      serverDocs = {};   // 서버에 없다

      const result = await bulkDeleteAbsenceRecords('org-1', 'user-1', ['2024-01-01']);

      expect(result.deletedIds).toEqual([]);
      expect(result.conflicts).toEqual([{ id: 'doc1', date: '2024-01-01', reason: 'missing' }]);
    });

    it('반환 건수는 조회 건수가 아니라 실제 삭제 건수다', async () => {
      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({
        docs: [
          found('a', { status: 'hidden', date: '2024-01-01' }),
          found('b', { status: 'hidden', date: '2024-01-01' }),
          found('c', { status: 'hidden', date: '2024-01-01' }),
        ],
      });
      serverDocs = {
        a: { status: 'hidden', date: '2024-01-01' },
        b: { status: 'completed', date: '2024-01-01' },
        c: { status: 'absent', date: '2024-01-01' },
      };

      const result = await bulkDeleteAbsenceRecords('org-1', 'user-1', ['2024-01-01']);

      expect(result.deletedIds).toHaveLength(2);
      expect(result.deletedIds.length).toBe(mockTxDelete.mock.calls.length);
    });

    it('삭제 대상이 없으면 빈 결과를 반환하고 트랜잭션을 열지 않는다', async () => {
      let result = await bulkDeleteAbsenceRecords('org-1', 'user-1', []);
      expect(result).toEqual({ deletedIds: [], conflicts: [] });
      expect(mockTxDelete).not.toHaveBeenCalled();

      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({
        docs: [found('doc1', { status: 'completed', date: '2024-01-01' })],
      });

      result = await bulkDeleteAbsenceRecords('org-1', 'user-1', ['2024-01-01']);
      expect(result).toEqual({ deletedIds: [], conflicts: [] });
      expect(mockTxDelete).not.toHaveBeenCalled();
    });

    it('삭제 건수가 트랜잭션 한도를 넘으면 나눠 처리한다', async () => {
      const docs = Array.from({ length: 250 }, (_, i) => found(`doc_${i}`, { status: 'hidden', date: '2024-01-01' }));
      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({ docs });
      serverDocs = Object.fromEntries(docs.map(d => [d.id, { status: 'hidden', date: '2024-01-01' }]));

      const result = await bulkDeleteAbsenceRecords('org-1', 'user-1', ['2024-01-01']);

      expect(result.deletedIds).toHaveLength(250);
      expect(mockTxDelete).toHaveBeenCalledTimes(250);
    });

    /** 오프라인에서 트랜잭션은 동작하지 않는다. 성공처럼 보이게 두지 않는다. */
    it('오프라인이면 시작하지 않고 재시도를 안내한다', async () => {
      Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
      try {
        await expect(bulkDeleteAbsenceRecords('org-1', 'user-1', ['2024-01-01']))
          .rejects.toBeInstanceOf(BulkAbsenceOfflineError);
        await expect(bulkDeleteAbsenceRecords('org-1', 'user-1', ['2024-01-01']))
          .rejects.toThrow(/네트워크 연결 후 다시 시도/);
        expect(getDocs).not.toHaveBeenCalled();
      } finally {
        delete (navigator as unknown as { onLine?: boolean }).onLine;
      }
    });

    it('Firestore 조회 에러 시 예외를 던진다', async () => {
      (getDocs as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('Network Error'));

      await expect(bulkDeleteAbsenceRecords('org-1', 'u1', ['2024-01-01']))
        .rejects.toThrow('Network Error');
    });
  });
});
