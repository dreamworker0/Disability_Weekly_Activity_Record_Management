import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import SuperAdminLayout from '../../components/superAdmin/SuperAdminLayout';

vi.mock('../../hooks/useAuth', () => ({
    useAuth: () => ({ user: { email: 'admin@example.com' } }),
}));

vi.mock('../../hooks/useTheme', () => ({
    useTheme: () => ({ isDark: false, toggleTheme: vi.fn() }),
}));

vi.mock('../../lib/auth', () => ({
    logout: vi.fn(),
}));

vi.mock('../../lib/firestore/organizations', () => ({
    getApprovedOrganizations: vi.fn(() => new Promise(() => {})),
    getPendingOrganizationsCount: vi.fn(() => new Promise(() => {})),
    getApprovedOrganizationsCount: vi.fn(() => new Promise(() => {})),
}));

vi.mock('../../lib/firestore/users', () => ({
    getOrgMemberCounts: vi.fn(() => new Promise(() => {})),
}));

vi.mock('../../lib/firestore/feedbacks', () => ({
    getUnreadFeedbacksCount: vi.fn(() => new Promise(() => {})),
}));

vi.mock('../../lib/firestore/superAdmin', () => ({
    getSuperAdminsCount: vi.fn(() => new Promise(() => {})),
}));

vi.mock('../../lib/lazyWithRetry', () => ({
    lazyWithRetry: () => () => null,
}));

describe('SuperAdminLayout brand heading', () => {
    it('주간활동 서비스명을 표시하고 일반 시스템 관리자 문구는 표시하지 않는다', () => {
        render(
            <MemoryRouter initialEntries={['/dashboard']}>
                <SuperAdminLayout />
            </MemoryRouter>,
        );

        expect(screen.getByText('장애인 주간활동')).toBeInTheDocument();
        expect(screen.queryByText('시스템 관리자')).not.toBeInTheDocument();
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
    });
});
