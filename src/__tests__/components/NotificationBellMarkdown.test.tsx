import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import NotificationBell from '../../components/common/NotificationBell';
import type { Notification } from '../../types/notification';

/**
 * 알림함 안의 건의 답변(feedback_reply) — 운영자가 마크다운으로 쓴 답변을 서식대로 보여 주고,
 * 답변 속 링크를 눌러도 알림 카드 클릭(읽음 처리)으로 번지지 않아야 한다.
 */
const mockMarkRead = vi.fn().mockResolvedValue(undefined);
let mockAll: Notification[] = [];

// user 는 렌더마다 같은 객체여야 한다 — 새 객체면 구독 effect([user])가 매번 다시 돌아 무한 렌더가 된다
const mockUser = { uid: 'u1' };
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: mockUser }) }));
vi.mock('../../lib/firestore', () => ({
    subscribeNotifications: (_uid: string, cb: (n: Notification[]) => void) => { cb([]); return () => {}; },
    markNotificationRead: (...a: unknown[]) => mockMarkRead(...a),
    getNotifications: async () => mockAll,
    deleteNotification: vi.fn(),
}));

const notif = (p: Partial<Notification>): Notification => ({
    id: 'n1', targetUid: 'u1', title: '의견에 답변이 도착했습니다', message: '', read: false, ...p,
});

async function openBell() {
    fireEvent.click(screen.getByRole('button', { name: /^알림/ }));
    await waitFor(() => expect(screen.queryByText('알림이 없습니다')).toBeNull());
}

beforeEach(() => {
    mockMarkRead.mockClear();
});

describe('NotificationBell — 건의 답변 마크다운', () => {
    it('답변 알림은 서식대로 그린다', async () => {
        mockAll = [notif({ type: 'feedback_reply', message: '**반영했습니다**\n- 다음 업데이트에 적용' })];
        render(<NotificationBell />);
        await openBell();
        expect(await screen.findByText('반영했습니다')).toHaveProperty('tagName', 'STRONG');
        expect(screen.getByText('다음 업데이트에 적용').tagName).toBe('LI');
    });

    it('답변 속 링크는 새 창 링크로 그린다(카드 클릭 전파 차단은 MarkdownText 테스트가 고정)', async () => {
        mockAll = [notif({ type: 'feedback_reply', message: '[도움말](https://example.com/faq) 참고' })];
        render(<NotificationBell />);
        await openBell();
        const link = await screen.findByRole('link', { name: '도움말' });
        expect(link).toHaveAttribute('href', 'https://example.com/faq');
        expect(link).toHaveAttribute('target', '_blank');
        mockMarkRead.mockClear();
        fireEvent.click(link);
        expect(mockMarkRead).not.toHaveBeenCalled();
    });

    it('다른 알림(공지 등)은 예전처럼 서식 없이 보인다', async () => {
        mockAll = [notif({ type: 'admin_notice', title: '공지', message: '**별표** 그대로' })];
        render(<NotificationBell />);
        await openBell();
        expect(await screen.findByText('**별표** 그대로')).toBeInTheDocument();
    });
});
