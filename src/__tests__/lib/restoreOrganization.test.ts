/**
 * 기관 복구 시 초대코드 재발급 (보안 점검 4번).
 * 복구된 기관은 멤버가 0명이라 첫 가입자가 admin 이 된다 — 옛 코드가 살아 있으면 그 코드를 아는
 * 퇴사자·외부인이 먼저 가입해 관리자가 된다. 재발급이 먼저, 실패하면 복구하지 않는다.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const order: string[] = [];
const mockCall = vi.fn();
const mockUpdateDoc = vi.fn();

vi.mock('../../lib/firebase', () => ({ db: {} }));
vi.mock('../../lib/sentry', () => ({ captureError: vi.fn() }));
vi.mock('../../lib/callable', () => ({
    callWithTokenRefresh: (...a: unknown[]) => { order.push('regenerate'); return mockCall(...a); },
}));
vi.mock('firebase/firestore', async (orig) => ({
    ...(await orig<typeof import('firebase/firestore')>()),
    doc: (_db: unknown, ...path: string[]) => path.join('/'),
    updateDoc: (...a: unknown[]) => { order.push('update'); return mockUpdateDoc(...a); },
}));

import { restoreOrganization } from '../../lib/firestore/organizations';

beforeEach(() => {
    order.length = 0;
    mockCall.mockReset().mockResolvedValue({ data: {} });
    mockUpdateDoc.mockReset().mockResolvedValue(undefined);
});

describe('restoreOrganization', () => {
    it('초대코드를 먼저 새로 발급한 뒤 복구한다', async () => {
        await restoreOrganization('org-1');

        expect(mockCall).toHaveBeenCalledWith('regenerateInviteCode', { orgId: 'org-1' });
        expect(order).toEqual(['regenerate', 'update']);
        expect(mockUpdateDoc).toHaveBeenCalledWith('organizations/org-1', expect.objectContaining({ status: 'approved' }));
    });

    it('재발급이 실패하면 복구하지 않는다 (옛 코드가 살아 있는 채로 복구되지 않게)', async () => {
        mockCall.mockRejectedValue(new Error('internal'));

        await expect(restoreOrganization('org-1')).rejects.toThrow('internal');
        expect(mockUpdateDoc).not.toHaveBeenCalled();
    });
});
