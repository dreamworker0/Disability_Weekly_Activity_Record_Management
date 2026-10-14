import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { AccessLogSchema, type AccessLog } from '../../schemas/accessLog';

const mockGetAccessLogsByMonth = vi.fn();
const mockGetAuditReviews = vi.fn();
const mockAddAuditReview = vi.fn();
const mockGetKnownPatterns = vi.fn();
const mockGetMembers = vi.fn();
const mockGetBeneficiaries = vi.fn();
const mockShowToast = vi.fn();
const mockConfirm = vi.fn();

vi.mock('../../lib/firestore/accessLogs', () => ({
    getAccessLogsByMonth: (...a: unknown[]) => mockGetAccessLogsByMonth(...a),
    getAuditReviews: (...a: unknown[]) => mockGetAuditReviews(...a),
    addAuditReview: (...a: unknown[]) => mockAddAuditReview(...a),
    getKnownPatterns: (...a: unknown[]) => mockGetKnownPatterns(...a),
    addKnownPattern: vi.fn(),
    deleteKnownPattern: vi.fn(),
}));
vi.mock('../../lib/firestore', () => ({
    getOrganizationMembers: (...a: unknown[]) => mockGetMembers(...a),
    getBeneficiaries: (...a: unknown[]) => mockGetBeneficiaries(...a),
}));
// 훅 반환값은 **매 렌더 같은 참조**여야 한다 — 새 함수를 돌려주면 load 의 deps(showToast)가
// 렌더마다 바뀌어 조회 effect 가 무한히 다시 돈다 (write-test 스킬 '함정 1').
const authValue = { userData: { id: 'admin-1', organizationId: 'org1', name: '김관리', role: 'admin' } };
const toastValue = { showToast: (...a: unknown[]) => mockShowToast(...a) };
const confirmValue = { confirm: (...a: unknown[]) => mockConfirm(...a) };
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => authValue }));
vi.mock('../../hooks/useToast', () => ({ useToast: () => toastValue }));
vi.mock('../../hooks/useConfirm', () => ({ useConfirm: () => confirmValue }));
vi.mock('../../lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

import { useAccessLogReview, ACCESS_LOG_PAGE_SIZE } from '../../hooks/useAccessLogReview';
import { CONFIRM_PLACEHOLDER } from '../../lib/auditReviewAssist';

// 낮 시간(KST 10시대) 기록 — 심야 접속 같은 이상징후가 생기지 않게 한다
const log = (i: number, p: Partial<AccessLog> = {}) => AccessLogSchema.parse({
    id: `l${i}`, actorUid: i % 2 ? 'u1' : 'u2', actorRole: 'employee', yearMonth: '2026-10',
    at: `2026-10-05T01:${String(i % 60).padStart(2, '0')}:00Z`, action: 'login', resource: 'session', ...p,
});

function mount() {
    return renderHook(() => useAccessLogReview('2026-10'));
}

beforeEach(() => {
    vi.clearAllMocks();
    mockGetAccessLogsByMonth.mockResolvedValue({ logs: [log(1), log(2)], totalCount: 2, excludedThemeCount: 3 });
    mockGetAuditReviews.mockResolvedValue([]);
    mockGetKnownPatterns.mockResolvedValue([]);
    mockGetMembers.mockResolvedValue([{ id: 'u1', name: '박직원', role: 'employee' }, { id: 'u2', email: 'u2@x' }]);
    mockGetBeneficiaries.mockResolvedValue([{ id: 'b1', name: '홍길동' }]);
    mockAddAuditReview.mockResolvedValue(undefined);
    mockConfirm.mockResolvedValue(true);
});

describe('useAccessLogReview — 조회', () => {
    it('월 기록과 이름표를 불러온다 (이름이 없으면 이메일)', async () => {
        const { result } = mount();
        await waitFor(() => expect(result.current.loading).toBe(false));

        expect(mockGetAccessLogsByMonth).toHaveBeenCalledWith('org1', '2026-10');
        expect(result.current.logs).toHaveLength(2);
        expect(result.current.totalCount).toBe(2);
        expect(result.current.excludedThemeCount).toBe(3);
        expect(result.current.names).toEqual({ u1: '박직원', u2: 'u2@x' });
        expect(result.current.roles).toEqual({ u1: 'employee' });
        expect(result.current.beneficiaryNames).toEqual({ b1: '홍길동' });
        expect(result.current.nameOf('system-x')).toBe('시스템');
    });

    it('이름표 조회가 실패해도 기록은 보인다', async () => {
        mockGetMembers.mockRejectedValue(new Error('permission-denied'));
        const { result } = mount();
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.logs).toHaveLength(2);
        expect(result.current.names).toEqual({});
    });

    it('기록 조회가 실패하면 오류 토스트', async () => {
        mockGetAccessLogsByMonth.mockRejectedValue(new Error('offline'));
        const { result } = mount();
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(mockShowToast).toHaveBeenCalledWith('접속기록을 불러오지 못했습니다.', 'error');
    });
});

describe('useAccessLogReview — 보기 범위', () => {
    it('필터는 보는 범위만 좁히고 첫 페이지로 돌아간다', async () => {
        const logs = Array.from({ length: ACCESS_LOG_PAGE_SIZE + 5 }, (_, i) => log(i));
        mockGetAccessLogsByMonth.mockResolvedValue({ logs, totalCount: logs.length, excludedThemeCount: 0 });
        const { result } = mount();
        await waitFor(() => expect(result.current.loading).toBe(false));

        expect(result.current.totalPages).toBe(2);
        act(() => result.current.setPage(2));
        expect(result.current.pagedGroups).toHaveLength(5);

        act(() => result.current.updateFilter({ actorUid: 'u1' }));
        expect(result.current.page).toBe(1);
        expect(result.current.visibleLogs.every(l => l.actorUid === 'u1')).toBe(true);
        // 요약은 월 전체 기준 그대로
        expect(result.current.logs).toHaveLength(logs.length);
        expect(result.current.filterOptions.actors.map(a => a.label)).toEqual(['박직원', 'u2@x']);
    });

    it("'새로 확인할 기록만' 을 켜면 이상징후 없는 기록은 빠진다", async () => {
        const { result } = mount();
        await waitFor(() => expect(result.current.loading).toBe(false));
        act(() => result.current.setOnlyAnomaly(true));
        expect(result.current.onlyAnomaly).toBe(true);
        expect(result.current.visibleLogs).toEqual([]);
    });
});

describe('useAccessLogReview — 점검 기록', () => {
    it('소견이 비면 저장하지 않는다', async () => {
        const { result } = mount();
        await waitFor(() => expect(result.current.loading).toBe(false));
        await act(async () => { await result.current.handleSaveReview(); });
        expect(mockAddAuditReview).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('점검 소견을 입력해'), 'warning');
    });

    it('초안의 확인 자리표시가 남아 있으면 저장하지 않는다', async () => {
        const { result } = mount();
        await waitFor(() => expect(result.current.loading).toBe(false));
        act(() => result.current.setNote(`야간 접속 ${CONFIRM_PLACEHOLDER}`));
        await act(async () => { await result.current.handleSaveReview(); });
        expect(mockAddAuditReview).not.toHaveBeenCalled();
    });

    it('소견을 남기면 건수와 함께 저장하고 다시 불러온다 (조치가 비면 해당 없음)', async () => {
        const { result } = mount();
        await waitFor(() => expect(result.current.loading).toBe(false));
        act(() => result.current.setNote('  특이사항 없음  '));
        await act(async () => { await result.current.handleSaveReview(); });

        expect(mockAddAuditReview).toHaveBeenCalledWith('org1', expect.objectContaining({
            targetYearMonth: '2026-10', reviewedBy: 'admin-1', reviewedByName: '김관리',
            logCount: 2, anomalyCount: 0, note: '특이사항 없음', actionTaken: '해당 없음',
        }));
        expect(mockGetAccessLogsByMonth).toHaveBeenCalledTimes(2);
        expect(result.current.note).toBe('');
    });

    it('초안 채우기와 바로 남기기 — 바로 남기기는 확인을 받는다', async () => {
        const { result } = mount();
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.draft.needsInput).toBe(false);

        act(() => result.current.fillDraft());
        expect(result.current.note).toBe(result.current.draft.note);
        expect(result.current.actionTaken).toBe('');

        mockConfirm.mockResolvedValueOnce(false);
        await act(async () => { await result.current.handleQuickReview(); });
        expect(mockAddAuditReview).not.toHaveBeenCalled();

        await act(async () => { await result.current.handleQuickReview(); });
        expect(mockAddAuditReview).toHaveBeenCalledWith('org1', expect.objectContaining({ note: result.current.draft.note }));
    });
});
