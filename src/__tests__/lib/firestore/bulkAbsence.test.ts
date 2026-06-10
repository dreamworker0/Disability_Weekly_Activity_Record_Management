import { describe, it, expect, vi, beforeEach } from 'vitest';
import { bulkCreateAbsenceRecords, bulkDeleteAbsenceRecords } from '../../../lib/firestore/bulkAbsence';
import { getDocs, writeBatch } from 'firebase/firestore';

// --- Mock Firestore Functions ---
const mockCommit = vi.fn().mockResolvedValue(undefined);
const mockSet = vi.fn();
const mockDelete = vi.fn();

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => 'mock-collection-ref'),
  doc: vi.fn((_db, _col, id) => ({ id: id || 'mock-doc-id' })),
  getDocs: vi.fn(),
  writeBatch: vi.fn(() => ({
    set: mockSet,
    delete: mockDelete,
    commit: mockCommit,
  })),
  query: vi.fn(() => 'mock-query-ref'),
  where: vi.fn((field, op, val) => ({ field, op, val })),
  orderBy: vi.fn((field, dir) => ({ field, dir })),
  serverTimestamp: vi.fn(() => 'mock-timestamp'),
}));

// --- Mock Firebase DB ---
vi.mock('../../../lib/firebase', () => ({
  db: {},
}));

describe('bulkAbsence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('bulkCreateAbsenceRecords', () => {
    it('기간 내 평일에 결석 레코드를 일괄 생성한다 (주말, 공휴일 제외)', async () => {
      // getDocs mock: 기존 레코드 없음
      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({
        docs: [],
      });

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
        docs: [
          { data: () => ({ date: '2024-01-03', status: 'completed' }) }
        ],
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

    it('배치 제한(450개)을 초과하면 여러 번 커밋한다', async () => {
      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({ docs: [] });

      // 템플릿 슬롯을 엄청 많이 줘서 opCount가 금방 차게 만듦
      const manySlots = Array.from({ length: 150 }, (_, i) => `Slot${i}`); // 하루에 150 + 1 = 151개 op
      const params = {
        beneficiaryId: 'user-1',
        beneficiaryName: '테스트 유저',
        startDate: '2024-01-01',
        endDate: '2024-01-05', // 평일 5일
        reason: '사유',
        templateSlots: manySlots,
        holidays: {},
      };

      // 총 레코드: 5일 * 151 = 755개
      // MAX_OPS가 450이므로 450개에서 1번 커밋, 나머지 305개에서 1번 커밋 -> 총 2번 커밋
      const result = await bulkCreateAbsenceRecords('org-1', 'admin-1', params);
      
      expect(result.createdDates).toHaveLength(5);
      expect(mockSet).toHaveBeenCalledTimes(755);
      expect(mockCommit).toHaveBeenCalledTimes(2);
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
          { id: 'doc1', data: () => ({ status: 'hidden' }) },
          { id: 'doc2', data: () => ({ status: 'completed' }) }, // 삭제 대상 아님
          { id: 'doc3', data: () => ({ status: 'absent' }) },
        ],
      });

      const deletedCount = await bulkDeleteAbsenceRecords('org-1', 'user-1', ['2024-01-01']);

      // doc1, doc3 2개만 삭제되어야 함
      expect(deletedCount).toBe(2);
      expect(mockDelete).toHaveBeenCalledTimes(2);
      // delete 함수가 호출될 때 전달된 doc 레퍼런스의 id 확인
      expect(mockDelete.mock.calls[0][0].id).toBe('doc1');
      expect(mockDelete.mock.calls[1][0].id).toBe('doc3');
      expect(mockCommit).toHaveBeenCalledTimes(1);
    });

    it('삭제 대상이 없으면 0을 반환하고 커밋하지 않는다', async () => {
      // 대상 날짜가 빈 배열
      let deletedCount = await bulkDeleteAbsenceRecords('org-1', 'user-1', []);
      expect(deletedCount).toBe(0);
      expect(mockDelete).not.toHaveBeenCalled();

      // 대상 날짜는 있으나 삭제할 레코드가 없음
      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({
        docs: [
          { id: 'doc1', data: () => ({ status: 'completed' }) }, // hidden/absent가 아님
        ],
      });

      deletedCount = await bulkDeleteAbsenceRecords('org-1', 'user-1', ['2024-01-01']);
      expect(deletedCount).toBe(0);
      expect(mockDelete).not.toHaveBeenCalled();
      expect(mockCommit).not.toHaveBeenCalled();
    });

    it('삭제 건수가 MAX_OPS를 초과하면 분할하여 커밋한다', async () => {
      // 500개의 삭제 대상 생성 (MAX_OPS = 450)
      const mockDocs = Array.from({ length: 500 }, (_, i) => ({
        id: `doc_${i}`,
        data: () => ({ status: 'hidden' })
      }));
      (getDocs as ReturnType<typeof vi.fn>).mockResolvedValue({ docs: mockDocs });

      const deletedCount = await bulkDeleteAbsenceRecords('org-1', 'user-1', ['2024-01-01']);

      expect(deletedCount).toBe(500);
      expect(mockDelete).toHaveBeenCalledTimes(500);
      expect(mockCommit).toHaveBeenCalledTimes(2); // 450, 50
    });

    it('Firestore 조회 에러 시 예외를 던진다', async () => {
      (getDocs as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('Network Error'));

      await expect(bulkDeleteAbsenceRecords('org-1', 'u1', ['2024-01-01']))
        .rejects.toThrow('Network Error');
    });
  });
});
