import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const mockUpdateUser = vi.fn().mockResolvedValue(undefined);
let mockUserData: Record<string, unknown> | null = null;

vi.mock('../../hooks/useAuth', () => ({
    useAuth: () => ({ userData: mockUserData }),
}));
vi.mock('../../lib/firestore/users', () => ({
    updateUser: (...args: unknown[]) => mockUpdateUser(...args),
}));
vi.mock('../../lib/releaseNotesMeta', () => ({ LATEST_RELEASE_DATE: '2026-08-10' }));
vi.mock('../../lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { useNewReleaseNotice } from '../../hooks/useNewReleaseNotice';

describe('useNewReleaseNotice', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockUpdateUser.mockResolvedValue(undefined);
        mockUserData = null;
    });

    it('마지막 확인 날짜가 최신보다 과거면 배지를 띄운다', () => {
        mockUserData = { id: 'u1', lastSeenReleaseDate: '2026-08-09' };
        const { result } = renderHook(() => useNewReleaseNotice());
        expect(result.current.hasUnseen).toBe(true);
    });

    it('최신 날짜를 이미 확인했으면 띄우지 않는다', () => {
        mockUserData = { id: 'u1', lastSeenReleaseDate: '2026-08-10' };
        const { result } = renderHook(() => useNewReleaseNotice());
        expect(result.current.hasUnseen).toBe(false);
    });

    it('확인 기록이 없으면 띄운다', () => {
        mockUserData = { id: 'u1' };
        const { result } = renderHook(() => useNewReleaseNotice());
        expect(result.current.hasUnseen).toBe(true);
    });

    it('로그인 전(userData 없음)에는 띄우지 않는다', () => {
        mockUserData = null;
        const { result } = renderHook(() => useNewReleaseNotice());
        expect(result.current.hasUnseen).toBe(false);
    });

    it('markSeen 은 최신 날짜를 계정에 저장하고 배지를 즉시 끈다', async () => {
        mockUserData = { id: 'u1', lastSeenReleaseDate: '2026-08-09' };
        const { result } = renderHook(() => useNewReleaseNotice());

        await act(async () => { await result.current.markSeen(); });

        expect(mockUpdateUser).toHaveBeenCalledWith('u1', { lastSeenReleaseDate: '2026-08-10' });
        // userData 는 onSnapshot 으로 한 박자 늦게 오므로 로컬 상태로 먼저 끈다
        expect(result.current.hasUnseen).toBe(false);
    });

    it('이미 최신이면 저장을 다시 하지 않는다', async () => {
        mockUserData = { id: 'u1', lastSeenReleaseDate: '2026-08-10' };
        const { result } = renderHook(() => useNewReleaseNotice());

        await act(async () => { await result.current.markSeen(); });

        expect(mockUpdateUser).not.toHaveBeenCalled();
    });

    it('저장에 실패해도 예외를 밖으로 던지지 않는다', async () => {
        mockUserData = { id: 'u1', lastSeenReleaseDate: '2026-08-09' };
        mockUpdateUser.mockRejectedValue(new Error('permission-denied'));
        const { result } = renderHook(() => useNewReleaseNotice());

        await act(async () => { await expect(result.current.markSeen()).resolves.toBeUndefined(); });
        await waitFor(() => expect(result.current.hasUnseen).toBe(false));
    });
});
