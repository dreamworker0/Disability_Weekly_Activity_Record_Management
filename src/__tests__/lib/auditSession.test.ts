import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 세션 접속기록(로그인·로그아웃·접속 거부) 클라이언트.
 *
 * 검증의 초점은 두 가지다.
 *  1. **법정 기록을 일시적 실패로 잃지 않는가** — 콜드 스타트로 첫 호출이 서버에 닿지
 *     못하는 일이 실제로 있었다(2026-08-02). 한 번은 다시 시도해야 한다.
 *  2. **실패 보고가 알람을 오염시키지 않는가** — 성공한 기록에 error 알람이 울리면
 *     정작 "기록이 계속 실패한다"는 신호가 묻힌다.
 */

const h = vi.hoisted(() => ({
    callable: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
}));

vi.mock('firebase/functions', () => ({
    getFunctions: () => ({}),
    httpsCallable: () => h.callable,
}));

vi.mock('../../lib/logger', () => ({
    logger: { warn: h.warn, error: h.error, info: vi.fn() },
}));

import {
    __resetAuditSessionForTests,
    currentAuditSessionId,
    endAuditSession,
    recordAccessDenied,
    startAuditSession,
} from '../../lib/auditSession';

/** 콜러블 SDK 는 서버에 닿지 못한 실패를 'internal' 로 보고한다 */
const transient = () => Object.assign(new Error('internal'), { code: 'functions/internal' });
const permanent = () => Object.assign(new Error('denied'), { code: 'functions/permission-denied' });
const ok = (sessionId: string) => ({ data: { sessionId } });

beforeEach(() => {
    vi.useFakeTimers();
    h.callable.mockReset();
    h.warn.mockReset();
    h.error.mockReset();
    sessionStorage.clear();
    __resetAuditSessionForTests();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('startAuditSession — 로그인 기록', () => {
    it('성공하면 세션 ID 를 보관한다 (이후 열람 로그가 IP 를 조인하는 키)', async () => {
        h.callable.mockResolvedValueOnce(ok('sess-1'));

        await startAuditSession();

        expect(currentAuditSessionId()).toBe('sess-1');
        expect(h.callable).toHaveBeenCalledTimes(1);
    });

    it('첫 호출이 서버에 닿지 못하면 한 번 다시 시도한다 — 법정 기록을 잃지 않는다', async () => {
        h.callable.mockRejectedValueOnce(transient()).mockResolvedValueOnce(ok('sess-2'));

        const pending = startAuditSession();
        await vi.advanceTimersByTimeAsync(2000);
        await pending;

        expect(h.callable).toHaveBeenCalledTimes(2);
        expect(currentAuditSessionId()).toBe('sess-2');
    });

    it('재시도로 성공했으면 아무 것도 보고하지 않는다 — 성공에 알람이 울리면 안 된다', async () => {
        h.callable.mockRejectedValueOnce(transient()).mockResolvedValueOnce(ok('sess-3'));

        const pending = startAuditSession();
        await vi.advanceTimersByTimeAsync(2000);
        await pending;

        expect(h.warn).not.toHaveBeenCalled();
        expect(h.error).not.toHaveBeenCalled();
    });

    it('권한 오류는 다시 시도하지 않는다 — 같은 결과가 나온다', async () => {
        h.callable.mockRejectedValue(permanent());

        await startAuditSession();

        expect(h.callable).toHaveBeenCalledTimes(1);
    });

    it('두 번 다 실패하면 warning 으로만 남긴다 (error 알람 금지)', async () => {
        h.callable.mockRejectedValue(transient());

        const pending = startAuditSession();
        await vi.advanceTimersByTimeAsync(2000);
        await pending;

        expect(h.error).not.toHaveBeenCalled();
        expect(h.warn).toHaveBeenCalledTimes(1);
        // 진단에 필요한 최소 정보는 남긴다
        expect(h.warn.mock.calls[0][0]).toContain('functions/internal');
    });

    it('실패해도 예외를 밖으로 내보내지 않는다 — 로그인 흐름을 막으면 안 된다', async () => {
        h.callable.mockRejectedValue(permanent());
        await expect(startAuditSession()).resolves.toBeUndefined();
    });

    it('이미 이 탭에서 기록했으면 다시 호출하지 않는다', async () => {
        h.callable.mockResolvedValueOnce(ok('sess-4'));
        await startAuditSession();
        h.callable.mockClear();

        await startAuditSession();

        expect(h.callable).not.toHaveBeenCalled();
    });
});

describe('endAuditSession — 로그아웃 기록', () => {
    it('보관해 둔 세션 ID 를 넘겨 로그인 기록과 이어 붙인다', async () => {
        h.callable.mockResolvedValueOnce(ok('sess-5'));
        await startAuditSession();
        h.callable.mockClear().mockResolvedValueOnce({ data: { sessionId: 'sess-5' } });

        await endAuditSession();

        expect(h.callable).toHaveBeenCalledWith(
            expect.objectContaining({ action: 'logout', sessionId: 'sess-5' }),
        );
    });

    it('실패해도 재시도하지 않는다 — 재시도 대기가 곧 로그아웃 지연이 된다', async () => {
        h.callable.mockRejectedValue(transient());

        await endAuditSession();

        expect(h.callable).toHaveBeenCalledTimes(1);
        expect(h.warn).toHaveBeenCalledTimes(1);
    });

    it('기록에 실패해도 세션 ID 는 비운다 — 남겨 두면 다음 로그인이 기록을 건너뛴다', async () => {
        h.callable.mockResolvedValueOnce(ok('sess-6'));
        await startAuditSession();
        h.callable.mockRejectedValue(transient());

        await endAuditSession();

        expect(currentAuditSessionId()).toBeNull();
    });
});

describe('recordAccessDenied — 서비스가 막은 접속', () => {
    it('사유 코드와 함께 남긴다', async () => {
        h.callable.mockResolvedValueOnce({ data: {} });

        await recordAccessDenied('inactive');

        expect(h.callable).toHaveBeenCalledWith(
            expect.objectContaining({ action: 'loginDenied', denyReason: 'inactive' }),
        );
    });

    it('같은 사유를 화면 재렌더마다 다시 남기지 않는다', async () => {
        h.callable.mockResolvedValue({ data: {} });

        await recordAccessDenied('pending');
        await recordAccessDenied('pending');

        expect(h.callable).toHaveBeenCalledTimes(1);
    });

    it('사유가 다르면 각각 남긴다', async () => {
        h.callable.mockResolvedValue({ data: {} });

        await recordAccessDenied('pending');
        await recordAccessDenied('orgDeleted');

        expect(h.callable).toHaveBeenCalledTimes(2);
    });

    it('실패는 warning 으로만 남긴다', async () => {
        h.callable.mockRejectedValue(transient());

        await recordAccessDenied('orgDeleted');

        expect(h.error).not.toHaveBeenCalled();
        expect(h.warn).toHaveBeenCalledTimes(1);
    });
});
