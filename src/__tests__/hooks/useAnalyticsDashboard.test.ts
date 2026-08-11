import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

// 조회 실패(일시적 오류)를 '데이터 없음'으로 오표시하지 않고 error 로 구분하는지 검증한다.
const mockFetchMonthlyOrgData = vi.fn();
const mockGetVoucherPaymentsByYearMonth = vi.fn();
const mockGetPaymentThresholdSettings = vi.fn();
const mockGetCityGroupTypeSettings = vi.fn();

vi.mock('../../lib/firestore/monthlyOrgData', () => ({
    fetchMonthlyOrgData: (...args: unknown[]) => mockFetchMonthlyOrgData(...args),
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
vi.mock('../../lib/logger', () => ({
    logger: { error: vi.fn() },
}));

import { useAnalyticsDashboard } from '../../hooks/useAnalyticsDashboard';

/** 월 묶음 조회 응답 (요청한 블록만 정의된다) */
function orgData(over: Record<string, unknown> = {}) {
    return {
        plans: [], records: [], beneficiaries: [], classMatchings: [], programs: [],
        holidays: {}, organization: null, templates: [], monthlyActivities: [],
        ...over,
    };
}

describe('useAnalyticsDashboard — 오류/빈 상태 구분', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockFetchMonthlyOrgData.mockResolvedValue(orgData());
        mockGetVoucherPaymentsByYearMonth.mockResolvedValue([]);
        mockGetPaymentThresholdSettings.mockResolvedValue([]);
        mockGetCityGroupTypeSettings.mockResolvedValue([]);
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
        mockFetchMonthlyOrgData.mockRejectedValueOnce(new Error('unavailable'));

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

/**
 * 통계 활동시간은 **월간 활동 기록지와 같은 계산기**(computeMonthlyActivityTotals)를 쓴다.
 *
 * 예전에는 activityRecords 를 단순 합산해서, 활동기록 입력이 비어 있고 계획만 있는 달에
 * 기록지와 크게 갈렸다 — 2026-06 김종호는 기록지 총 활동시간 190.0h 인데 통계는 19h 였고,
 * 국비 배정 176h 를 넘지 못해 시비 정산표에서 통째로 빠졌다.
 */
describe('useAnalyticsDashboard — 기록지 기준 활동시간 집계', () => {
    const beneficiary = { id: 'b1', name: '홍길동', allottedHours: 132, isActive: true };
    // 계획틀(DEFAULT_TEMPLATE)에 없는 시간대 → 계획틀 밖 계획/기록으로 가산된다
    const plan = (over: Record<string, unknown> = {}) => ({
        id: `p-${Math.random()}`, beneficiaryId: 'b1', date: '2026-07-01', timeSlot: '자유활동',
        startTime: '10:00', endTime: '12:00', program: '미술', ...over,
    });
    const record = (over: Record<string, unknown> = {}) => ({
        id: `r-${Math.random()}`, beneficiaryId: 'b1', date: '2026-07-01', timeSlot: '자유활동',
        startTime: '10:00', endTime: '12:00', programCategory: '미술', status: 'completed', ...over,
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mockGetVoucherPaymentsByYearMonth.mockResolvedValue([]);
        mockGetPaymentThresholdSettings.mockResolvedValue([]);
        mockGetCityGroupTypeSettings.mockResolvedValue([]);
    });

    it('활동기록이 있는 날은 기록 시간으로 집계한다', async () => {
        mockFetchMonthlyOrgData.mockResolvedValue(orgData({
            beneficiaries: [beneficiary],
            plans: [plan()],
            records: [record()], // 2h
        }));

        const { result } = renderHook(() => useAnalyticsDashboard('org1', '2026-07'));

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.monthStats.activityHours).toBe(2);
    });

    it('활동기록이 없고 계획만 있는 날도 기록지처럼 가산한다 (김종호 190h vs 19h 회귀 방지)', async () => {
        mockFetchMonthlyOrgData.mockResolvedValue(orgData({
            beneficiaries: [beneficiary],
            // 이틀치 계획(각 2h), 활동기록은 하나도 없다
            plans: [plan(), plan({ date: '2026-07-02' })],
            records: [],
        }));

        const { result } = renderHook(() => useAnalyticsDashboard('org1', '2026-07'));

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.monthStats.activityHours).toBe(4);
    });

    it('결석이 등록된 날은 그 날 활동시간을 전부 0 으로 만든다 (기록지 규칙)', async () => {
        mockFetchMonthlyOrgData.mockResolvedValue(orgData({
            beneficiaries: [beneficiary],
            plans: [plan(), plan({ date: '2026-07-02' })],
            // 7/1 은 결석 → 그 날 0, 7/2 는 계획 대체로 2h
            records: [record({ status: 'absent', specialNote: '개인사정' })],
        }));

        const { result } = renderHook(() => useAnalyticsDashboard('org1', '2026-07'));

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.monthStats.activityHours).toBe(2);
    });

    it('선택한 달의 활동 구성비를 추가 조회 없이 함께 낸다', async () => {
        // 활동시간을 집계할 때 카테고리별 값까지 이미 구하므로, 구성비 때문에 Firestore 를
        // 한 번 더 읽어서는 안 된다 — 읽기 비용이 두 배가 된다.
        mockFetchMonthlyOrgData.mockResolvedValue(orgData({
            beneficiaries: [beneficiary],
            plans: [
                plan(),                                                            // 내부 2h
                plan({ date: '2026-07-02', program: '나들이 (협)행복센터' }),        // 협력 2h
            ],
            records: [],
        }));

        const { result } = renderHook(() => useAnalyticsDashboard('org1', '2026-07'));

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(mockFetchMonthlyOrgData).toHaveBeenCalledTimes(1);

        const { hours, ratios, byBeneficiary, monthly } = result.current.monthComposition;
        expect(hours).toMatchObject({ internal: 2, external: 0, coop: 2, trans: 0, total: 4 });
        expect(ratios).toMatchObject({ internal: 50, coop: 50, outside: 50 });
        expect(monthly).toEqual([expect.objectContaining({ yearMonth: '2026-07' })]);
        expect(byBeneficiary).toHaveLength(1);
        expect(byBeneficiary[0]).toMatchObject({ beneficiaryId: 'b1', beneficiaryName: '홍길동' });
    });

    it('월 통계 조회가 실패하면 구성비도 빈 값으로 되돌린다', async () => {
        mockFetchMonthlyOrgData.mockRejectedValueOnce(new Error('unavailable'));

        const { result } = renderHook(() => useAnalyticsDashboard('org1', '2026-07'));

        await waitFor(() => expect(result.current.loading).toBe(false));
        // 옛 달의 구성비가 남아 새 달의 값처럼 보이면 안 된다.
        expect(result.current.monthComposition.hours.total).toBe(0);
        expect(result.current.monthComposition.byBeneficiary).toEqual([]);
    });

    it('당사자별 시간을 고유 id 로 나눠 시비 정산에 넘긴다', async () => {
        mockFetchMonthlyOrgData.mockResolvedValue(orgData({
            beneficiaries: [
                { ...beneficiary, allottedHours: 2, cityGroupType: '3인' },
                { id: 'b2', name: '김철수', allottedHours: 132, isActive: true, cityGroupType: '3인' },
            ],
            plans: [plan(), plan({ date: '2026-07-02' }), plan({ id: 'p-b2', beneficiaryId: 'b2' })],
            records: [],
        }));
        mockGetCityGroupTypeSettings.mockResolvedValue([
            { id: 's1', effectiveFrom: '2026-01', groupTypes: [{ label: '3인', unitPrice: 10000 }] },
        ]);

        const { result } = renderHook(() => useAnalyticsDashboard('org1', '2026-07'));

        await waitFor(() => expect(result.current.loading).toBe(false));
        // b1: 4h - 배정 2h = 2h 초과 → 표에 포함 / b2: 2h - 132h → 제외
        expect(result.current.citySettlement).toHaveLength(1);
        expect(result.current.citySettlement[0]).toMatchObject({
            beneficiaryId: 'b1', cityHours: 2, unitPrice: 10000, amount: 20000,
        });
    });
});
