/**
 * Sentry 데이터 수집 범위 회귀 테스트 (백엔드 짝: functions/src/__tests__/sentryDataCollection.test.ts).
 *
 * Sentry 11 은 dataCollection 을 비워 두면 사용자 IP·쿠키·요청/응답 본문을 기본으로 수집한다.
 * 누가 옵션을 "정리"하다 지우면 개인정보가 국외(Sentry)로 나가기 시작하므로 여기서 고정한다.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const init = vi.fn();
vi.mock('../../lib/sentryLazy', () => ({
    withSentry: (fn: (api: unknown) => void) => fn({ init, browserTracingIntegration: vi.fn() }),
}));

describe('initSentry — 수집 범위 제한', () => {
    beforeEach(() => {
        vi.resetModules();
        init.mockClear();
        vi.stubEnv('VITE_SENTRY_DSN', 'https://key@example.com/1');
    });

    it('init 에 수집 범위를 넘기고, 사용자 정보·쿠키·본문·DB 쿼리를 수집하지 않는다', async () => {
        const { initSentry, SENTRY_DATA_COLLECTION } = await import('../../lib/sentry');
        initSentry();

        expect(init).toHaveBeenCalledTimes(1);
        expect(init.mock.calls[0][0].dataCollection).toBe(SENTRY_DATA_COLLECTION);
        expect(SENTRY_DATA_COLLECTION).toMatchObject({
            userInfo: false,
            cookies: false,
            httpBodies: [],
            databaseQueryData: false,
        });
    });
});
