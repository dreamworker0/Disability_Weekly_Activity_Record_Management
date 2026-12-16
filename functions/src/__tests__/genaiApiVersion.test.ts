/**
 * createGenAI — Gemini API 버전 고정.
 *
 * `@google/genai` 3.0 은 기본 API 버전을 v1beta → v1 로 바꿨다. 다른 테스트는 createGenAI 째로
 * 모킹하므로 버전이 빠져도 아무것도 실패하지 않는다. 그래서 여기서 생성자 인자를 직접 고정한다.
 */
const constructorArgs: unknown[] = [];
jest.mock("@google/genai", () => ({
    GoogleGenAI: class {
        constructor(opts: unknown) {
            constructorArgs.push(opts);
        }
    },
}));

const anthropicArgs: unknown[] = [];
jest.mock("@anthropic-ai/sdk", () => ({
    __esModule: true,
    default: class {
        constructor(opts: unknown) {
            anthropicArgs.push(opts);
        }
    },
}));

import { createAnthropic, createGenAI, GEMINI_API_VERSION } from "../utils/lazyDeps";

describe("createGenAI", () => {
    beforeEach(() => {
        constructorArgs.length = 0;
    });

    it("API 버전을 v1beta 로 명시한다 (SDK 기본값에 기대지 않는다)", async () => {
        await createGenAI("key");
        expect(GEMINI_API_VERSION).toBe("v1beta");
        expect(constructorArgs).toEqual([{ apiKey: "key", apiVersion: "v1beta" }]);
    });

    it("시크릿 값의 BOM·공백을 다듬는다", async () => {
        await createGenAI("﻿ key\n");
        expect(constructorArgs).toEqual([{ apiKey: "key", apiVersion: "v1beta" }]);
    });
});

describe("createAnthropic", () => {
    beforeEach(() => {
        anthropicArgs.length = 0;
    });

    it("제한 시간·재시도 횟수를 호출자 값으로 넘기고 시크릿의 BOM·공백을 다듬는다", async () => {
        await createAnthropic("\uFEFF key\n", { timeoutMs: 30_000, maxRetries: 1 });
        expect(anthropicArgs).toEqual([{ apiKey: "key", timeout: 30_000, maxRetries: 1 }]);
    });
});
