import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

/**
 * 대시보드 메뉴는 직원에게 위임할 수 있는데(adminMenuRegistry 의 'dashboard'),
 * 멤버 목록(users) 조회만 rules 상 관리자 전용이다(isOrgAdmin).
 * 예전엔 세 쿼리를 한 Promise.all 로 묶어, 이 하나의 permission-denied 가
 * 대시보드 전체를 "Missing or insufficient permissions" 로 무너뜨렸다.
 */
const mockGetOrganizationMembers = vi.fn();
const mockGetOrganization = vi.fn();
const mockGetPendingReviewRecords = vi.fn();
const mockGetTodayActivities = vi.fn();
const mockToastError = vi.fn();

vi.mock('../../lib/firestore', () => ({
    getOrganizationMembers: (...args: unknown[]) => mockGetOrganizationMembers(...args),
    getOrganization: (...args: unknown[]) => mockGetOrganization(...args),
}));

vi.mock('../../lib/firestore/activityRecords', () => ({
    getPendingReviewRecords: (...args: unknown[]) => mockGetPendingReviewRecords(...args),
    getTodayActivities: (...args: unknown[]) => mockGetTodayActivities(...args),
}));

vi.mock('../../hooks/firestore/useBeneficiaries', () => ({
    useBeneficiaries: () => ({ beneficiaries: [], loading: false }),
}));

vi.mock('../../lib/prefetchMonthlyData', () => ({ schedulePrefetchMonthlyData: vi.fn() }));
vi.mock('../../lib/firebase', () => ({ auth: { currentUser: null } }));
vi.mock('../../lib/tokenRefresh', () => ({ refreshTokenSilently: vi.fn() }));
vi.mock('../../lib/notify', () => ({ toast: { error: (...a: unknown[]) => mockToastError(...a), success: vi.fn() } }));
vi.mock('../../lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../../components/admin/AdminOnboardingWizard', () => ({
    default: Object.assign(() => null, { shouldShow: () => true }),
}));

import { useAdminDashboardData } from '../../hooks/useAdminDashboardData';

describe('useAdminDashboardData — 위임받은 직원의 대시보드 접근', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetPendingReviewRecords.mockResolvedValue([]);
        mockGetTodayActivities.mockResolvedValue([]);
        mockGetOrganizationMembers.mockResolvedValue([{ id: 'u1' }, { id: 'u2' }]);
        mockGetOrganization.mockResolvedValue({ inviteCode: 'ABC' });
    });

    it('직원에게는 관리자 전용인 멤버 목록을 아예 조회하지 않는다', async () => {
        const { result } = renderHook(() =>
            useAdminDashboardData({ organizationId: 'org-1', uid: 'u9', role: 'employee' })
        );

        await waitFor(() => expect(result.current.loading).toBe(false));

        expect(mockGetOrganizationMembers).not.toHaveBeenCalled();
        // 나머지 두 쿼리는 정상 수행돼 대시보드가 뜬다
        expect(mockGetPendingReviewRecords).toHaveBeenCalledWith('org-1');
        expect(mockGetTodayActivities).toHaveBeenCalledWith('org-1');
        expect(mockToastError).not.toHaveBeenCalled();
    });

    it('직원에게는 관리자용 온보딩 위자드를 띄우지 않는다', async () => {
        const { result } = renderHook(() =>
            useAdminDashboardData({ organizationId: 'org-1', uid: 'u9', role: 'employee' })
        );

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.showOnboarding).toBe(false);
    });

    it('관리자는 기존대로 멤버 목록을 조회하고 인원 수를 센다', async () => {
        const { result } = renderHook(() =>
            useAdminDashboardData({ organizationId: 'org-1', uid: 'u1', role: 'admin' })
        );

        await waitFor(() => expect(result.current.loading).toBe(false));

        expect(mockGetOrganizationMembers).toHaveBeenCalledWith('org-1');
        expect(result.current.memberCount).toBe(2);
    });
});
