import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { User } from '../../types/user';
import type { RunWithRetry } from '../../hooks/employeeManager/types';

const mockGetClassMatchings = vi.fn();
const mockSaveClassMatchings = vi.fn();
vi.mock('../../lib/firestore/classMatchings', () => ({
    getClassMatchings: (...a: unknown[]) => mockGetClassMatchings(...a),
    saveClassMatchings: (...a: unknown[]) => mockSaveClassMatchings(...a),
}));
vi.mock('../../lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

import { useEmployeeHandover } from '../../hooks/employeeManager/useEmployeeHandover';

const user = (u: Partial<User> & { id: string }) => u as User;
const EMPLOYEES = [
    user({ id: 'leaver', name: '퇴사자', status: 'resigned' }),
    user({ id: 's1', name: '후임1' }),
    user({ id: 's2', name: '휴직자', status: 'on_leave' }),
];
const DISABLED = [user({ id: 'old', name: '예전직원', status: 'disabled' })];

const matching = (id: string, group: string, staffIds: string[]) => ({
    id, organizationId: 'org1', yearMonth: '2026-10', group, beneficiaryId: `b-${id}`, staffId: staffIds[0] ?? '', staffIds,
});

// runWithRetry 는 실패를 삼키는 래퍼다. 여기선 그대로 실행만 한다.
const runWithRetry = vi.fn(async (_key: string, fn: () => Promise<unknown>) => fn()) as unknown as RunWithRetry;
const showToast = vi.fn();

function mount(orgId: string | null = 'org1') {
    return renderHook(() => useEmployeeHandover({
        orgId, employees: EMPLOYEES, disabledEmployees: DISABLED, runWithRetry, showToast,
    }));
}

beforeEach(() => {
    vi.clearAllMocks();
    mockSaveClassMatchings.mockResolvedValue(undefined);
});

describe('useEmployeeHandover', () => {
    it('퇴사자가 담당하던 이번 달 반이 있으면 재배정 대상으로 연다 (반 없는 매칭은 제외)', async () => {
        mockGetClassMatchings.mockResolvedValue([
            matching('m1', 'A', ['leaver', 's1']),
            matching('m2', '', ['leaver']),
            matching('m3', 'B', ['s1']),
        ]);
        const { result } = mount();

        await act(async () => { await result.current.openHandoverIfAssigned('leaver', '퇴사자'); });

        expect(mockGetClassMatchings).toHaveBeenCalledWith('org1', expect.stringMatching(/^\d{4}-\d{2}$/));
        expect(result.current.handoverStaff).toEqual({ id: 'leaver', name: '퇴사자' });
        expect(result.current.handoverMatchings.map(m => m.id)).toEqual(['m1']);
        // 후보는 재직(active) 직원만 — 퇴사자 본인·휴직자 제외. 이름 해석용 전체는 비활성 포함.
        expect(result.current.handoverCandidates.map(e => e.id)).toEqual(['s1']);
        expect(result.current.handoverAllStaffs.map(e => e.id)).toEqual(['leaver', 's1', 's2', 'old']);
    });

    it('담당 반이 없으면 열지 않는다', async () => {
        mockGetClassMatchings.mockResolvedValue([matching('m3', 'B', ['s1'])]);
        const { result } = mount();
        await act(async () => { await result.current.openHandoverIfAssigned('leaver', '퇴사자'); });
        expect(result.current.handoverStaff).toBeNull();
    });

    it('조회가 실패해도 던지지 않는다 (퇴사 저장 흐름을 막지 않는다)', async () => {
        mockGetClassMatchings.mockRejectedValue(new Error('offline'));
        const { result } = mount();
        await act(async () => { await result.current.openHandoverIfAssigned('leaver', '퇴사자'); });
        expect(result.current.handoverStaff).toBeNull();
    });

    it('기관이 없으면 조회하지 않는다', async () => {
        const { result } = mount(null);
        await act(async () => { await result.current.openHandoverIfAssigned('leaver', '퇴사자'); });
        expect(mockGetClassMatchings).not.toHaveBeenCalled();
    });

    it('저장하면 선택한 반만 후임으로 바꾸고 모달을 닫는다', async () => {
        mockGetClassMatchings.mockResolvedValue([matching('m1', 'A', ['leaver']), matching('m2', 'B', ['leaver'])]);
        const { result } = mount();
        await act(async () => { await result.current.openHandoverIfAssigned('leaver', '퇴사자'); });

        await act(async () => { await result.current.handleHandoverSave({ A: ['s1'] }); });

        expect(mockSaveClassMatchings).toHaveBeenCalledWith('org1', [
            expect.objectContaining({ id: 'm1', staffIds: ['s1'], staffId: 's1' }),
        ]);
        expect(showToast).toHaveBeenCalledWith('담당 반이 재배정되었습니다.', 'success');
        expect(result.current.handoverStaff).toBeNull();
        expect(result.current.handoverMatchings).toEqual([]);
        expect(result.current.handoverSaving).toBe(false);
    });

    it('닫기는 대상과 매칭을 비운다', async () => {
        mockGetClassMatchings.mockResolvedValue([matching('m1', 'A', ['leaver'])]);
        const { result } = mount();
        await act(async () => { await result.current.openHandoverIfAssigned('leaver', '퇴사자'); });
        act(() => result.current.closeHandover());
        expect(result.current.handoverStaff).toBeNull();
        expect(result.current.handoverMatchings).toEqual([]);
    });
});
