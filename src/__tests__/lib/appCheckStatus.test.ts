/**
 * appCheckStatus — App Check 토큰 발급 차단 상태 저장소.
 *
 * 2026-10-05 실사례(Sentry 91de4c6a): 로그인은 정상인데 브라우저가 App Check 토큰을 못 받아
 * 모든 요청이 거부됐고, 화면은 이를 "기관 미소속"으로 오해했다. 화면·복구 경로가 이 값으로
 * 원인을 구분하므로, 판정이 어긋나면 조용히 예전 오동작으로 돌아간다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    reportAppCheckFailure,
    reportAppCheckSuccess,
    isAppCheckBlocked,
    getAppCheckFailureCode,
    subscribeAppCheckStatus,
    __resetAppCheckStatusForTest,
} from '@/lib/appCheckStatus';

describe('appCheckStatus', () => {
    beforeEach(() => {
        __resetAppCheckStatusForTest();
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('발급 실패면 차단 상태가 되고, 처음 바뀔 때만 true 를 돌려준다', () => {
        expect(isAppCheckBlocked()).toBe(false);

        expect(reportAppCheckFailure('appCheck/fetch-status-error')).toBe(true);
        // throttle 로 실패가 반복돼도 보고는 한 번만 해야 한다
        expect(reportAppCheckFailure('appCheck/throttled')).toBe(false);

        expect(isAppCheckBlocked()).toBe(true);
        expect(getAppCheckFailureCode()).toBe('appCheck/throttled');
    });

    it('이후 발급이 성공하면 풀린다', () => {
        reportAppCheckFailure('appCheck/fetch-status-error');
        reportAppCheckSuccess();

        expect(isAppCheckBlocked()).toBe(false);
        expect(getAppCheckFailureCode()).toBeNull();
    });

    it('오프라인에서의 실패는 차단으로 보지 않는다 — 연결 문제는 OfflineBanner 몫이다', () => {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

        expect(reportAppCheckFailure('appCheck/fetch-network-error')).toBe(false);
        expect(isAppCheckBlocked()).toBe(false);
    });

    it('상태가 바뀔 때만 구독자에게 알린다', () => {
        const listener = vi.fn();
        const unsubscribe = subscribeAppCheckStatus(listener);

        reportAppCheckSuccess();                       // 이미 정상 — 알림 없음
        reportAppCheckFailure('appCheck/fetch-status-error');
        reportAppCheckFailure('appCheck/throttled');   // 이미 차단 — 알림 없음
        reportAppCheckSuccess();

        expect(listener).toHaveBeenCalledTimes(2);

        unsubscribe();
        reportAppCheckFailure('appCheck/fetch-status-error');
        expect(listener).toHaveBeenCalledTimes(2);
    });
});
