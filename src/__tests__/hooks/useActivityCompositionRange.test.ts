/**
 * useActivityCompositionRange — 기간(여러 달) 활동 구성비 조회 훅.
 *
 * 검증하는 계약:
 *  - **월 모드에서는 Firestore 를 읽지 않는다** (months 빈 배열 = 조회 스위치 off).
 *    이게 깨지면 월별 구성비만 보는 동안에도 기간 조회가 매번 돌아 읽기 비용이 두 배가 된다.
 *  - 조직 단위 블록(이용자·프로그램·계획틀·기관설정)은 **기간 전체에 한 번만** 읽는다.
 *  - 달마다 따로 집계해 누적한다 — 반 매칭·월별 활동이 달마다 달라서 한 통에 부어 계산하면
 *    그 달 기록지와 값이 갈린다.
 *  - 조회 실패를 빈 결과로 바꾸지 않고 error 로 구분한다 (화면의 '활동 없음' 오표시 방지).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const mockFetchMonthlyOrgData = vi.fn();

vi.mock('../../lib/firestore/monthlyOrgData', () => ({
    fetchMonthlyOrgData: (...args: unknown[]) => mockFetchMonthlyOrgData(...args),
}));
vi.mock('../../lib/logger', () => ({
    logger: { error: vi.fn() },
}));

import { useActivityCompositionRange, MAX_COMPOSITION_MONTHS } from '../../hooks/useActivityCompositionRange';

const b1 = { id: 'b1', name: '김선영', isActive: true };

/**
 * 그 달 **첫 평일** 날짜. 기록지는 완료 기록 없는 주말을 집계에서 빼므로(filterReportDays),
 * 1일이 토·일인 달(예: 2026-08-01 토)에 계획을 두면 0h 가 되어 테스트가 계산기가 아니라
 * 달력을 검증하게 된다.
 */
function firstWeekday(yearMonth: string): string {
    for (let day = 1; day <= 7; day++) {
        const date = `${yearMonth}-${String(day).padStart(2, '0')}`;
        const dow = new Date(`${date}T00:00:00`).getDay();
        if (dow !== 0 && dow !== 6) return date;
    }
    throw new Error(`평일을 찾지 못했다: ${yearMonth}`);
}

/** 그 달 첫 평일에 A반 오전(내부 2.5h) + 오후1((협) 2h) 계획이 있는 응답을 만든다 */
function monthBlocks(yearMonth: string) {
    const date = firstWeekday(yearMonth);
    return {
        plans: [
            { id: `p1-${yearMonth}`, date, timeSlot: '오전', group: 'A반', program: '미술', startTime: '09:30', endTime: '12:00' },
            { id: `p2-${yearMonth}`, date, timeSlot: '오후1', group: 'A반', program: '나들이 (협)행복센터', startTime: '13:00', endTime: '15:00' },
        ],
        records: [],
        classMatchings: [{ beneficiaryId: 'b1', group: 'A반' }],
        monthlyActivities: [],
        holidays: {},
    };
}

const orgBlocks = {
    beneficiaries: [b1],
    programs: [],
    templates: [],
    organization: null,
};

/** options 로 조직 블록 요청과 월 블록 요청을 구분해 응답한다 */
function routeFetch(orgId: string, yearMonth: string, options: Record<string, boolean>) {
    if (options.beneficiaries) return Promise.resolve(orgBlocks);
    return Promise.resolve(monthBlocks(yearMonth));
}

describe('useActivityCompositionRange', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockFetchMonthlyOrgData.mockImplementation((orgId, ym, options) => routeFetch(orgId, ym, options));
    });

    it('months 가 비면 Firestore 를 전혀 읽지 않는다 (월 모드 스위치)', async () => {
        const { result } = renderHook(() => useActivityCompositionRange('org1', []));

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(mockFetchMonthlyOrgData).not.toHaveBeenCalled();
        expect(result.current.result.hours.total).toBe(0);
        expect(result.current.result.byBeneficiary).toEqual([]);
        expect(result.current.error).toBeNull();
    });

    it('orgId 가 없으면 읽지 않는다', async () => {
        const { result } = renderHook(() => useActivityCompositionRange('', ['2026-07']));

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(mockFetchMonthlyOrgData).not.toHaveBeenCalled();
    });

    it('두 달을 하나의 기간 합계로 누적하고 월별 추이를 함께 낸다', async () => {
        const { result } = renderHook(() => useActivityCompositionRange('org1', ['2026-07', '2026-08']));

        await waitFor(() => expect(result.current.loading).toBe(false));

        // 달마다 내부 2.5h + 협력 2h → 두 달 합계 내부 5h, 협력 4h
        expect(result.current.result.hours.internal).toBe(5);
        expect(result.current.result.hours.coop).toBe(4);
        expect(result.current.result.hours.total).toBe(9);
        expect(result.current.result.monthly.map(m => m.yearMonth)).toEqual(['2026-07', '2026-08']);
        expect(result.current.result.monthly[0].hours.total).toBe(4.5);

        // 당사자별 누적도 같은 합계를 갖는다
        expect(result.current.result.byBeneficiary).toHaveLength(1);
        expect(result.current.result.byBeneficiary[0].beneficiaryId).toBe('b1');
        expect(result.current.result.byBeneficiary[0].hours.total).toBe(9);
        expect(result.current.error).toBeNull();
    });

    it('조직 단위 블록은 기간 전체에 한 번만 읽는다', async () => {
        const { result } = renderHook(() => useActivityCompositionRange('org1', ['2026-06', '2026-07', '2026-08']));

        await waitFor(() => expect(result.current.loading).toBe(false));

        const calls = mockFetchMonthlyOrgData.mock.calls;
        const orgCalls = calls.filter(c => (c[2] as Record<string, boolean>).beneficiaries);
        const monthCalls = calls.filter(c => (c[2] as Record<string, boolean>).plans);
        expect(orgCalls).toHaveLength(1);
        expect(monthCalls.map(c => c[1])).toEqual(['2026-06', '2026-07', '2026-08']);
        // 조직 블록 요청에 계획·기록이 섞여 있으면 같은 달을 두 번 읽게 된다.
        expect((orgCalls[0][2] as Record<string, boolean>).plans).toBeUndefined();
    });

    it(`한 번에 ${MAX_COMPOSITION_MONTHS}개월까지만 읽는다`, async () => {
        const months = Array.from({ length: 18 }, (_, i) => `2026-${String((i % 12) + 1).padStart(2, '0')}`);
        const { result } = renderHook(() => useActivityCompositionRange('org1', months));

        await waitFor(() => expect(result.current.loading).toBe(false));
        const monthCalls = mockFetchMonthlyOrgData.mock.calls.filter(c => (c[2] as Record<string, boolean>).plans);
        expect(monthCalls).toHaveLength(MAX_COMPOSITION_MONTHS);
    });

    it('조회가 실패하면 빈 결과가 아니라 error 를 노출한다', async () => {
        mockFetchMonthlyOrgData.mockRejectedValue(new Error('unavailable'));

        const { result } = renderHook(() => useActivityCompositionRange('org1', ['2026-08']));

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.error).toBeInstanceOf(Error);
    });

    it('refetch 로 재조회에 성공하면 error 가 해제된다', async () => {
        mockFetchMonthlyOrgData.mockRejectedValueOnce(new Error('unavailable'));

        const { result } = renderHook(() => useActivityCompositionRange('org1', ['2026-08']));
        await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));

        mockFetchMonthlyOrgData.mockImplementation((orgId, ym, options) => routeFetch(orgId, ym, options));
        await act(async () => {
            result.current.refetch();
        });
        await waitFor(() => expect(result.current.error).toBeNull());
        expect(result.current.result.hours.total).toBe(4.5);
    });
});
