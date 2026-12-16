/**
 * aiGenerate — 앱의 AI 호출 **단일 진입점**. Claude 를 먼저 부르고, 안 되면 Gemini 로 넘긴다.
 *
 * ## 왜 한 곳인가
 *
 * AI 를 부르는 곳은 askAI · generateFeedbackDraft · regenerateFeedbackDraft · orgDocumentOcr
 * (ocrDocument · submitOrgApplication · autoApproveOrgApplication 가 공유) 네 곳이다. 예전에는 각자
 * Gemini SDK 를 직접 불렀다. 2026-12 에 **Claude 주력 · Gemini 보조**로 바꾸면서 "누구를 먼저,
 * 언제 넘기는가"를 네 벌로 복제하지 않도록 여기에 모았다.
 *
 * ## 넘기는 조건 (Claude → Gemini)
 *
 * - 처리방침 시행일(`CLAUDE_START_AT`) 전이다
 * - `ANTHROPIC_API_KEY` 가 비어 있다 (시크릿 미등록·BOM 만 있는 값)
 * - Claude 가 받을 수 없는 첨부가 있다 (jpeg·png·gif·webp·pdf 외 — 예: HEIC 사진)
 * - 호출이 실패했다 (인증·한도·서버 오류·제한 시간 초과)
 * - 응답을 거절했다(`stop_reason: "refusal"`) · 출력 상한에서 잘렸다 · 본문이 비었다
 *
 * Gemini 까지 실패하면 그 오류를 그대로 던진다 — 호출자의 기존 오류 처리(기본 초안 저장,
 * `internal` 변환 등)가 그대로 동작한다.
 *
 * ## 개인정보
 *
 * 두 회사 모두 국외(미국) 처리다. 처리방침(`src/components/auth/PrivacyPage.tsx`)의 국외 이전
 * 표에 둘 다 적혀 있어야 한다 — 한쪽을 빼거나 새 업체를 붙이면 그 표도 같이 고친다.
 */
import { createAnthropic, createGenAI } from "./lazyDeps";
import { cleanSecret } from "./cleanSecret";

/**
 * 주력 모델. Claude Sonnet 5.5 — 짧은 안내·추출·초안 작성에는 Opus 급이 필요 없어 비용이 절반인
 * Sonnet 을 쓴다(2026-12-16 결정). 사고(thinking)는 기본으로 켜져 있고 깊이는 `effort` 로 정한다.
 * 온도(temperature)는 기본값 외에는 400 으로 거부하므로 보내지 않는다.
 */
export const CLAUDE_MODEL = "claude-sonnet-5-5";
/** 보조 모델. 예전 주력이었다. */
export const GEMINI_MODEL = "gemini-3.1-flash-lite";

/**
 * Claude 를 쓰기 시작하는 시각 — 개인정보 처리방침 개정 **시행일**(2026-12-23 KST).
 *
 * Anthropic 은 새 국외 수탁자라 처리방침을 먼저 공고(2026-12-16)하고 시행일부터 보낸다.
 * 그 전에는 키가 있어도 Gemini 만 쓴다. 시행일이 지나면 이 조건은 아무 일도 하지 않으므로
 * 지워도 된다(처리방침 `PrivacyPage.tsx` 의 시행일과 같이 본다).
 */
export const CLAUDE_START_AT = Date.parse("2026-12-23T00:00:00+09:00");

/**
 * 거절(refusal) 시 같은 호출 안에서 다른 Claude 모델로 다시 돌리는 서버 측 폴백.
 * `fallbacks: "default"` 는 거절 분류에 맞춰 API 가 모델을 고른다. 그래도 거절하면 Gemini 로 간다.
 */
const SERVER_SIDE_FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Claude 이미지 블록이 받는 MIME. 이 밖의 이미지는 Claude 를 건너뛰고 Gemini 로 보낸다. */
const CLAUDE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

/**
 * 프롬프트 조각. 모양은 예전 Gemini `parts` 그대로다 — 첨부 로더(feedbackImage.ts)와
 * OCR 다운로더가 이미 이 모양을 만든다.
 */
export type AiPart =
    | { text: string }
    | { inlineData: { data: string; mimeType: string } };

export interface AiKeys {
    /** Secret `ANTHROPIC_API_KEY` 값. 비어 있으면 Claude 를 건너뛴다. */
    claude: string | undefined;
    /** Secret `GEMINI_API_KEY` 값. */
    gemini: string;
}

export interface AiRequest {
    /** 로그 접두어 — 예: `"[askAI]"` */
    label: string;
    parts: AiPart[];
    /**
     * Claude 깊이. 짧은 안내·추출은 `low`, 초안 작성은 `medium`.
     * Sonnet 5.5 의 기본값은 `high` 라 비용·지연을 줄이려고 명시해 둔다.
     */
    effort: "low" | "medium" | "high";
    /**
     * Claude `max_tokens`. **사고 토큰도 여기에 포함된다** — 답 길이만 보고 작게 잡으면
     * 사고하다 잘린다(`stop_reason: "max_tokens"` → Gemini 로 넘김). 청구는 실제 쓴 만큼이다.
     */
    claudeMaxTokens: number;
    /**
     * Claude 한 번에 쓸 시간(ms). 넘으면 Gemini 로 넘긴다. **함수 제한 시간에서 Gemini 몫
     * (보통 10초 남짓)을 남기고** 정한다.
     */
    claudeTimeoutMs: number;
    /** Gemini 설정 — 예전 호출부의 값을 그대로 옮긴 것이다. */
    gemini?: {
        maxOutputTokens?: number;
        temperature?: number;
        /** `responseMimeType: "application/json"` */
        json?: boolean;
    };
}

export interface AiResult {
    text: string;
    provider: "claude" | "gemini";
}

type ClaudeClient = Awaited<ReturnType<typeof createAnthropic>>;
type ClaudeCreateParams = Parameters<ClaudeClient["beta"]["messages"]["create"]>[0];
type ClaudeContentBlock = NonNullable<Exclude<ClaudeCreateParams["messages"][number]["content"], string>>[number];

/** Claude 블록으로 바꾼다. Claude 가 받을 수 없는 첨부가 하나라도 있으면 `null`. */
function toClaudeContent(parts: AiPart[]): ClaudeContentBlock[] | null {
    const blocks: ClaudeContentBlock[] = [];
    for (const part of parts) {
        if ("text" in part) {
            blocks.push({ type: "text", text: part.text });
            continue;
        }
        const { data, mimeType } = part.inlineData;
        if (mimeType === "application/pdf") {
            blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data } });
        } else if (CLAUDE_IMAGE_TYPES.has(mimeType)) {
            blocks.push({
                type: "image",
                source: {
                    type: "base64",
                    media_type: mimeType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
                    data,
                },
            });
        } else {
            return null;
        }
    }
    return blocks;
}

/**
 * 로그용 오류 요약. 응답 본문·요청 내용은 남기지 않는다(사용자 글·서류 내용이 섞일 수 있다).
 */
function describeError(err: unknown): string {
    if (!(err instanceof Error)) return String(err);
    const status = (err as { status?: unknown }).status;
    return typeof status === "number" ? `${err.name} ${status}` : `${err.name}: ${err.message}`;
}

async function callClaude(req: AiRequest, content: ClaudeContentBlock[], apiKey: string): Promise<string> {
    // claudeTimeoutMs 는 Claude 에 쓰는 **전체** 시간이다. SDK 의 timeout 은 시도 한 번마다 걸리고
    // 시간 초과도 재시도하므로, 재시도를 끄고(maxRetries 0) 응답 본문 읽기까지 포함한 마감을
    // AbortController 로 한 번 더 건다. 일시 오류(429·529)는 다시 시도하지 않고 바로 Gemini 로 넘긴다
    // — 함수 제한 시간 안에 Gemini 몫을 남기는 쪽이 재시도보다 낫다.
    const client = await createAnthropic(apiKey, { timeoutMs: req.claudeTimeoutMs, maxRetries: 0 });
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), req.claudeTimeoutMs);
    let response;
    try {
        response = await client.beta.messages.create(
            {
                model: CLAUDE_MODEL,
                max_tokens: req.claudeMaxTokens,
                betas: [SERVER_SIDE_FALLBACK_BETA],
                fallbacks: "default",
                output_config: { effort: req.effort },
                messages: [{ role: "user", content }],
            },
            { signal: controller.signal },
        );
    } finally {
        clearTimeout(deadline);
    }

    if (response.stop_reason === "refusal") {
        throw new Error(`Claude 응답 거절 (분류: ${response.stop_details?.category ?? "없음"})`);
    }
    if (response.stop_reason === "max_tokens") {
        // 잘린 JSON·문장을 쓰느니 Gemini 의 완결된 답을 쓴다.
        throw new Error("Claude 출력 상한 도달");
    }

    const text = response.content
        .map((block) => (block.type === "text" ? block.text : ""))
        .join("")
        .trim();
    if (!text) throw new Error(`Claude 빈 응답 (stop_reason=${response.stop_reason})`);
    return text;
}

async function callGemini(req: AiRequest, apiKey: string): Promise<string> {
    const ai = await createGenAI(apiKey);
    const config: Record<string, unknown> = {};
    if (req.gemini?.maxOutputTokens !== undefined) config.maxOutputTokens = req.gemini.maxOutputTokens;
    if (req.gemini?.temperature !== undefined) config.temperature = req.gemini.temperature;
    if (req.gemini?.json) config.responseMimeType = "application/json";

    const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [{ role: "user", parts: req.parts }],
        ...(Object.keys(config).length > 0 ? { config } : {}),
    });
    return response.text?.trim() || "";
}

/**
 * Claude → Gemini 순서로 텍스트를 만든다.
 *
 * Gemini 의 빈 응답은 예전과 같이 빈 문자열로 돌려준다 — 호출자마다 빈 답을 다루는 방식
 * (기본 문구·기존 초안 유지 등)이 이미 있다.
 */
export async function generateAiText(req: AiRequest, keys: AiKeys): Promise<AiResult> {
    const claudeKey = cleanSecret(keys.claude);
    if (Date.now() < CLAUDE_START_AT) {
        // 처리방침 시행일 전 — 조용히 Gemini 로 간다(경고 로그도 남기지 않는다: 정상 상태다).
    } else if (claudeKey) {
        const content = toClaudeContent(req.parts);
        if (!content) {
            console.warn(`${req.label} Claude 가 받을 수 없는 첨부 형식 — Gemini 로 처리`);
        } else {
            try {
                const text = await callClaude(req, content, claudeKey);
                return { text, provider: "claude" };
            } catch (err: unknown) {
                console.warn(`${req.label} Claude 실패 — Gemini 로 넘김: ${describeError(err)}`);
            }
        }
    } else {
        console.warn(`${req.label} ANTHROPIC_API_KEY 가 비어 있음 — Gemini 로 처리`);
    }

    const text = await callGemini(req, keys.gemini);
    return { text, provider: "gemini" };
}
