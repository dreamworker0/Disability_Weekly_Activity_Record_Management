/**
 * superAdmin 운영 화면 중 **여러 기관의 데이터를 한 번에 여는** 두 곳의 열람 접속기록
 * (ADR-0006 T2, 결정 29-B — 2026-10-17).
 *
 *  - 피드백 관리: 작성자 이메일·이름·본문이 보인다.
 *  - 대시보드 알림 통계: 화면은 집계뿐이지만 최근 30일 알림 문서(수신자·제목·본문)를 내려받는다.
 *
 * 둘 다 `logAuditViewByOrg` 로 **기관별** 기록을 요청하는지, 무엇을 기관·정보주체로 넘기는지를 고정한다.
 * 기관별로 나누는 동작 자체는 auditLog.test.ts 가 고정한다.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
    logAuditViewByOrg: vi.fn(),
    getAllFeedbacks: vi.fn(),
    getDocs: vi.fn(),
    getCountFromServer: vi.fn(),
}));

vi.mock('../../lib/auditLog', () => ({ logAuditViewByOrg: h.logAuditViewByOrg }));
vi.mock('../../lib/firestore', () => ({
    getAllFeedbacks: h.getAllFeedbacks,
    getOrganization: vi.fn().mockResolvedValue({ name: '기관' }),
    updateFeedback: vi.fn(),
    deleteFeedback: vi.fn(),
}));
const toastValue = { showToast: vi.fn() };
vi.mock('../../hooks/useToast', () => ({ useToast: () => toastValue }));
vi.mock('../../lib/callable', () => ({ callWithTokenRefresh: vi.fn() }));
vi.mock('../../lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../../lib/firebase', () => ({ db: { __db: true } }));
vi.mock('firebase/firestore', () => ({
    collection: () => ({}),
    query: () => ({}),
    where: () => ({}),
    getDocs: h.getDocs,
    getCountFromServer: h.getCountFromServer,
    Timestamp: { fromDate: (d: Date) => d },
}));

import useFeedbackManagement from '../../hooks/useFeedbackManagement';
import { loadNotificationStats } from '../../hooks/serviceDashboard/loadNotificationStats';

beforeEach(() => {
    vi.clearAllMocks();
});

describe('피드백 관리 — 열람 기록', () => {
    it('목록을 불러오면 작성자 기관별로 열람을 남긴다', async () => {
        const feedbacks = [
            { id: 'f1', organizationId: 'org-a', authorUid: 'u-1', message: '...', status: 'unread' },
            { id: 'f2', organizationId: 'org-b', authorUid: 'u-2', message: '...', status: 'unread' },
        ];
        h.getAllFeedbacks.mockResolvedValue(feedbacks);

        renderHook(() => useFeedbackManagement());

        await waitFor(() => expect(h.logAuditViewByOrg).toHaveBeenCalledTimes(1));
        const [items, pick, base] = h.logAuditViewByOrg.mock.calls[0];
        expect(items).toBe(feedbacks);
        expect(pick(feedbacks[1])).toEqual({ orgId: 'org-b', subjectId: 'u-2' });
        expect(base).toMatchObject({ resource: 'feedbacks', screen: 'SuperAdminFeedbacks' });
    });

    it('불러오기에 실패하면 남기지 않는다 — 본 것이 없다', async () => {
        h.getAllFeedbacks.mockRejectedValue(new Error('permission-denied'));

        renderHook(() => useFeedbackManagement());

        await waitFor(() => expect(toastValue.showToast).toHaveBeenCalled());
        expect(h.logAuditViewByOrg).not.toHaveBeenCalled();
    });
});

describe('대시보드 알림 통계 — 열람 기록', () => {
    const setters = {
        setNotifSummary: vi.fn(),
        setDailyNotifStats: vi.fn(),
        setNotifTypeStats: vi.fn(),
    };
    const notifDoc = (data: Record<string, unknown>) => ({ data: () => data });

    it('내려받은 최근 30일 알림을 수신자 기관별로 남긴다', async () => {
        const docs = [
            notifDoc({ organizationId: 'org-a', targetUid: 'u-1', type: 'notice', createdAt: new Date(), read: false }),
            notifDoc({ targetUid: 42, type: 'system', createdAt: new Date(), read: true }),
        ];
        h.getCountFromServer.mockResolvedValue({ data: () => ({ count: 2 }) });
        h.getDocs.mockResolvedValue({ docs });

        await loadNotificationStats(setters);

        expect(h.logAuditViewByOrg).toHaveBeenCalledTimes(1);
        const [items, pick, base] = h.logAuditViewByOrg.mock.calls[0];
        expect(items).toBe(docs);
        expect(pick(docs[0])).toEqual({ orgId: 'org-a', subjectId: 'u-1' });
        // 형식이 어긋난 수신자는 정보주체로 넣지 않는다 (기관을 모르면 auditLog 가 플랫폼 로그로 보낸다)
        expect(pick(docs[1])).toEqual({ orgId: undefined, subjectId: null });
        expect(base).toMatchObject({ resource: 'notifications', screen: 'SuperAdminDashboard' });
        expect(setters.setNotifSummary).toHaveBeenCalled();
    });

    it('조회에 실패하면 남기지 않는다', async () => {
        h.getCountFromServer.mockRejectedValue(new Error('unavailable'));
        h.getDocs.mockResolvedValue({ docs: [] });

        await loadNotificationStats(setters);

        expect(h.logAuditViewByOrg).not.toHaveBeenCalled();
    });
});
