/**
 * 직원 차단 후 **초대코드 재발급 안내**.
 *
 * ## 왜 필요한가
 *
 * 퇴사·비활성 처리는 반쪽짜리다. 그 사람의 계정은 잠기지만(claims 회수 + refresh token
 * 폐기 + Auth 계정 disable), **그가 아는 초대코드는 그대로 유효**하다 — 초대코드에는
 * 만료·회전 정책이 없다. 새 구글 계정으로 그 코드를 넣으면 다시 `employee` 가 되고,
 * `beneficiaries` 읽기 규칙은 소속만 보므로 이용자 전원의 민감정보를 읽는다.
 *
 * ## 이 파일이 지키는 것은 "두 경로 모두"다
 *
 * 차단이 일어나는 곳은 **두 군데**다 — 편집 폼의 재직 상태 변경, 목록의 비활성화 버튼.
 * 한쪽에만 안내를 걸면 다른 쪽으로 내보낸 직원에게는 아무 경고도 가지 않는다. 이 저장소는
 * 같은 종류의 누락을 이미 두 번 겪었다(레이트리밋·프롬프트 경계). 그래서 두 경로를 각각
 * 못 박는다.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const mockRegenerateInviteCode = vi.fn();
const mockGetOrganizationMembers = vi.fn();
const mockGetOrganization = vi.fn();
const mockUpdateUser = vi.fn();
const mockAddEmployeeStatusLog = vi.fn();
const mockCallWithTokenRefresh = vi.fn();
const mockConfirm = vi.fn();
const mockShowToast = vi.fn();

vi.mock('../../lib/firestore', () => ({
    getOrganizationMembers: (...a: unknown[]) => mockGetOrganizationMembers(...a),
    getOrganization: (...a: unknown[]) => mockGetOrganization(...a),
    regenerateInviteCode: (...a: unknown[]) => mockRegenerateInviteCode(...a),
    updateUser: (...a: unknown[]) => mockUpdateUser(...a),
    getPreRegistered: vi.fn().mockResolvedValue([]),
    addPreRegistered: vi.fn(),
    deletePreRegistered: vi.fn(),
    addEmployeeStatusLog: (...a: unknown[]) => mockAddEmployeeStatusLog(...a),
}));

vi.mock('../../lib/firestore/classMatchings', () => ({
    getClassMatchings: vi.fn().mockResolvedValue([]),
    saveClassMatchings: vi.fn(),
}));

vi.mock('../../lib/callable', () => ({
    callWithTokenRefresh: (...a: unknown[]) => mockCallWithTokenRefresh(...a),
}));

vi.mock('../../hooks/useAuth', () => ({
    useAuth: () => ({
        userData: { uid: 'admin-1', organizationId: 'org1', name: '김관리', email: 'admin@test.com', role: 'admin' },
    }),
}));

vi.mock('../../hooks/useAuditView', () => ({ useAuditView: () => ({ markViewed: vi.fn() }) }));
vi.mock('../../hooks/useToast', () => ({ useToast: () => ({ showToast: (...a: unknown[]) => mockShowToast(...a) }) }));
vi.mock('../../hooks/useConfirm', () => ({ useConfirm: () => ({ confirm: (...a: unknown[]) => mockConfirm(...a) }) }));
vi.mock('../../lib/sentry', () => ({ captureError: vi.fn() }));
vi.mock('../../lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock('firebase/firestore', () => ({ serverTimestamp: () => 'ts' }));

import useEmployeeManager from '../../hooks/useEmployeeManager';

const EMP = {
    id: 'emp-1',
    name: '박지원',
    email: 'employee@test.com',
    role: 'employee',
    status: 'active',
    organizationId: 'org1',
};

async function mountHook() {
    const view = renderHook(() => useEmployeeManager());
    await waitFor(() => expect(view.result.current.loading).toBe(false));
    return view;
}

beforeEach(() => {
    vi.clearAllMocks();
    mockGetOrganizationMembers.mockResolvedValue([{ ...EMP }]);
    mockGetOrganization.mockResolvedValue({
        id: 'org1', name: '테스트기관', inviteCode: 'OLDCOD', beneficiaryGroups: [],
    });
    mockUpdateUser.mockResolvedValue(undefined);
    mockAddEmployeeStatusLog.mockResolvedValue(undefined);
    mockCallWithTokenRefresh.mockResolvedValue(undefined);
    mockRegenerateInviteCode.mockResolvedValue({ inviteCode: 'NEWCOD', issuedAt: new Date() });
    // 기본은 모든 확인창에 '예'. 개별 테스트에서 필요한 것만 덮는다.
    mockConfirm.mockResolvedValue(true);
});

describe('편집 폼에서 퇴사 처리 — 초대코드 재발급 안내', () => {
    it('퇴사로 바꾸면 재발급을 묻고, 승낙하면 재발급한다', async () => {
        const { result } = await mountHook();

        act(() => result.current.handleEditEmployee({ ...EMP } as never));
        act(() => result.current.setEditForm((f: Record<string, unknown>) => ({ ...f, status: 'resigned' })));
        await act(async () => { await result.current.handleSaveEdit('emp-1'); });

        expect(mockConfirm).toHaveBeenCalledWith(
            expect.objectContaining({ title: '초대 코드를 재발급할까요?' }),
        );
        expect(mockRegenerateInviteCode).toHaveBeenCalledWith('org1');
    });

    it('안내 문구가 차단된 직원 이름과 "만료되지 않"는다는 사실을 함께 말한다', async () => {
        const { result } = await mountHook();

        act(() => result.current.handleEditEmployee({ ...EMP } as never));
        act(() => result.current.setEditForm((f: Record<string, unknown>) => ({ ...f, status: 'resigned' })));
        await act(async () => { await result.current.handleSaveEdit('emp-1'); });

        const opts = mockConfirm.mock.calls.at(-1)?.[0] as { message: string };
        expect(opts.message).toContain('박지원');
        expect(opts.message).toContain('만료되지 않');
        // 누르면 무엇이 깨지는지도 알려야 관리자가 판단할 수 있다.
        expect(opts.message).toContain('아직 가입하지 않은 직원');
    });

    it('거절하면 재발급하지 않는다 (자동 회전이 아니다)', async () => {
        const { result } = await mountHook();
        // 마지막 확인창(재발급)만 '아니오'
        mockConfirm.mockResolvedValue(false);

        act(() => result.current.handleEditEmployee({ ...EMP } as never));
        act(() => result.current.setEditForm((f: Record<string, unknown>) => ({ ...f, status: 'resigned' })));
        await act(async () => { await result.current.handleSaveEdit('emp-1'); });

        expect(mockRegenerateInviteCode).not.toHaveBeenCalled();
    });

    it('비활성(disabled)으로 바꿔도 똑같이 묻는다', async () => {
        const { result } = await mountHook();

        act(() => result.current.handleEditEmployee({ ...EMP } as never));
        act(() => result.current.setEditForm((f: Record<string, unknown>) => ({ ...f, status: 'disabled' })));
        await act(async () => { await result.current.handleSaveEdit('emp-1'); });

        expect(mockRegenerateInviteCode).toHaveBeenCalledWith('org1');
    });

    it('차단이 아닌 변경(휴직·이름 수정)에는 묻지 않는다', async () => {
        const { result } = await mountHook();

        act(() => result.current.handleEditEmployee({ ...EMP } as never));
        act(() => result.current.setEditForm((f: Record<string, unknown>) => ({ ...f, name: '박지원2' })));
        await act(async () => { await result.current.handleSaveEdit('emp-1'); });

        expect(mockRegenerateInviteCode).not.toHaveBeenCalled();
    });

    it('이미 퇴사한 직원을 다시 저장할 때는 묻지 않는다 (새로 차단된 전환만)', async () => {
        mockGetOrganizationMembers.mockResolvedValue([{ ...EMP, status: 'resigned' }]);
        const { result } = await mountHook();

        act(() => result.current.handleEditEmployee({ ...EMP, status: 'resigned' } as never));
        act(() => result.current.setEditForm((f: Record<string, unknown>) => ({ ...f, position: '팀장' })));
        await act(async () => { await result.current.handleSaveEdit('emp-1'); });

        expect(mockRegenerateInviteCode).not.toHaveBeenCalled();
    });

    /**
     * Gemini PR 리뷰(#310)가 잡은 결함. `runWithRetry` 는 실패를 잡아 undefined 를 돌려줄 뿐
     * 다시 던지지 않아서, 저장이 실패해도 아래로 흘러가 재발급을 묻고 있었다. 승낙하면
     * **차단되지 않은 직원을 두고 초대코드만 무효화**된다 — 그 사람은 계속 들어오고, 남은
     * 직원의 온보딩만 끊기는 최악의 조합이다. 목록 버튼 경로에는 이미 같은 가드가 있었는데
     * 편집 폼 경로에만 빠져 있었다.
     */
    it('상태 저장이 실패하면 묻지 않는다 (차단 안 된 채 코드만 무효화되는 것을 막는다)', async () => {
        const { result } = await mountHook();
        mockUpdateUser.mockRejectedValue(new Error('permission-denied'));

        act(() => result.current.handleEditEmployee({ ...EMP } as never));
        act(() => result.current.setEditForm((f: Record<string, unknown>) => ({ ...f, status: 'resigned' })));
        await act(async () => { await result.current.handleSaveEdit('emp-1'); });

        expect(mockRegenerateInviteCode).not.toHaveBeenCalled();
        expect(mockConfirm).not.toHaveBeenCalledWith(
            expect.objectContaining({ title: '초대 코드를 재발급할까요?' }),
        );
    });
});

describe('목록의 비활성화 버튼 — 같은 안내가 걸린다', () => {
    /**
     * 이 테스트가 이 파일의 핵심이다. 편집 폼에만 걸고 끝내면 이 버튼으로 내보낸 직원에게는
     * 아무 안내도 가지 않는다.
     */
    it('비활성화 버튼으로 차단해도 재발급을 묻는다', async () => {
        const { result } = await mountHook();

        await act(async () => { await result.current.handleDeleteEmployee({ ...EMP } as never); });

        expect(mockConfirm).toHaveBeenCalledWith(
            expect.objectContaining({ title: '초대 코드를 재발급할까요?' }),
        );
        expect(mockRegenerateInviteCode).toHaveBeenCalledWith('org1');
    });

    it('차단 자체가 실패하면 재발급을 묻지 않는다', async () => {
        const { result } = await mountHook();
        mockCallWithTokenRefresh.mockRejectedValue(new Error('network error'));

        await act(async () => { await result.current.handleDeleteEmployee({ ...EMP } as never); });

        // 아직 접근 가능한 사람은 그대로 두고 남은 직원의 온보딩만 끊는 꼴이 되면 안 된다.
        expect(mockRegenerateInviteCode).not.toHaveBeenCalled();
    });

    it('자기 자신은 차단할 수 없고, 따라서 묻지도 않는다', async () => {
        const { result } = await mountHook();

        await act(async () => {
            await result.current.handleDeleteEmployee({ ...EMP, id: 'admin-1' } as never);
        });

        expect(mockRegenerateInviteCode).not.toHaveBeenCalled();
    });
});
