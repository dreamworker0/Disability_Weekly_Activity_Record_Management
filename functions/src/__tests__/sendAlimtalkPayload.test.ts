/**
 * 알림톡 **페이로드**가 알리고 템플릿과 맞는지 잠그는 단위 테스트.
 *
 * `sendAlimtalk.test.ts` 는 "재시도하지 않는다"(중복 발송 방지)만 본다. 그런데 이 발송이
 * 실패하는 방식은 예외가 아니라 **조용한 불일치**다 — 알리고는 등록된 템플릿과 본문이
 * 한 글자라도 다르면 거부하고, 그 실패는 호출부의 try/catch 에 먹혀 로그만 남는다
 * (`add-alimtalk-template` 스킬: "템플릿 본문은 문자 단위로 일치해야 한다").
 *
 * 그래서 여기서는 프록시로 나가는 **요청 본문 자체**를 검사한다.
 *  - 템플릿 코드 (UH_3879 승인 / UJ_9012 반려)
 *  - 개행이 LF 인지 (CRLF 가 섞이면 템플릿 대조가 깨진다 — 이 파일의 존재 이유)
 *  - 수신번호에서 하이픈이 제거됐는지 (알리고는 숫자만 받는다)
 *  - 로그에 **평문 전화번호가 남지 않는지** (개인정보 — 프로젝트 Viewer 도 로그를 본다)
 *  - 환경변수·BOM 이 섞인 토큰을 만났을 때의 동작
 */
const mockFetchWithRetry = jest.fn();

jest.mock('../utils/fetchWithRetry', () => ({
    fetchWithRetry: (...args: unknown[]) => mockFetchWithRetry(...args),
}));

import { sendApprovalAlimtalk, sendRejectionAlimtalk } from '../utils/sendAlimtalk';

/** BOM(U+FEFF) — 소스에 리터럴로 박으면 도구를 거치며 유실되므로 코드포인트로만 쓴다. */
const BOM = String.fromCharCode(0xfeff);

const PHONE = '010-1234-5678';
const NAME = '홍길동';
const CENTER = '테스트기관';

/** 원래 값이 없던 env 는 delete 로 복원 — `env.X = undefined` 는 문자열 "undefined"가 된다 */
function restoreEnv(key: string, original: string | undefined): void {
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
}

/** 프록시로 나간 요청의 `aligo_params` 를 꺼낸다 */
function sentParams(): Record<string, string> {
    expect(mockFetchWithRetry).toHaveBeenCalledTimes(1);
    const [, options] = mockFetchWithRetry.mock.calls[0] as [string, { body: string }];
    return (JSON.parse(options.body) as { aligo_params: Record<string, string> }).aligo_params;
}

/** 프록시로 나간 요청의 헤더를 꺼낸다 */
function sentHeaders(): Record<string, string> {
    const [, options] = mockFetchWithRetry.mock.calls[0] as [string, { headers: Record<string, string> }];
    return options.headers;
}

describe('알림톡 페이로드', () => {
    const originalProxyUrl = process.env.ALIMTALK_PROXY_URL;
    const originalProxyToken = process.env.ALIMTALK_PROXY_TOKEN;

    beforeEach(() => {
        jest.clearAllMocks();
        process.env.ALIMTALK_PROXY_URL = 'https://proxy.test/alimtalk';
        process.env.ALIMTALK_PROXY_TOKEN = 'test-token';
        mockFetchWithRetry.mockResolvedValue({
            json: async () => ({ success: true, code: 0, message: 'ok' }),
        });
        jest.spyOn(console, 'log').mockImplementation(() => {});
        jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        jest.restoreAllMocks();
        restoreEnv('ALIMTALK_PROXY_URL', originalProxyUrl);
        restoreEnv('ALIMTALK_PROXY_TOKEN', originalProxyToken);
    });

    describe('템플릿 코드', () => {
        it('승인은 UH_3879 로 보낸다', async () => {
            await sendApprovalAlimtalk(PHONE, NAME, CENTER, 'INV123');
            expect(sentParams().tpl_code).toBe('UH_3879');
        });

        it('반려는 UJ_9012 로 보낸다', async () => {
            await sendRejectionAlimtalk(PHONE, NAME, CENTER, '2026.07.28', '서류 불일치');
            expect(sentParams().tpl_code).toBe('UJ_9012');
        });
    });

    describe('본문 개행은 LF 만 쓴다', () => {
        // CR 이 섞이면 알리고 템플릿 대조가 깨져 발송이 거부된다.
        // 이 파일의 헤더 주석이 "Node.js 의 \n 은 확실히 LF" 라고 주장하는 바로 그 지점이다.
        it.each([
            ['승인', () => sendApprovalAlimtalk(PHONE, NAME, CENTER, 'INV123')],
            ['반려', () => sendRejectionAlimtalk(PHONE, NAME, CENTER, '2026.07.28', '사유')],
        ])('%s 본문에 CR(\\r) 이 없다', async (_name, send) => {
            await send();
            const message = sentParams().message_1;
            expect(message).toContain('\n');
            expect(message).not.toContain('\r');
        });
    });

    describe('수신번호', () => {
        it('하이픈을 제거해 숫자만 보낸다', async () => {
            await sendApprovalAlimtalk(PHONE, NAME, CENTER, 'INV123');
            expect(sentParams().receiver_1).toBe('01012345678');
        });

        it('이미 숫자만이면 그대로 보낸다', async () => {
            await sendApprovalAlimtalk('01012345678', NAME, CENTER, 'INV123');
            expect(sentParams().receiver_1).toBe('01012345678');
        });
    });

    describe('로그에 개인정보를 남기지 않는다', () => {
        // Cloud Logging 은 프로젝트 Viewer 도 열람할 수 있다 — 평문 번호가 남으면 유출이다.
        it.each([
            ['승인', () => sendApprovalAlimtalk(PHONE, NAME, CENTER, 'INV123')],
            ['반려', () => sendRejectionAlimtalk(PHONE, NAME, CENTER, '2026.07.28', '사유')],
        ])('%s 발송 로그에 평문 전화번호가 없다', async (_name, send) => {
            await send();
            const logged = (console.log as jest.Mock).mock.calls.flat().join(' ');
            expect(logged).not.toContain('01012345678');
            expect(logged).not.toContain(PHONE);
            // 마스킹된 형태(010****78)로는 남는다 — 추적은 가능해야 한다.
            expect(logged).toContain('010****78');
        });
    });

    describe('프록시 환경변수', () => {
        it.each(['ALIMTALK_PROXY_URL', 'ALIMTALK_PROXY_TOKEN'])(
            '%s 가 없으면 발송을 시도하지 않고 실패로 수렴한다',
            async (key) => {
                delete process.env[key];
                const result = await sendApprovalAlimtalk(PHONE, NAME, CENTER, 'INV123');

                expect(result).toEqual({ success: false, message: '프록시 환경변수 미설정' });
                // 던지지 않는 것이 핵심이다 — 호출부(승인 흐름)가 이어서 진행해야 한다.
                expect(mockFetchWithRetry).not.toHaveBeenCalled();
            },
        );
    });

    describe('BOM 섞인 토큰', () => {
        // 실사례: Secret Manager 에 파일로 주입한 값 앞에 BOM 이 붙어 GEMINI_API_KEY 가
        // 무음 장애를 냈다(cleanSecret 주석). 알림톡 토큰도 같은 경로로 들어온다.
        it('BOM·앞뒤 공백을 걷어낸 값이 헤더로 나간다', async () => {
            process.env.ALIMTALK_PROXY_TOKEN = `${BOM}  real-token\n`;
            await sendApprovalAlimtalk(PHONE, NAME, CENTER, 'INV123');

            const token = sentHeaders()['X-API-Token'];
            expect(token).toBe('real-token');
            // BOM 이 남으면 undici 가 ByteString 변환에서 던진다.
            expect(token).not.toContain(BOM);
        });

        it('BOM 만 들어 있으면 빈 값이 되어 미설정으로 처리된다', async () => {
            process.env.ALIMTALK_PROXY_TOKEN = BOM;
            const result = await sendApprovalAlimtalk(PHONE, NAME, CENTER, 'INV123');

            expect(result.success).toBe(false);
            expect(mockFetchWithRetry).not.toHaveBeenCalled();
        });
    });

    describe('프록시 응답 해석', () => {
        it('success 가 아니면 code·message 를 담아 실패로 돌려준다', async () => {
            mockFetchWithRetry.mockResolvedValue({
                json: async () => ({ success: false, code: 999, message: '템플릿 불일치' }),
            });
            const result = await sendApprovalAlimtalk(PHONE, NAME, CENTER, 'INV123');
            expect(result).toEqual({ success: false, code: 999, message: '템플릿 불일치' });
        });

        it('타입이 어긋난 응답 필드는 버리고 success 만 불리언으로 판정한다', async () => {
            mockFetchWithRetry.mockResolvedValue({
                json: async () => ({ success: 1, code: '0', message: 42 }),
            });
            const result = await sendApprovalAlimtalk(PHONE, NAME, CENTER, 'INV123');
            expect(result).toEqual({ success: true, code: undefined, message: undefined });
        });
    });

    describe('본문 내용', () => {
        it('승인 본문에 초대코드와 서비스 링크가 함께 들어간다', async () => {
            await sendApprovalAlimtalk(PHONE, NAME, CENTER, 'INV123');
            const message = sentParams().message_1;

            expect(message).toContain('초대 코드 : INV123');
            expect(message).toContain('https://disability-record-app.web.app?code=INV123');
            expect(message).toContain(`${CENTER}에서 신청해주셔서 감사합니다.`);
        });

        it('수신자 이름·제목 필드도 함께 채운다', async () => {
            await sendApprovalAlimtalk(PHONE, NAME, CENTER, 'INV123');
            const params = sentParams();

            expect(params.recvname_1).toBe(NAME);
            expect(params.subject_1).toBe('장애인주간활동기록관리');
        });
    });
});
