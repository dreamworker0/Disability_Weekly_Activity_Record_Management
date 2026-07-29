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

import { sendApprovalAlimtalk, sendReminderAlimtalk, sendRejectionAlimtalk } from '../utils/sendAlimtalk';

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
        ['sendApprovalAlimtalk', () => sendApprovalAlimtalk('010-1234-5678', '홍길동', '테스트기관', 'INV123')],
        ['sendReminderAlimtalk', () => sendReminderAlimtalk('010-1234-5678', '홍길동', '테스트기관', 'INV123')],
        ['sendRejectionAlimtalk', () => sendRejectionAlimtalk('010-1234-5678', '홍길동', '테스트기관', '2026.07.28', '서류 불일치')],
    ])('%s 은 retries: 0 으로 정확히 1회만 발송한다', async (_name, send) => {
        const result = await send();

        expect(result.success).toBe(true);
        expect(mockFetchWithRetry).toHaveBeenCalledTimes(1);
        const opts = mockFetchWithRetry.mock.calls[0][1] as { retries?: number; method?: string };
        expect(opts.method).toBe('POST');
        expect(opts.retries).toBe(0);
    });

    // 알리고 등록 템플릿과 글자 단위로 일치해야 발송이 통과한다 — 본문·강조표기 문구를 고정한다.
    it('sendRejectionAlimtalk 은 UJ_9012 템플릿 형식대로 본문을 구성한다', async () => {
        await sendRejectionAlimtalk('010-1234-5678', '이예림', '화성시아르딤복지관', '2026.07.28', '서류상 기관명 불일치');

        const body = JSON.parse((mockFetchWithRetry.mock.calls[0][1] as { body: string }).body);
        const p = body.aligo_params as Record<string, string>;

        expect(p.tpl_code).toBe('UJ_9012');
        expect(p.receiver_1).toBe('01012345678'); // 하이픈 제거
        expect(p.subject_1).toBe('장애인 주간활동 기록관리');
        expect(p.emtitle_1).toBe('기관 신청 결과 안내');
        expect(p.message_1).toBe(
            '안녕하세요, 이예림님.\n' +
            '장애인 주간활동기록관리 프로그램에 신청하신 기관 등록이 아래와 같은 사유로 반려되었습니다.\n' +
            '내용을 확인하신 후 정보를 수정하여 다시 신청해 주시기 바랍니다.\n' +
            '■ 신청 기관: 화성시아르딤복지관\n' +
            '■ 신청 일자: 2026.07.28\n' +
            '■ 반려 사유:\n' +
            '서류상 기관명 불일치'
        );
        // 템플릿에 버튼이 없으므로 button_1 을 보내면 알리고가 거부한다
        expect(p.button_1).toBeUndefined();
    });

    it('프록시 예외 시 재던지지 않고 { success: false } 로 수렴한다 (호출측 폴백 유지)', async () => {
        mockFetchWithRetry.mockRejectedValue(new Error('timeout'));

        const result = await sendApprovalAlimtalk('01012345678', '홍길동', '테스트기관', 'INV123');

        expect(result.success).toBe(false);
        expect(mockFetchWithRetry).toHaveBeenCalledTimes(1);
    });
});
