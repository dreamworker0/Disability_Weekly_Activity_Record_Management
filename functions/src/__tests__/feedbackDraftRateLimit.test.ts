/**
 * generateFeedbackDraft — 작성자별 상한.
 *
 * feedbacks 는 로그인 사용자가 SDK 로 직접 만들 수 있는 문서다. 그 생성이 이 트리거를 깨워
 * Gemini 1회(이미지 최대 5장) + Discord 1건으로 이어지므로, 상한이 없으면 addDoc 반복만으로
 * 비용을 무제한 키울 수 있었다(submitPublicFeedback 의 3중 상한을 그대로 우회).
 */
type TriggerHandler = (event: unknown) => Promise<unknown>;

const generateContent = jest.fn().mockResolvedValue({ text: '{"faqId": null, "confidence": 0, "draft": "답변"}' });
const sendDiscordAlert = jest.fn().mockResolvedValue(undefined);
const checkRateLimitByUid = jest.fn();
const mockUpdate = jest.fn().mockResolvedValue(undefined);

jest.mock("firebase-functions/v2/firestore", () => ({
    onDocumentCreated: (_opts: unknown, handler: TriggerHandler) => handler,
}));
jest.mock("firebase-functions/params", () => ({
    defineSecret: () => ({ value: () => "test-key" }),
}));
jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: () => ({
            where: () => ({ orderBy: () => ({ limit: () => ({ get: () => Promise.resolve({ empty: true, docs: [] }) }) }) }),
            doc: () => ({ get: () => Promise.resolve({ exists: false, data: () => undefined }) }),
        }),
    }),
}));
jest.mock("../utils/discord", () => ({ escapeDiscordMarkdown: (s: string) => s, sendDiscordAlert: (...a: unknown[]) => sendDiscordAlert(...a) }));
jest.mock("../utils/faqData", () => ({ buildFaqPromptText: () => "[FAQ]" }));
jest.mock("../utils/feedbackImage", () => ({ loadFeedbackImageParts: jest.fn().mockResolvedValue([]) }));
jest.mock("../utils/lazyDeps", () => ({
    createGenAI: jest.fn().mockResolvedValue({ models: { generateContent: (...a: unknown[]) => generateContent(...a) } }),
}));
jest.mock("../utils/rateLimit", () => ({
    checkRateLimitByUid: (...a: unknown[]) => checkRateLimitByUid(...a),
}));
jest.mock("../utils/constants", () => ({
    PUBLIC_INQUIRY_AUTHOR_UID: "public-inquiry",
    getRateLimits: jest.fn().mockResolvedValue({ max: 5, windowSec: 3600 }),
}));

import { generateFeedbackDraft } from "../api/generateFeedbackDraft";

const handler = generateFeedbackDraft as unknown as TriggerHandler;

const fire = (authorUid: string | undefined) =>
    handler({
        params: { feedbackId: "fb-1" },
        data: {
            data: () => ({ message: "건의합니다", userName: "홍길동", userEmail: "a@b.c", authorUid }),
            ref: { update: mockUpdate },
        },
    });

beforeEach(() => {
    generateContent.mockClear();
    sendDiscordAlert.mockClear();
    checkRateLimitByUid.mockReset().mockResolvedValue(undefined);
    mockUpdate.mockClear();
});

describe("generateFeedbackDraft — Discord 로 나가는 개인정보", () => {
    // 보안 점검 7번 — 본문에는 이용자 실명·건강 정보가 섞이기 쉬워 국외 웹훅으로 보내지 않는다
    it("본문을 보내지 않고 작성자 이름·이메일은 가린다", async () => {
        await fire("emp-1");

        const sent = JSON.stringify(sendDiscordAlert.mock.calls[0][0]);
        expect(sent).not.toContain("건의합니다");
        expect(sent).not.toContain("홍길동");
        expect(sent).toContain("홍*동");
        expect(sent).not.toContain("a@b.c");
        expect(sent).toContain("fb-1");
    });
});

describe("generateFeedbackDraft — 작성자별 상한", () => {
    it("로그인 사용자 의견은 작성자 uid 로 failClosed 상한을 센다", async () => {
        await fire("emp-1");

        expect(checkRateLimitByUid).toHaveBeenCalledWith("feedbackDraft", "emp-1", 5, 3600, { failClosed: true });
        expect(generateContent).toHaveBeenCalledTimes(1);
        expect(sendDiscordAlert).toHaveBeenCalledTimes(1);
    });

    it("상한을 넘으면 Gemini·Discord 를 모두 건너뛴다", async () => {
        checkRateLimitByUid.mockRejectedValue(Object.assign(new Error("요청이 너무 많습니다."), { code: "resource-exhausted" }));

        await expect(fire("emp-1")).resolves.toBeUndefined(); // 트리거는 throw 하지 않는다
        expect(generateContent).not.toHaveBeenCalled();
        expect(sendDiscordAlert).not.toHaveBeenCalled();
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it("레이트리밋 저장소 장애(failClosed 거부)에도 Gemini 를 부르지 않는다", async () => {
        checkRateLimitByUid.mockRejectedValue(Object.assign(new Error("unavailable"), { code: "unavailable" }));

        await fire("emp-1");
        expect(generateContent).not.toHaveBeenCalled();
    });

    it("비로그인 문의(public-inquiry)는 콜러블이 이미 셌으므로 다시 세지 않는다", async () => {
        await fire("public-inquiry");

        expect(checkRateLimitByUid).not.toHaveBeenCalled();
        expect(generateContent).toHaveBeenCalledTimes(1);
    });

    it("authorUid 가 없는 문서도 상한을 건너뛰지 않는다", async () => {
        await fire(undefined);

        expect(checkRateLimitByUid).toHaveBeenCalledWith("feedbackDraft", "unknown", 5, 3600, { failClosed: true });
    });
});
