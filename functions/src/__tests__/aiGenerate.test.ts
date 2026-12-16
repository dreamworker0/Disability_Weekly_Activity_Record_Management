/**
 * generateAiText — Claude 주력 · Gemini 보조.
 *
 * 다른 테스트(askAI·피드백 초안·OCR)는 이 모듈 아래의 SDK 를 Gemini 쪽만 모킹하고 Claude 키가
 * 비어 있어 **Gemini 경로만** 지난다. "언제 Claude 를 쓰고 언제 넘기는가"는 여기서 고정한다.
 */
const mockClaudeCreate = jest.fn();
const mockCreateAnthropic = jest.fn();
const mockGeminiGenerate = jest.fn();

jest.mock("../utils/lazyDeps", () => ({
    createAnthropic: (...a: unknown[]) => mockCreateAnthropic(...a),
    createGenAI: jest.fn(async () => ({ models: { generateContent: (...a: unknown[]) => mockGeminiGenerate(...a) } })),
}));

import { CLAUDE_MODEL, CLAUDE_START_AT, GEMINI_MODEL, generateAiText, type AiRequest } from "../utils/aiGenerate";

const KEYS = { claude: "claude-key", gemini: "gemini-key" };

function request(overrides: Partial<AiRequest> = {}): AiRequest {
    return {
        label: "[test]",
        parts: [{ text: "질문" }],
        effort: "low",
        claudeMaxTokens: 4000,
        claudeTimeoutMs: 30_000,
        ...overrides,
    };
}

function claudeReply(text: string, stopReason = "end_turn", extra: Record<string, unknown> = {}) {
    return {
        stop_reason: stopReason,
        content: [{ type: "thinking", thinking: "" }, { type: "text", text }],
        ...extra,
    };
}

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    // 처리방침 시행일 이후로 시계를 맞춘다 — 시행일 전 동작은 아래 별도 테스트.
    jest.spyOn(Date, "now").mockReturnValue(CLAUDE_START_AT);
    mockCreateAnthropic.mockResolvedValue({ beta: { messages: { create: mockClaudeCreate } } });
    mockGeminiGenerate.mockResolvedValue({ text: " 제미나이 답 " });
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe("Claude 가 답하면 Claude 답을 쓴다", () => {
    it("Gemini 는 부르지 않고, 텍스트 블록만 모아 돌려준다", async () => {
        mockClaudeCreate.mockResolvedValue(claudeReply("  클로드 답  "));

        const r = await generateAiText(request(), KEYS);

        expect(r).toEqual({ text: "클로드 답", provider: "claude" });
        expect(mockGeminiGenerate).not.toHaveBeenCalled();
    });

    it("모델·effort·max_tokens·서버 측 거절 폴백을 넘기고, 재시도는 끄고 마감 신호를 건다", async () => {
        mockClaudeCreate.mockResolvedValue(claudeReply("답"));

        await generateAiText(request({ effort: "medium", claudeMaxTokens: 12000, claudeTimeoutMs: 40_000 }), KEYS);

        // SDK 의 timeout 은 시도마다 걸리고 시간 초과도 재시도한다 — 재시도를 켜 두면 Claude 대기가
        // claudeTimeoutMs 의 배가 되어 함수 제한 안에 Gemini 를 못 부른다.
        expect(mockCreateAnthropic).toHaveBeenCalledWith("claude-key", { timeoutMs: 40_000, maxRetries: 0 });
        expect(mockClaudeCreate.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
        const params = mockClaudeCreate.mock.calls[0][0];
        expect(params).toMatchObject({
            model: CLAUDE_MODEL,
            max_tokens: 12000,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            output_config: { effort: "medium" },
        });
        // Sonnet 5.5 는 기본값이 아닌 sampling 파라미터·thinking 끄기를 400 으로 거부한다 — 보내지 않는다.
        expect(params).not.toHaveProperty("temperature");
        expect(params).not.toHaveProperty("thinking");
    });

    it("이미지·PDF 첨부를 Claude 블록으로 바꾼다", async () => {
        mockClaudeCreate.mockResolvedValue(claudeReply("답"));

        await generateAiText(
            request({
                parts: [
                    { inlineData: { mimeType: "image/png", data: "PNG" } },
                    { inlineData: { mimeType: "application/pdf", data: "PDF" } },
                    { text: "읽어 주세요" },
                ],
            }),
            KEYS,
        );

        expect(mockClaudeCreate.mock.calls[0][0].messages).toEqual([
            {
                role: "user",
                content: [
                    { type: "image", source: { type: "base64", media_type: "image/png", data: "PNG" } },
                    { type: "document", source: { type: "base64", media_type: "application/pdf", data: "PDF" } },
                    { type: "text", text: "읽어 주세요" },
                ],
            },
        ]);
    });
});

describe("Gemini 로 넘기는 경우", () => {
    it("처리방침 시행일(2026-12-23 KST) 전에는 키가 있어도 Claude 를 부르지 않는다", async () => {
        jest.spyOn(Date, "now").mockReturnValue(CLAUDE_START_AT - 1);

        const r = await generateAiText(request(), KEYS);

        expect(CLAUDE_START_AT).toBe(Date.parse("2026-12-22T15:00:00Z"));
        expect(mockCreateAnthropic).not.toHaveBeenCalled();
        expect(r.provider).toBe("gemini");
    });

    it("Claude 호출이 실패하면", async () => {
        mockClaudeCreate.mockRejectedValue(Object.assign(new Error("overloaded"), { status: 529 }));

        const r = await generateAiText(request(), KEYS);

        expect(r).toEqual({ text: "제미나이 답", provider: "gemini" });
    });

    it("Claude 가 응답을 거절하면 (stop_reason: refusal)", async () => {
        mockClaudeCreate.mockResolvedValue(claudeReply("", "refusal", { stop_details: { category: "cyber" } }));

        const r = await generateAiText(request(), KEYS);

        expect(r.provider).toBe("gemini");
    });

    it("출력 상한에서 잘리면 — 잘린 JSON 을 쓰지 않는다", async () => {
        mockClaudeCreate.mockResolvedValue(claudeReply('{"draft": "중간에 끊', "max_tokens"));

        const r = await generateAiText(request(), KEYS);

        expect(r.provider).toBe("gemini");
    });

    it("본문이 비어 있으면", async () => {
        mockClaudeCreate.mockResolvedValue(claudeReply("   "));

        const r = await generateAiText(request(), KEYS);

        expect(r.provider).toBe("gemini");
    });

    it.each([
        ["빈 값", ""],
        ["BOM·공백뿐인 값", "﻿ \n"],
        ["undefined", undefined],
    ])("Claude 키가 %s 이면 Claude 를 부르지 않는다", async (_label, claudeKey) => {
        const r = await generateAiText(request(), { claude: claudeKey, gemini: "gemini-key" });

        expect(mockCreateAnthropic).not.toHaveBeenCalled();
        expect(r.provider).toBe("gemini");
    });

    it("Claude 가 받을 수 없는 이미지 형식(HEIC)이 있으면 Claude 를 부르지 않는다", async () => {
        const r = await generateAiText(
            request({ parts: [{ text: "q" }, { inlineData: { mimeType: "image/heic", data: "H" } }] }),
            KEYS,
        );

        expect(mockCreateAnthropic).not.toHaveBeenCalled();
        expect(r.provider).toBe("gemini");
    });

    it("오류 로그에 오류 본문 대신 이름·상태 코드만 남긴다", async () => {
        mockClaudeCreate.mockRejectedValue(Object.assign(new Error("요청 본문: 이용자 실명…"), { status: 400 }));

        await generateAiText(request(), KEYS);

        const logged = (console.warn as jest.Mock).mock.calls.map((c) => String(c[0])).join("\n");
        expect(logged).toContain("Error 400");
        expect(logged).not.toContain("이용자 실명");
    });
});

describe("Claude 가 멈춰 있을 때", () => {
    beforeEach(() => {
        // Date.now 스파이(시행일 고정)는 남겨 둔다.
        jest.useFakeTimers({ doNotFake: ["Date"] });
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    it("응답이 없어도 claudeTimeoutMs 가 지나면 끊고 Gemini 로 넘긴다", async () => {
        // 마감 신호가 올 때까지 끝나지 않는 Claude 호출
        mockClaudeCreate.mockImplementation(
            (_params: unknown, opts: { signal: AbortSignal }) =>
                new Promise((_resolve, reject) => {
                    opts.signal.addEventListener("abort", () => reject(new Error("Request was aborted.")));
                }),
        );

        const pending = generateAiText(request({ claudeTimeoutMs: 30_000 }), KEYS);

        await jest.advanceTimersByTimeAsync(29_999);
        expect(mockGeminiGenerate).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(1);
        await expect(pending).resolves.toEqual({ text: "제미나이 답", provider: "gemini" });
        expect(mockClaudeCreate).toHaveBeenCalledTimes(1);
    });

    it("Claude 가 제때 답하면 마감 타이머를 남기지 않는다", async () => {
        mockClaudeCreate.mockResolvedValue(claudeReply("답"));

        await generateAiText(request(), KEYS);

        expect(jest.getTimerCount()).toBe(0);
    });
});

describe("Gemini 호출", () => {
    beforeEach(() => {
        mockClaudeCreate.mockRejectedValue(new Error("down"));
    });

    it("예전 호출부의 설정(JSON·출력 상한·temperature)을 그대로 넘긴다", async () => {
        await generateAiText(request({ gemini: { json: true, maxOutputTokens: 1024, temperature: 0.3 } }), KEYS);

        expect(mockGeminiGenerate).toHaveBeenCalledWith({
            model: GEMINI_MODEL,
            contents: [{ role: "user", parts: [{ text: "질문" }] }],
            config: { responseMimeType: "application/json", maxOutputTokens: 1024, temperature: 0.3 },
        });
    });

    it("설정이 없으면 config 를 보내지 않는다 (피드백 초안의 예전 호출과 같다)", async () => {
        await generateAiText(request(), KEYS);

        expect(mockGeminiGenerate.mock.calls[0][0]).not.toHaveProperty("config");
    });

    it("빈 응답은 빈 문자열로 돌려준다 — 호출자가 기본 문구를 쓴다", async () => {
        mockGeminiGenerate.mockResolvedValue({ text: undefined });

        const r = await generateAiText(request(), KEYS);

        expect(r).toEqual({ text: "", provider: "gemini" });
    });

    it("Gemini 까지 실패하면 그 오류를 던진다", async () => {
        mockGeminiGenerate.mockRejectedValue(new Error("gemini down"));

        await expect(generateAiText(request(), KEYS)).rejects.toThrow("gemini down");
    });
});
