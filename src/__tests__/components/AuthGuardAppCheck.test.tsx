/**
 * AuthGuard — App Check 차단 상태에서 사용자 정보가 비어 있을 때의 분기.
 *
 * 2026-10-05 실사례(Sentry 91de4c6a): 브라우저가 App Check 토큰을 못 받아 사용자 문서를 읽지
 * 못했는데, AuthGuard 는 이를 "기관 미소속(신규가입)"으로 해석해 **이미 소속된 직원**을
 * /invite 로 보냈고, 초대코드 화면이 저장된 코드로 가입을 자동 시도했다.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const authState: { user: object | null; userData: object | null; isSuperAdmin: boolean; orgDeleted: boolean } = {
    user: { uid: 'u1' }, userData: null, isSuperAdmin: false, orgDeleted: false,
};
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => authState }));
vi.mock('@/lib/firestore/users', () => ({ updateUser: vi.fn() }));
vi.mock('@/lib/auth', () => ({ logout: vi.fn() }));
vi.mock('@/lib/auditSession', () => ({ recordAccessDenied: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { AuthGuard } from '@/components/auth/AuthGuard';
import { reportAppCheckFailure, __resetAppCheckStatusForTest } from '@/lib/appCheckStatus';

function renderGuarded() {
    return render(
        <MemoryRouter initialEntries={['/employee']}>
            <Routes>
                <Route
                    path="/employee"
                    element={<AuthGuard requireAuth requireOrgSetup allowedRoles={['admin', 'employee']}><div>직원 화면</div></AuthGuard>}
                />
                <Route path="/invite" element={<div>초대코드 화면</div>} />
            </Routes>
        </MemoryRouter>,
    );
}

describe('AuthGuard — App Check 차단', () => {
    beforeEach(() => {
        __resetAppCheckStatusForTest();
        authState.user = { uid: 'u1' };
        authState.userData = null;
    });

    it('사용자 정보를 못 읽은 원인이 App Check 차단이면 /invite 대신 원인 안내 화면을 보여 준다', () => {
        reportAppCheckFailure('appCheck/fetch-status-error');

        renderGuarded();

        expect(screen.getByRole('alert')).toHaveTextContent('보안 확인을 완료하지 못했습니다');
        expect(screen.queryByText('초대코드 화면')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: '페이지를 새로고침해 다시 시도' })).toBeInTheDocument();
    });

    it('차단이 아니면 종전대로 신규가입으로 보고 /invite 로 보낸다', () => {
        renderGuarded();

        expect(screen.getByText('초대코드 화면')).toBeInTheDocument();
    });

    it('사용자 정보가 있으면 차단 상태라도 화면을 막지 않는다 — 배너가 따로 알린다', () => {
        reportAppCheckFailure('appCheck/fetch-status-error');
        authState.userData = { id: 'u1', role: 'employee', organizationId: 'org-1', status: 'active' };

        renderGuarded();

        expect(screen.getByText('직원 화면')).toBeInTheDocument();
    });
});
