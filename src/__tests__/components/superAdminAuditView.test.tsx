/**
 * superAdmin 운영 화면의 열람 접속기록 (ADR-0006 T2, 결정 29-B — 2026-10-17).
 *
 * 기관 카드(펼침 = 멤버·신청자 연락처, 증빙서류 사본)와 기관 신청 심사 카드(증빙서류 사본)가
 * **대상 기관**을 지정해 열람을 남기는지, 그리고 **실제로 펼치거나 연 때만** 남기는지를 고정한다.
 * 접힌 카드까지 남기면 기관 목록을 한 번 열 때마다 모든 기관 점검 화면에 거짓 열람이 쌓인다.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { organizationSchema } from '../../schemas/organization';
import type { Organization } from '../../types';

const h = vi.hoisted(() => ({ useAuditView: vi.fn() }));

vi.mock('../../hooks/useAuditView', () => ({ useAuditView: h.useAuditView }));
vi.mock('../../components/common/DocumentViewer', () => ({ default: () => <div data-testid="doc-viewer" /> }));

import OrgCard from '../../components/superAdmin/OrgCard';
import OrgAppCard from '../../components/superAdmin/OrgAppCard';

const org = organizationSchema.parse({
    id: 'org-b',
    name: '나눔복지관',
    status: 'approved',
    applicantUid: 'applicant-1',
    applicantName: '김신청',
    applicantEmail: 'apply@example.com',
    uniqueNumberImageUrl: 'https://example.com/cert.png',
}) as Organization;

const members = [
    { id: 'u-1', name: '박관리', email: 'a@example.com', role: 'admin' },
    { id: 'u-2', name: '이직원', email: 'b@example.com', role: 'employee' },
    { id: 'anon', name: '-', email: '' }, // 익명 계정은 화면에 안 보이므로 기록 대상도 아니다
];

const noop = vi.fn();

const renderOrgCard = (over: Partial<{ isExpanded: boolean; loadingMembers: boolean }> = {}) =>
    render(
        <OrgCard
            org={org}
            members={members}
            memberCount={2}
            isExpanded={over.isExpanded ?? true}
            changingRole={null}
            loadingMembers={over.loadingMembers ?? false}
            onToggle={noop}
            onDelete={noop}
            onEditOrg={vi.fn().mockResolvedValue(undefined)}
            onRoleChange={noop}
            onRemoveMember={noop}
            onRestoreUser={vi.fn().mockResolvedValue(undefined)}
        />,
    );

/** 마지막 렌더에서 resource 별로 넘어간 옵션 */
const lastCall = (resource: string) => {
    const calls = h.useAuditView.mock.calls.filter(([opts]) => opts.resource === resource);
    return calls[calls.length - 1]?.[0];
};

beforeEach(() => {
    h.useAuditView.mockReset();
});

describe('OrgCard — 기관 카드 열람 기록', () => {
    it('펼치면 그 기관 접속기록에 멤버·신청자 연락처 열람을 남긴다', () => {
        renderOrgCard();
        expect(lastCall('users')).toMatchObject({
            resource: 'users',
            screen: 'SuperAdminOrgDetail',
            orgId: 'org-b',
            enabled: true,
            subjectIds: ['u-1', 'u-2', 'applicant-1'],
        });
    });

    it('접힌 카드는 남기지 않는다', () => {
        renderOrgCard({ isExpanded: false });
        expect(lastCall('users')?.enabled).toBe(false);
        expect(lastCall('orgCertificates')?.enabled).toBe(false);
    });

    it('멤버를 불러오는 중에는 남기지 않는다 — 대상 집합이 비어 점검에 쓸모가 없다', () => {
        renderOrgCard({ loadingMembers: true });
        expect(lastCall('users')?.enabled).toBe(false);
    });

    it('증빙서류는 사본을 연 뒤에만 남긴다', () => {
        renderOrgCard();
        expect(lastCall('orgCertificates')?.enabled).toBe(false);

        fireEvent.click(screen.getByRole('button', { name: /증빙서류 보기/ }));

        expect(lastCall('orgCertificates')).toMatchObject({
            resource: 'orgCertificates',
            screen: 'SuperAdminOrgDetail',
            orgId: 'org-b',
            enabled: true,
        });
    });
});

describe('OrgAppCard — 기관 신청 심사의 증빙서류 열람 기록', () => {
    const renderAppCard = (selectedApp: string | null) =>
        render(
            <OrgAppCard
                app={{ ...org, status: 'pending' } as Organization}
                tab="pending"
                actionLoading={{}}
                selectedApp={selectedApp}
                onApprove={noop}
                onReject={noop}
                onDelete={noop}
                onMoveToPending={noop}
                onAiReanalyze={noop}
                onToggleImage={noop}
            />,
        );

    it('사본을 열면 그 기관 접속기록에 남긴다', () => {
        renderAppCard('org-b');
        expect(lastCall('orgCertificates')).toMatchObject({
            screen: 'SuperAdminOrgApplications',
            orgId: 'org-b',
            enabled: true,
        });
    });

    it('다른 신청의 사본이 열려 있거나 닫혀 있으면 남기지 않는다', () => {
        renderAppCard('other-org');
        expect(lastCall('orgCertificates')?.enabled).toBe(false);
        renderAppCard(null);
        expect(lastCall('orgCertificates')?.enabled).toBe(false);
    });
});
