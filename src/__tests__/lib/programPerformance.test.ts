import { describe, it, expect } from 'vitest';
import {
    aggregateProgramPerformance,
    buildMonthRange,
    isParticipationRecord,
    UNCLASSIFIED_MAIN,
    EMPTY_MID,
    type PerformanceRecord,
} from '../../lib/programPerformance';
import { buildProgramCategoryMap } from '../../lib/activityPlanProgramCategory';
import type { Program } from '../../types/program';

function program(subCategory: string, mainCategory: string, midCategory = ''): Program {
    return { id: subCategory, orgId: 'o1', subCategory, mainCategory, midCategory, isActive: true, createdAt: '' };
}

const categoryMap = buildProgramCategoryMap([
    program('음악놀이', '내부', '음악활동'),
    program('노래교실', '내부', '음악활동'),
    program('산책', '외부', '신체활동'),
    program('등원송영', '송영', ''),
]);

function rec(over: Partial<PerformanceRecord> & Pick<PerformanceRecord, 'beneficiaryId' | 'date' | 'programCategory'>): PerformanceRecord {
    return { status: 'completed', ...over };
}

const MONTHS_1_3 = buildMonthRange(2026, 1, 3);

describe('buildMonthRange', () => {
    it('시작~종료 월을 오름차순 YYYY-MM 목록으로 만든다', () => {
        expect(buildMonthRange(2026, 1, 4)).toEqual(['2026-01', '2026-02', '2026-03', '2026-04']);
    });

    it('한 달만 선택하면 한 개만 낸다', () => {
        expect(buildMonthRange(2026, 7, 7)).toEqual(['2026-07']);
    });

    it('시작이 종료보다 크면 뒤집어 받는다 — 빈 결과로 조용히 사라지지 않게', () => {
        expect(buildMonthRange(2026, 5, 2)).toEqual(['2026-02', '2026-03', '2026-04', '2026-05']);
    });
});

describe('isParticipationRecord', () => {
    it('결석·빈 슬롯(hidden)은 참여가 아니다', () => {
        expect(isParticipationRecord(rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '음악놀이', status: 'absent' }))).toBe(false);
        expect(isParticipationRecord(rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '음악놀이', status: 'hidden' }))).toBe(false);
    });

    it('미확인(pending_review)·상태 없는 레거시 기록도 참여로 센다', () => {
        expect(isParticipationRecord(rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '음악놀이', status: 'pending_review' }))).toBe(true);
        expect(isParticipationRecord(rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '음악놀이', status: null }))).toBe(true);
    });

    it('프로그램명이 없으면 어느 분류로도 귀속할 수 없어 제외한다', () => {
        expect(isParticipationRecord(rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '  ' }))).toBe(false);
    });
});

describe('aggregateProgramPerformance', () => {
    it('같은 중분류의 여러 프로그램을 한 행으로 묶고 건수를 더한다', () => {
        const result = aggregateProgramPerformance({
            records: [
                rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '음악놀이' }),
                rec({ beneficiaryId: 'b1', date: '2026-01-12', programCategory: '노래교실' }),
                rec({ beneficiaryId: 'b2', date: '2026-01-12', programCategory: '음악놀이' }),
            ],
            categoryMap,
            beneficiaryIds: ['b1', 'b2'],
            months: MONTHS_1_3,
        });

        expect(result.rows).toHaveLength(1);
        expect(result.rows[0]).toMatchObject({ mainCategory: '내부', midCategory: '음악활동', count: 3, uniquePeople: 2 });
    });

    it('실인원은 중복을 제외한 고유 이용자 수다', () => {
        const result = aggregateProgramPerformance({
            records: [
                rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '산책' }),
                rec({ beneficiaryId: 'b1', date: '2026-01-06', programCategory: '산책' }),
                rec({ beneficiaryId: 'b1', date: '2026-02-06', programCategory: '산책' }),
            ],
            categoryMap,
            beneficiaryIds: ['b1'],
            months: MONTHS_1_3,
        });

        expect(result.rows[0].count).toBe(3);
        expect(result.rows[0].uniquePeople).toBe(1);
    });

    it('연인원은 월별 실인원의 합 — 같은 달 여러 번은 1명, 다른 달은 각각 센다', () => {
        const result = aggregateProgramPerformance({
            records: [
                // b1: 1월 2회 + 2월 1회 → 2개월치 = 2
                rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '산책' }),
                rec({ beneficiaryId: 'b1', date: '2026-01-19', programCategory: '산책' }),
                rec({ beneficiaryId: 'b1', date: '2026-02-02', programCategory: '산책' }),
                // b2: 1월만 → 1
                rec({ beneficiaryId: 'b2', date: '2026-01-05', programCategory: '산책' }),
            ],
            categoryMap,
            beneficiaryIds: ['b1', 'b2'],
            months: MONTHS_1_3,
        });

        expect(result.rows[0]).toMatchObject({ count: 4, uniquePeople: 2, cumulativePeople: 3 });
    });

    it('합계는 각 열의 단순 합이다 (기관 요청 기준)', () => {
        const result = aggregateProgramPerformance({
            records: [
                rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '음악놀이' }),
                rec({ beneficiaryId: 'b1', date: '2026-01-06', programCategory: '산책' }),
            ],
            categoryMap,
            beneficiaryIds: ['b1'],
            months: MONTHS_1_3,
        });

        // 같은 사람이 두 분류에 참여 → 분류마다 1명씩 세어 합계 2명
        expect(result.rows.map(r => r.uniquePeople)).toEqual([1, 1]);
        expect(result.total).toMatchObject({ count: 2, uniquePeople: 2, cumulativePeople: 2 });
    });

    it('중복 제거 합계는 dedupedTotal 로 따로 낸다 (기준 변경 대비)', () => {
        const result = aggregateProgramPerformance({
            records: [
                rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '음악놀이' }),
                rec({ beneficiaryId: 'b1', date: '2026-01-06', programCategory: '산책' }),
            ],
            categoryMap,
            beneficiaryIds: ['b1'],
            months: MONTHS_1_3,
        });

        // 기관 전체로는 1명 — 건수는 어느 기준이든 같다
        expect(result.dedupedTotal).toMatchObject({ count: 2, uniquePeople: 1, cumulativePeople: 1 });
    });

    it('한 분류만 있으면 단순 합과 중복 제거 합계가 같다', () => {
        const result = aggregateProgramPerformance({
            records: [
                rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '음악놀이' }),
                rec({ beneficiaryId: 'b2', date: '2026-02-05', programCategory: '노래교실' }),
            ],
            categoryMap,
            beneficiaryIds: ['b1', 'b2'],
            months: MONTHS_1_3,
        });

        expect(result.total).toMatchObject({ count: 2, uniquePeople: 2, cumulativePeople: 2 });
        expect(result.dedupedTotal).toMatchObject({ count: 2, uniquePeople: 2, cumulativePeople: 2 });
    });

    it('선택하지 않은 이용자와 기간 밖 기록은 빼고 센다', () => {
        const result = aggregateProgramPerformance({
            records: [
                rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '산책' }),
                rec({ beneficiaryId: 'b9', date: '2026-01-05', programCategory: '산책' }),  // 미선택
                rec({ beneficiaryId: 'b1', date: '2026-06-05', programCategory: '산책' }),  // 기간 밖
            ],
            categoryMap,
            beneficiaryIds: ['b1'],
            months: MONTHS_1_3,
        });

        expect(result.total.count).toBe(1);
    });

    it('아무도 선택하지 않으면 빈 결과를 낸다', () => {
        const result = aggregateProgramPerformance({
            records: [rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '산책' })],
            categoryMap,
            beneficiaryIds: [],
            months: MONTHS_1_3,
        });

        expect(result.rows).toEqual([]);
        expect(result.total).toMatchObject({ count: 0, uniquePeople: 0, cumulativePeople: 0 });
        expect(result.dedupedTotal).toMatchObject({ count: 0, uniquePeople: 0, cumulativePeople: 0 });
    });

    it('결석·빈 슬롯은 건수에서 빠진다', () => {
        const result = aggregateProgramPerformance({
            records: [
                rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '산책' }),
                rec({ beneficiaryId: 'b1', date: '2026-01-06', programCategory: '산책', status: 'absent' }),
                rec({ beneficiaryId: 'b1', date: '2026-01-07', programCategory: '', status: 'hidden' }),
            ],
            categoryMap,
            beneficiaryIds: ['b1'],
            months: MONTHS_1_3,
        });

        expect(result.total.count).toBe(1);
    });

    it('분류표에 없는 프로그램은 버리지 않고 미분류 행으로 드러낸다', () => {
        const result = aggregateProgramPerformance({
            records: [rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '요가교실' })],
            categoryMap,
            beneficiaryIds: ['b1'],
            months: MONTHS_1_3,
        });

        expect(result.rows[0]).toMatchObject({ mainCategory: UNCLASSIFIED_MAIN, midCategory: '요가교실', count: 1 });
        expect(result.unclassifiedPrograms).toEqual(['요가교실']);
        expect(result.total.count).toBe(1);
    });

    it('분류표에 있으나 중분류가 비면 미지정 표시로 묶는다', () => {
        const result = aggregateProgramPerformance({
            records: [rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '등원송영' })],
            categoryMap,
            beneficiaryIds: ['b1'],
            months: MONTHS_1_3,
        });

        expect(result.rows[0]).toMatchObject({ mainCategory: '송영', midCategory: EMPTY_MID });
        expect(result.unclassifiedPrograms).toEqual([]);
    });

    it('행은 대분류 표시 순서(내부·외부·협력·송영·기타 → 미분류)로 정렬한다', () => {
        const result = aggregateProgramPerformance({
            records: [
                rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '요가교실' }),
                rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '등원송영' }),
                rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '산책' }),
                rec({ beneficiaryId: 'b1', date: '2026-01-05', programCategory: '음악놀이' }),
            ],
            categoryMap,
            beneficiaryIds: ['b1'],
            months: MONTHS_1_3,
        });

        expect(result.rows.map(r => r.mainCategory)).toEqual(['내부', '외부', '송영', UNCLASSIFIED_MAIN]);
    });
});
