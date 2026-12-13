/**
 * 초대 링크 코드 보관 (보안 점검 18번) — 창을 닫으면 지워지는 sessionStorage 에만 둔다.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { clearPendingInviteCode, getPendingInviteCode, savePendingInviteCode } from '../../lib/pendingInviteCode';

beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
});

describe('pendingInviteCode', () => {
    it('정리한 코드를 sessionStorage 에 두고 localStorage 에는 남기지 않는다', () => {
        savePendingInviteCode(' ab c12 3x ');
        expect(sessionStorage.getItem('pendingInviteCode')).toBe('ABC123');
        expect(localStorage.getItem('pendingInviteCode')).toBeNull();
        expect(getPendingInviteCode()).toBe('ABC123');
    });

    it('예전 localStorage 값은 옮겨 담고 지운다', () => {
        localStorage.setItem('pendingInviteCode', 'zzz999');
        expect(getPendingInviteCode()).toBe('ZZZ999');
        expect(localStorage.getItem('pendingInviteCode')).toBeNull();
    });

    it('가입 후 지우면 두 저장소 모두에서 사라진다', () => {
        savePendingInviteCode('ABC123');
        localStorage.setItem('pendingInviteCode', 'OLD111');
        clearPendingInviteCode();
        expect(getPendingInviteCode()).toBe('');
        expect(localStorage.getItem('pendingInviteCode')).toBeNull();
    });
});
