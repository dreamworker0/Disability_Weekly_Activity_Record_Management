/**
 * analyzeOrgDocument — OCR 결과를 자동 승인 판정에 쓸 값으로 다듬는 부분.
 *
 * 못 박는 것:
 *  1. 고유번호는 `000-00-00000` 표기로 맞춘다 — 표기만 바꿔 중복 검사를 피하지 못하게
 *  2. 검증번호가 틀린 번호는 aiVerified 가 될 수 없다 — 위조·오독 서류의 자동 승인 차단
 *  3. 응답 길이 상한(maxOutputTokens)을 건다
 */
const mockGenerate = jest.fn();

jest.mock("firebase-admin/storage", () => ({ getStorage: jest.fn() }));
jest.mock("../utils/lazyDeps", () => ({
    createGenAI: jest.fn(async () => ({ models: { generateContent: (...a: unknown[]) => mockGenerate(...a) } })),
}));

import { analyzeOrgDocument } from "../utils/orgDocumentOcr";

function geminiSays(json: Record<string, unknown>) {
    mockGenerate.mockResolvedValue({ text: JSON.stringify(json) });
}

/** Claude 키 없이 — 이 파일은 Gemini 경로의 결과 다듬기를 본다(Claude 경로는 aiGenerate.test.ts). */
const GEMINI_ONLY = { claude: "", gemini: "key" };

const DOC = { documentType: "고유번호증", extractedName: "행복복지관", address: "서울시" };

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

describe("analyzeOrgDocument — 고유번호 검증", () => {
    it("검증번호가 맞는 번호는 표기를 맞추고 aiVerified 가 된다", async () => {
        geminiSays({ ...DOC, uniqueNumber: "2208162517" });

        const r = await analyzeOrgDocument("b64", "image/jpeg", "행복복지관", GEMINI_ONLY);

        expect(r.uniqueNumber).toBe("220-81-62517");
        expect(r.uniqueNumberValid).toBe(true);
        expect(r.aiVerified).toBe(true);
    });

    it("검증번호가 틀린 번호는 기관명이 맞아도 aiVerified 가 아니다", async () => {
        geminiSays({ ...DOC, uniqueNumber: "220-81-62518" });

        const r = await analyzeOrgDocument("b64", "image/jpeg", "행복복지관", GEMINI_ONLY);

        expect(r.nameMatch).toBe(true);
        expect(r.uniqueNumberValid).toBe(false);
        expect(r.aiVerified).toBe(false);
        // 운영자가 무엇을 읽었는지 볼 수 있게 번호는 남긴다
        expect(r.uniqueNumber).toBe("220-81-62518");
    });

    it("프롬프트 예시 값(000-00-00000)을 그대로 돌려줘도 통과시키지 않는다", async () => {
        geminiSays({ ...DOC, uniqueNumber: "000-00-00000" });

        const r = await analyzeOrgDocument("b64", "image/jpeg", "행복복지관", GEMINI_ONLY);
        expect(r.aiVerified).toBe(false);
    });

    it("10자리가 아닌 번호는 읽은 그대로 두고 통과시키지 않는다", async () => {
        geminiSays({ ...DOC, uniqueNumber: "123-45-678" });

        const r = await analyzeOrgDocument("b64", "image/jpeg", "행복복지관", GEMINI_ONLY);
        expect(r.uniqueNumber).toBe("123-45-678");
        expect(r.uniqueNumberValid).toBe(false);
        expect(r.aiVerified).toBe(false);
    });

    it("번호를 못 읽으면 uniqueNumberValid 도 false", async () => {
        geminiSays({ ...DOC, uniqueNumber: null });

        const r = await analyzeOrgDocument("b64", "image/jpeg", "행복복지관", GEMINI_ONLY);
        expect(r.uniqueNumberValid).toBe(false);
        expect(r.aiVerified).toBe(false);
    });
});

describe("analyzeOrgDocument — 호출 옵션", () => {
    it("JSON 응답을 강제하고 출력 길이 상한을 건다", async () => {
        geminiSays({ ...DOC, uniqueNumber: "2208162517" });

        await analyzeOrgDocument("b64", "image/jpeg", "행복복지관", GEMINI_ONLY);

        const [req] = mockGenerate.mock.calls[0];
        expect(req.config).toMatchObject({ responseMimeType: "application/json" });
        expect(req.config.maxOutputTokens).toBeGreaterThan(0);
        expect(req.config.maxOutputTokens).toBeLessThanOrEqual(2048);
    });
});
