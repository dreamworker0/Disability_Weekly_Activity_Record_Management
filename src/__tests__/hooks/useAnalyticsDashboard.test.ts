import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

// 조회 실패(일시적 오류)를 '데이터 없음'으로 오표시하지 않고 error 로 구분하는지 검증한다.
const mockGetActivityRecordsByMonth = vi.fn();
const mockGetVoucherPaymentsByYearMonth = vi.fn();
const mockGetPaymentThresholdSettings = vi.fn();
const mockGetCityGroupTypeSettings = vi.fn();
const mockGetBeneficiaries = vi.fn();

vi.mock('../../lib/firestore/activityRecords', () => ({
    getActivityRecordsByMonth: (...args: unknown[]) => mockGetActivityRecordsByMonth(...args),
}));
vi.mock('../../lib/firestore/voucherPayments', () => ({
    getVoucherPaymentsByYearMonth: (...args: unknown[]) => mockGetVoucherPaymentsByYearMonth(...args),
}));
vi.mock('../../lib/firestore/paymentThresholdSettings', () => ({
    getPaymentThresholdSettings: (...args: unknown[]) => mockGetPaymentThresholdSettings(...args),
}));
vi.mock('../../lib/firestore/cityGroupTypeSettings', () => ({
    getCityGroupTypeSettings: (...args: unknown[]) => mockGetCityGroupTypeSettings(...args),
}));
vi.mock('../../lib/firestore/beneficiaries', () => ({
    getBeneficiaries: (...args: unknown[]) => mockGetBeneficiaries(...args),
}));

// 순수 계산 함수는 결과에 영향 없도록 빈 값으로 고정한다.
vi.mock('../../types/paymentThresholdSetting', () => ({
    getApplicableTiers: () => [],
    getEffectiveTiers: () => [],
}));
vi.mock('../../lib/beneficiaryUtils', () => ({
    getBeneficiaryHoursForMonth: () => ({ allottedHours: 0 }),
}));
vi.mock('../../hooks/monthlyActivityReport/monthlyReportCalculations', () => ({
    aggregateBeneficiarySettlement: () => [],
    aggregateCitySettlement: () => [],
}));
vi.mock('../../lib/logger', () => ({
    logger: { error: vi.fn() },
}));

import { useAnalyticsDashboard } from '../../hooks/useAnalyticsDashboard';

describe('useAnalyticsDashboard — 오류/빈 상태 구분', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetActivityRecordsByMonth.mockResolvedValue([]);
        mockGetVoucherPaymentsByYearMonth.mockResolvedValue([]);
        mockGetPaymentThresholdSettings.mockResolvedValue([]);
        mockGetCityGroupTypeSettings.mockResolvedValue([]);
        mockGetBeneficiaries.mockResolvedValue([]);
    });

    it('바우처 조회가 실패하면 빈 상태가 아니라 error 를 노출한다', async () => {
        mockGetVoucherPaymentsByYearMonth.mockRejectedValueOnce(new Error('unavailable'));

        const { result } = renderHook(() => useAnalyticsDashboard('org1', '2026-06'));

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.error).toBeInstanceOf(Error);
        // 실패한 섹션은 빈 배열이지만, error 가 세팅되어 컴포넌트가 '데이터 없음'으로 오표시하지 않는다.
        expect(result.current.beneficiarySettlement).toEqual([]);
    });

    it('모든 조회가 빈 결과면 error 는 null 이다 (진짜 데이터 없음)', async () => {
        const { result } = renderHook(() => useAnalyticsDashboard('org1', '2026-06'));

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.error).toBeNull();
        expect(result.current.beneficiarySettlement).toEqual([]);
        expect(result.current.citySettlement).toEqual([]);
    });

    it('월 통계 조회가 실패해도 error 를 노출한다', async () => {
        mockGetActivityRecordsByMonth.mockRejectedValueOnce(new Error('unavailable'));

        const { result } = renderHook(() => useAnalyticsDashboard('org1', '2026-06'));

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.error).toBeInstanceOf(Error);
        expect(result.current.monthStats.activityHours).toBe(0);
    });

    it('refetch 로 재조회에 성공하면 error 가 해제된다', async () => {
        mockGetVoucherPaymentsByYearMonth.mockRejectedValueOnce(new Error('unavailable'));

        const { result } = renderHook(() => useAnalyticsDashboard('org1', '2026-06'));
        await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));

        // 다음 호출은 정상 응답(beforeEach 기본 mock: 빈 배열)
        await act(async () => {
            await result.current.refetch();
        });
        expect(result.current.error).toBeNull();
    });
});

describe('useAnalyticsDashboard — 활동시간 집계 대상 기록', () => {
    // 월간 활동기록지(computeDailyRow)는 status 'hidden' 기록을 건너뛰고, 결석 등록된 날은
    // 활동시간을 0 으로 처리한다. 통계가 모든 기록을 단순 합산하면 기록지보다 시간이 부풀어,
    // 같은 달·같은 사람인데 기록지의 시비 시간(국비 초과분)과 통계의 시비 시간이 어긋난다.
    const record = (over: Record<string, unknown>) => ({
        beneficiaryId: 'b1', date: '2026-07-01', startTime: '09:30', endTime: '16:00',
        programCategory: '미술', status: 'completed', ...over,
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mockGetVoucherPaymentsByYearMonth.mockResolvedValue([]);
        mockGetPaymentThresholdSettings.mockResolvedValue([]);
        mockGetCityGroupTypeSettings.mockResolvedValue([]);
        mockGetBeneficiaries.mockResolvedValue([]);
    });

    it('hidden 기록·결석일 기록·프로그램 없는 기록은 활동시간에서 제외한다', async () => {
        mockGetActivityRecordsByMonth.mockResolvedValue([
            record({}),                                                       // 6.5h — 집계 대상
            record({ date: '2026-07-02', status: 'hidden' }),                 // 감춰진 조각
            record({ date: '2026-07-03', status: 'absent', programCategory: '' }),
            record({ date: '2026-07-03' }),                                   // 결석일의 기록
            record({ date: '2026-07-06', programCategory: '' }),              // 일일 특이사항 행
        ]);

        const { result } = renderHook(() => useAnalyticsDashboard('org1', '2026-07'));

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.monthStats.activityHours).toBe(6.5);
    });
});
