/**
 * sendAlimtalk — 발송 재시도 금지 회귀 가드
 *
 * 알림톡 발송 POST는 비멱등이라 재시도하면 사용자에게 중복 발송된다.
 * 2026-05 리팩터 커밋(ef4ea5f)이 retries: 3 을 유입시킨 전례가 있어,
 * 두 발송 함수가 fetchWithRetry 를 반드시 retries: 0 으로 부르는지 고정한다.
 * (.agent/rules/cloud-functions.md §7 주의사항 5)
 */
const mockFetchWithRetry = jest.fn();

jest.mock('../utils/fetchWithRetry', () => ({
    fetchWithRetry: (...args: unknown[]) => mockFetchWithRetry(...args),
}));

import { sendApprovalAlimtalk, sendReminderAlimtalk } from '../utils/sendAlimtalk';

/** 원래 값이 없던 env 는 delete 로 복원 — `env.X = undefined` 는 문자열 "undefined"가 된다 */
function restoreEnv(key: string, original: string | undefined): void {
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
}

describe('sendAlimtalk 재시도 금지 (중복 발송 방지)', () => {
    let originalProxyUrl: string | undefined;
    let originalProxyToken: string | undefined;

    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'log').mockImplementation();
        jest.spyOn(console, 'error').mockImplementation();
        mockFetchWithRetry.mockResolvedValue({
            json: async () => ({ success: true }),
        });
        // 같은 jest 워커에서 다른 테스트 파일이 이어 돌므로, 기존 env 를 백업 후 복원한다
        originalProxyUrl = process.env.ALIMTALK_PROXY_URL;
        originalProxyToken = process.env.ALIMTALK_PROXY_TOKEN;
        process.env.ALIMTALK_PROXY_URL = 'https://proxy.test/send.php';
        process.env.ALIMTALK_PROXY_TOKEN = 'test-token';
    });

    afterEach(() => {
        jest.restoreAllMocks();
        restoreEnv('ALIMTALK_PROXY_URL', originalProxyUrl);
        restoreEnv('ALIMTALK_PROXY_TOKEN', originalProxyToken);
    });

    it.each([
        ['sendApprovalAlimtalk', sendApprovalAlimtalk],
        ['sendReminderAlimtalk', sendReminderAlimtalk],
    ])('%s 은 retries: 0 으로 정확히 1회만 발송한다', async (_name, send) => {
        const result = await send('010-1234-5678', '홍길동', '테스트기관', 'INV123');

        expect(result.success).toBe(true);
        expect(mockFetchWithRetry).toHaveBeenCalledTimes(1);
        const opts = mockFetchWithRetry.mock.calls[0][1] as { retries?: number; method?: string };
        expect(opts.method).toBe('POST');
        expect(opts.retries).toBe(0);
    });

    it('프록시 예외 시 재던지지 않고 { success: false } 로 수렴한다 (호출측 폴백 유지)', async () => {
        mockFetchWithRetry.mockRejectedValue(new Error('timeout'));

        const result = await sendApprovalAlimtalk('01012345678', '홍길동', '테스트기관', 'INV123');

        expect(result.success).toBe(false);
        expect(mockFetchWithRetry).toHaveBeenCalledTimes(1);
    });
});
