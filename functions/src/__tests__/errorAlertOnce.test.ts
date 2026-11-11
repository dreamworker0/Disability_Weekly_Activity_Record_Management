/**
 * 오류 알림은 오류 하나에 Discord 한 번.
 *
 * `log("ERROR")` 는 Sentry 로 보내려고 `captureError` 를 부르고, 직후 자기가 Discord 를 보낸다.
 * 그런데 `captureError` 도 안에서 Discord 를 병행 발송해서, Sentry 가 켜진 운영 환경에서는 같은
 * 오류가 Discord 에 **두 번** 왔다. 반대로 `captureError` 를 직접 부르는 곳(자동 승인 등)은 그
 * 병행 발송에 기대므로 없애면 안 된다. 그래서 못 박는 것:
 *  - log("ERROR") → Sentry 1회 + Discord 1회
 *  - captureError 직접 호출 → Sentry 1회 + Discord 1회 (기존 동작 유지)
 *  - Sentry 가 없어도 log("ERROR") 의 Discord 는 나간다
 */
const mockDiscord = jest.fn().mockResolvedValue(undefined);
const mockCaptureException = jest.fn();

jest.mock("../utils/discord", () => ({ sendDiscordAlert: (...a: unknown[]) => mockDiscord(...a) }));
jest.mock("@sentry/node", () => ({
    init: jest.fn(),
    captureException: (...a: unknown[]) => mockCaptureException(...a),
    captureMessage: jest.fn(),
    flush: jest.fn().mockResolvedValue(true),
}), { virtual: true });

type Modules = {
    log: typeof import("../utils/helpers").log;
    captureError: typeof import("../utils/sentry").captureError;
};

/** 환경변수(DSN·NODE_ENV)는 모듈 로드 시점에 읽히므로 매번 격리해 새로 불러온다 */
function load(env: { dsn?: string; nodeEnv: string }): Modules {
    const saved = { dsn: process.env.SENTRY_DSN_FUNCTIONS, nodeEnv: process.env.NODE_ENV };
    if (env.dsn) process.env.SENTRY_DSN_FUNCTIONS = env.dsn;
    else delete process.env.SENTRY_DSN_FUNCTIONS;
    process.env.NODE_ENV = env.nodeEnv;
    let mods!: Modules;
    jest.isolateModules(() => {
        mods = {
            log: jest.requireActual("../utils/helpers").log,
            captureError: jest.requireActual("../utils/sentry").captureError,
        };
    });
    if (saved.dsn === undefined) delete process.env.SENTRY_DSN_FUNCTIONS;
    else process.env.SENTRY_DSN_FUNCTIONS = saved.dsn;
    process.env.NODE_ENV = saved.nodeEnv;
    return mods;
}

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "error").mockImplementation(() => {});
});

describe("오류 알림 중복 방지", () => {
    it("Sentry 가 켜진 운영 환경: log(ERROR) 는 Sentry 1회 + Discord 1회", () => {
        const { log } = load({ dsn: "https://key@sentry.example/1", nodeEnv: "production" });
        log("ERROR", "someFunction", "무언가 실패", { orgId: "org-1" });
        expect(mockCaptureException).toHaveBeenCalledTimes(1);
        expect(mockDiscord).toHaveBeenCalledTimes(1);
    });

    it("captureError 를 직접 부르면 Discord 병행 발송은 그대로 나간다 (자동 승인 등)", () => {
        const { captureError } = load({ dsn: "https://key@sentry.example/1", nodeEnv: "production" });
        captureError(new Error("직접 보고"), { context: "autoApproveOrgApplication" });
        expect(mockCaptureException).toHaveBeenCalledTimes(1);
        expect(mockDiscord).toHaveBeenCalledTimes(1);
    });

    it("Sentry 가 없어도 log(ERROR) 의 Discord 는 나간다", () => {
        const { log } = load({ nodeEnv: "production" });
        log("ERROR", "someFunction", "무언가 실패");
        expect(mockCaptureException).not.toHaveBeenCalled();
        expect(mockDiscord).toHaveBeenCalledTimes(1);
    });
});
