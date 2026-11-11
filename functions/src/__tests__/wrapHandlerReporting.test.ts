/**
 * wrapHandler — 예상치 못한 오류가 Sentry·Discord 에 닿는가.
 *
 * 이 저장소의 콜러블 대부분은 예상치 못한 오류를 `HttpsError("internal")` 로 감싸 클라이언트에 준다.
 * 예전 wrapHandler 는 HttpsError 면 무조건 WARNING 으로만 남겨서, 감싸기만 해서는 그런 오류가
 * Sentry·Discord 에 가지 않았다. 게다가 23개 중 1개만 감싸져 있었다.
 */
const mockCaptureError = jest.fn();
const mockFlush = jest.fn().mockResolvedValue(undefined);
const mockDiscord = jest.fn().mockResolvedValue(undefined);

jest.mock("../utils/sentry", () => ({
    captureError: (...a: unknown[]) => mockCaptureError(...a),
    flushSentry: (...a: unknown[]) => mockFlush(...a),
}));
jest.mock("../utils/discord", () => ({ sendDiscordAlert: (...a: unknown[]) => mockDiscord(...a) }));

import { HttpsError } from "firebase-functions/v2/https";
import { ALREADY_REPORTED, wrapHandler } from "../utils/helpers";

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
});

const run = (err: unknown) => wrapHandler("fn", async () => { throw err; })();

describe("wrapHandler 오류 보고", () => {
    it("HttpsError(internal) 은 ERROR 로 보고하고(Sentry·Discord 각 1회) 그대로 다시 던진다", async () => {
        const err = new HttpsError("internal", "처리 중 오류");
        await expect(run(err)).rejects.toBe(err);
        expect(mockCaptureError).toHaveBeenCalledTimes(1);
        expect(mockDiscord).toHaveBeenCalledTimes(1);
        expect(mockFlush).toHaveBeenCalledTimes(1);
    });

    it("이미 보고한 internal(ALREADY_REPORTED)은 다시 보고하지 않고 Sentry 전송만 마저 끝낸다", async () => {
        await expect(run(new HttpsError("internal", "이미 보고함", ALREADY_REPORTED))).rejects.toBeInstanceOf(HttpsError);
        expect(mockCaptureError).not.toHaveBeenCalled();
        expect(mockDiscord).not.toHaveBeenCalled();
        expect(mockFlush).toHaveBeenCalledTimes(1);
    });

    it("클라이언트 원인 HttpsError(invalid-argument 등)는 경고로만 남긴다", async () => {
        await expect(run(new HttpsError("invalid-argument", "입력 오류"))).rejects.toBeInstanceOf(HttpsError);
        expect(mockCaptureError).not.toHaveBeenCalled();
        expect(mockDiscord).not.toHaveBeenCalled();
    });

    it("HttpsError 가 아닌 예외는 ERROR 로 보고한다", async () => {
        await expect(run(new TypeError("undefined 의 속성"))).rejects.toBeInstanceOf(TypeError);
        expect(mockCaptureError).toHaveBeenCalledTimes(1);
        expect(mockDiscord).toHaveBeenCalledTimes(1);
        expect(mockFlush).toHaveBeenCalledTimes(1);
    });

    it("성공하면 결과를 그대로 돌려준다", async () => {
        await expect(wrapHandler("fn", async (x: number) => x * 2)(21)).resolves.toBe(42);
    });
});
