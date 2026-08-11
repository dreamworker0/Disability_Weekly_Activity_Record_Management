/**
 * ActivityCompositionSection — 활동 구성비 섹션 렌더링.
 *
 * 화면이 반드시 지켜야 할 것:
 *  - 외부활동 계(외부+협력)가 지침 기준(30%)에 못 미치면 **미달로 보인다**. 이 표시를 믿고
 *    지도·점검 준비를 하므로, 충족/미달이 뒤바뀌면 그대로 잘못된 실적 판단이 된다.
 *  - 송영은 외부활동 계에 포함되지 않는다.
 *  - '월별' 모드에서는 기간 조회 훅이 Firestore 를 읽지 않는다 (읽기 비용).
 *  - 조회 실패를 '활동 없음'으로 오표시하지 않는다.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const mockFetchMonthlyOrgData = vi.fn();
vi.mock('../../lib/firestore/monthlyOrgData', () => ({
    fetchMonthlyOrgData: (...args: unknown[]) => mockFetchMonthlyOrgData(...args),
}));
vi.mock('../../lib/logger', () => ({ logger: { error: vi.fn() } }));

import ActivityCompositionSection from '../../components/admin/ActivityCompositionSection';
import {
    buildActivityCompositionResult,
    emptyActivityCompositionResult,
    type ActivityCompositionHours,
} from '../../lib/activityComposition';

function hours(internal: number, external: number, coop: number, trans: number): ActivityCompositionHours {
    return { internal, external, coop, trans, total: internal + external + coop + trans };
}

/** 당사자 한 명분 구성비 결과 */
function monthResult(h: ActivityCompositionHours, name = '김선영') {
    return buildActivityCompositionResult(
        [{ yearMonth: '2026-08', hours: h }],
        [{ beneficiaryId: 'b1', beneficiaryName: name, hours: h }],
    );
}

function renderSection(result = monthResult(hours(80, 30, 10, 0)), monthLoading = false) {
    return render(
        <ActivityCompositionSection
            orgId="org1"
            yearMonth="2026-08"
            monthResult={result}
            monthLoading={monthLoading}
        />,
    );
}

describe('ActivityCompositionSection — 기관 전체 구성비', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockFetchMonthlyOrgData.mockResolvedValue({});
    });

    it('기록지 출력물과 같은 비율을 보여준다 (내부 67% · 외부 25% · 협력 8%)', () => {
        // 캡처된 실제 출력물: 총 120.0h / 내부 80.0h 67% · 외부 30.0h 25% · 협력 10.0h 8%
        renderSection(monthResult(hours(80, 30, 10, 0)));

        const table = screen.getByLabelText('당사자별 활동 구성비 및 외부활동 기준 충족 여부');
        const footer = within(table).getAllByRole('row').at(-1)!;
        expect(within(footer).getByText('67%')).toBeInTheDocument();
        expect(within(footer).getByText('25%')).toBeInTheDocument();
        expect(within(footer).getByText('8%')).toBeInTheDocument();
    });

    it('외부활동 계가 기준을 넘으면 충족으로 표시한다', () => {
        renderSection(monthResult(hours(70, 20, 10, 0))); // 외부활동 계 30%

        expect(screen.getByText('기준 충족')).toBeInTheDocument();
        expect(screen.queryByText('기준 미달')).not.toBeInTheDocument();
    });

    it('외부활동 계가 기준에 못 미치면 미달과 부족 시간을 표시한다', () => {
        renderSection(monthResult(hours(90, 5, 5, 0))); // 외부활동 계 10%, 총 100h

        expect(screen.getByText('기준 미달')).toBeInTheDocument();
        // 기준 30h 중 10h 만 채웠으므로 20h 부족
        expect(screen.getByText('20.0시간 부족')).toBeInTheDocument();
    });

    it('송영시간을 외부활동 계로 세지 않는다', () => {
        // 송영 40% 를 외부활동으로 세면 거짓 '충족'이 된다.
        renderSection(monthResult(hours(50, 5, 5, 40)));

        expect(screen.getByText('기준 미달')).toBeInTheDocument();
        expect(screen.getByLabelText(/외부활동 계 10% — 기준 30% 미달/)).toBeInTheDocument();
    });

    it('활동시간이 없으면 빈 상태를 안내한다', () => {
        renderSection(emptyActivityCompositionResult());

        expect(screen.getByText(/집계된 활동시간이 없습니다/)).toBeInTheDocument();
        expect(screen.queryByText('기준 미달')).not.toBeInTheDocument();
    });

    it('기준 미달 당사자 수를 표 위에 알린다', () => {
        const result = buildActivityCompositionResult(
            [{ yearMonth: '2026-08', hours: hours(160, 25, 15, 0) }],
            [
                { beneficiaryId: 'b1', beneficiaryName: '김선영', hours: hours(90, 5, 5, 0) },   // 10% 미달
                { beneficiaryId: 'b2', beneficiaryName: '주중호', hours: hours(70, 20, 10, 0) }, // 30% 충족
            ],
        );
        renderSection(result);

        expect(screen.getByText(/1명 기준 미달/)).toBeInTheDocument();
        // 미달인 사람이 위로 온다 (점검 대상 우선)
        const table = screen.getByLabelText('당사자별 활동 구성비 및 외부활동 기준 충족 여부');
        const bodyRows = within(table).getAllByRole('row').slice(1, 3);
        expect(within(bodyRows[0]).getByText('김선영')).toBeInTheDocument();
        expect(within(bodyRows[1]).getByText('주중호')).toBeInTheDocument();
    });
});

describe('ActivityCompositionSection — 월별/기간 모드', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockFetchMonthlyOrgData.mockResolvedValue({});
    });

    it('월별 모드에서는 기간 조회를 하지 않는다 (Firestore 읽기 없음)', async () => {
        renderSection();

        await waitFor(() => expect(screen.getByText('기준 충족')).toBeInTheDocument());
        expect(mockFetchMonthlyOrgData).not.toHaveBeenCalled();
    });

    it('기간 모드로 바꾸면 기간을 읽어 온다', async () => {
        mockFetchMonthlyOrgData.mockImplementation((_orgId, _ym, options: Record<string, boolean>) =>
            Promise.resolve(options.beneficiaries
                ? { beneficiaries: [], programs: [], templates: [], organization: null }
                : { plans: [], records: [], classMatchings: [], monthlyActivities: [], holidays: {} }),
        );

        renderSection();
        fireEvent.click(screen.getByLabelText('기간 구성비 보기'));

        // 기본 기간은 기준 월이 속한 연도의 1월 ~ 기준 월(8월) → 월 블록 8회 + 조직 블록 1회
        await waitFor(() => expect(mockFetchMonthlyOrgData).toHaveBeenCalled());
        await waitFor(() => {
            const monthCalls = mockFetchMonthlyOrgData.mock.calls.filter(c => (c[2] as Record<string, boolean>).plans);
            expect(monthCalls).toHaveLength(8);
        });
        // 섹션 머리글이 고른 기간을 그대로 말한다 (빈 상태 문구에도 같은 라벨이 들어가므로 머리글만 집는다)
        expect(screen.getByText(/2026년 1월 ~ 8월 · 월간 활동 기록지/)).toBeInTheDocument();
    });

    it('기간 조회가 실패하면 활동 없음이 아니라 재시도를 안내한다', async () => {
        mockFetchMonthlyOrgData.mockRejectedValue(new Error('unavailable'));

        renderSection();
        fireEvent.click(screen.getByLabelText('기간 구성비 보기'));

        await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
        expect(screen.getByText(/불러오지 못했습니다/)).toBeInTheDocument();
        expect(screen.queryByText(/집계된 활동시간이 없습니다/)).not.toBeInTheDocument();
    });
});
