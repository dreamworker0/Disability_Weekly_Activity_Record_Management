import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

/**
 * 운영 순서 가이드는 **기관 단위** 안내다.
 *
 * 이용자 등록·반편성은 담당자가 각자 하는 일이 아니라 기관이 일괄로 하는 일이라,
 * 진행 상태도 닫기·완료 표시도 기관이 공유해야 한다. 예전에는 localStorage 라
 * 담당자마다 따로 놀았고 기관 구분도 없었다.
 */
const mockGetOrganization = vi.fn();
const mockUpdateOrganization = vi.fn();
const mockGetClassMatchings = vi.fn();
const mockGetPlans = vi.fn();
const mockGetRecords = vi.fn();

vi.mock('../../lib/firestore', () => ({
    getOrganization: (...a: any[]) => mockGetOrganization(...a),
    updateOrganization: (...a: any[]) => mockUpdateOrganization(...a),
}));
vi.mock('../../lib/firestore/classMatchings', () => ({
    getClassMatchings: (...a: any[]) => mockGetClassMatchings(...a),
}));
vi.mock('../../lib/firestore/activityPlans', () => ({
    getActivityPlansByMonth: (...a: any[]) => mockGetPlans(...a),
}));
vi.mock('../../lib/firestore/activityRecords', () => ({
    getActivityRecordsByMonth: (...a: any[]) => mockGetRecords(...a),
}));
vi.mock('../../lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import AdminWorkflowGuide from '../../components/admin/AdminWorkflowGuide';

const ORG = 'org1';
const THIS_MONTH = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;

const renderGuide = (beneficiaryCount = 1) =>
    render(
        <MemoryRouter>
            <AdminWorkflowGuide organizationId={ORG} beneficiaryCount={beneficiaryCount} />
        </MemoryRouter>
    );

describe('AdminWorkflowGuide — 기관 단위 안내', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        cleanup();
        mockGetOrganization.mockResolvedValue({ id: ORG, name: '기관' });
        mockUpdateOrganization.mockResolvedValue(undefined);
        mockGetClassMatchings.mockResolvedValue([]);   // 반편성 전 → 안내가 떠야 한다
        mockGetPlans.mockResolvedValue([]);
        mockGetRecords.mockResolvedValue([]);
    });

    it('준비가 덜 된 기관에는 다음 할 일과 함께 안내가 뜬다', async () => {
        renderGuide();

        expect(await screen.findByText('운영 순서 가이드')).toBeInTheDocument();
        expect(screen.getByText(/STEP 2\. 반편성/)).toBeInTheDocument();
        expect(screen.getByText('다음 할 일')).toBeInTheDocument();
    });

    it('닫으면 기관 문서에 이번 달로 기록한다 (다른 담당자에게도 숨겨진다)', async () => {
        const user = userEvent.setup();
        renderGuide();
        await screen.findByText('운영 순서 가이드');

        await user.click(screen.getByRole('button', { name: '이번 달 안내 닫기' }));

        expect(screen.queryByText('운영 순서 가이드')).not.toBeInTheDocument();
        await waitFor(() =>
            expect(mockUpdateOrganization).toHaveBeenCalledWith(ORG, {
                workflowGuide: { dismissedYearMonth: THIS_MONTH },
            })
        );
    });

    it('기관이 이번 달에 닫았으면 신호 조회 없이 뜨지 않는다', async () => {
        mockGetOrganization.mockResolvedValue({
            id: ORG, name: '기관', workflowGuide: { dismissedYearMonth: THIS_MONTH },
        });
        renderGuide();

        await waitFor(() => expect(mockGetOrganization).toHaveBeenCalled());
        expect(screen.queryByText('운영 순서 가이드')).not.toBeInTheDocument();
        // 쿼리 3회를 아낀다
        expect(mockGetClassMatchings).not.toHaveBeenCalled();
        expect(mockGetPlans).not.toHaveBeenCalled();
        expect(mockGetRecords).not.toHaveBeenCalled();
    });

    it('지난달에 닫은 것은 이번 달 안내를 막지 않는다', async () => {
        mockGetOrganization.mockResolvedValue({
            id: ORG, name: '기관', workflowGuide: { dismissedYearMonth: '2020-01' },
        });
        renderGuide();

        expect(await screen.findByText('운영 순서 가이드')).toBeInTheDocument();
    });

    it('핵심 단계가 모두 끝나면 숨기고 기관 문서에 완료로 남긴다', async () => {
        mockGetClassMatchings.mockResolvedValue([{ id: 'm1', group: 'A반' }]);
        mockGetPlans.mockResolvedValue([{ id: 'p1' }]);
        mockGetRecords.mockResolvedValue([{ id: 'r1' }]);
        renderGuide(3);

        await waitFor(() =>
            expect(mockUpdateOrganization).toHaveBeenCalledWith(ORG, {
                workflowGuide: { completedYearMonth: THIS_MONTH },
            })
        );
        expect(screen.queryByText('운영 순서 가이드')).not.toBeInTheDocument();
    });

    it('기관 문서 저장이 막혀도(권한 없는 위임 직원) 화면은 닫힌다', async () => {
        const user = userEvent.setup();
        mockUpdateOrganization.mockRejectedValue(new Error('permission-denied'));
        renderGuide();
        await screen.findByText('운영 순서 가이드');

        await user.click(screen.getByRole('button', { name: '이번 달 안내 닫기' }));

        expect(screen.queryByText('운영 순서 가이드')).not.toBeInTheDocument();
    });
});
