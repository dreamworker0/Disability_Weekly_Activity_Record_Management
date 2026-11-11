import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { wrapHandler } from "../utils/helpers";
import { getFirestore } from "firebase-admin/firestore";
import { defineSecret } from "firebase-functions/params";
import { buildFaqPromptText } from "../utils/faqData";
import { z } from "zod";
import { parseInput, docId } from "../utils/validateInput";
import { loadFeedbackImageParts } from "../utils/feedbackImage";
import { createGenAI } from "../utils/lazyDeps";
import { buildFeedbackDraftPrompt, buildPastExamplesText } from "../utils/feedbackPrompt";
import { checkRateLimitByUid } from "../utils/rateLimit";
import { getRateLimits } from "../utils/constants";

const geminiApiKey = defineSecret("GEMINI_API_KEY");
const db = getFirestore();

/** 최근 답변 완료된 피드백을 조회하여 few-shot example 텍스트 생성 */
/** Gemini 응답 JSON 파싱 */
function parseAiResponse(text: string): {
    faqId: string | null;
    confidence: number;
    draft: string;
} {
    const defaults = { faqId: null, confidence: 0, draft: "" };

    try {
        // 첫 { 부터 마지막 } 까지 — 비탐욕(*?)이면 초안 본문 속 } 에서 끊겨 JSON 이 깨졌다.
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        if (!jsonMatch) return defaults;

        const parsed = JSON.parse(jsonMatch[0]);
        return {
            faqId: parsed.faqId ?? parsed.faqIndex ?? null,
            confidence: typeof parsed.confidence === "number" ? parsed.confidence : 0,
            draft: parsed.draft || "",
        };
    } catch {
        console.error("[regenerateFeedbackDraft] JSON 파싱 실패:", text);
        return defaults;
    }
}

const inputSchema = z.object({ feedbackId: docId("피드백 ID가 필요합니다.") });

export const regenerateFeedbackDraft = onCall(
    { region: "asia-northeast3", timeoutSeconds: 60, enforceAppCheck: true, secrets: [geminiApiKey] },
    wrapHandler("regenerateFeedbackDraft", async (request: CallableRequest) => {
        // 인증 확인
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "인증이 필요합니다.");
        }
        // superAdmin 권한 확인 (관리자만 다시 생성 가능)
        if (request.auth.token.role !== "superAdmin") {
            throw new HttpsError("permission-denied", "시스템 관리자만 권한이 있습니다.");
        }

        // 한도 값(DEFAULT_RATE_LIMITS.regenerateFeedbackDraft)은 정의돼 있었지만 호출부가 없었다.
        // superAdmin 전용이라도 버튼 연타·스크립트 실수가 곧 Gemini 비용이므로 실제로 건다.
        const rl = await getRateLimits("regenerateFeedbackDraft");
        await checkRateLimitByUid("regenerateFeedbackDraft", request.auth.uid, rl.max, rl.windowSec, { failClosed: true });

        const { feedbackId } = parseInput(inputSchema, request.data);

        const docRef = db.collection("feedbacks").doc(feedbackId);
        const docSnap = await docRef.get();

        if (!docSnap.exists) {
            throw new HttpsError("not-found", "피드백을 찾을 수 없습니다.");
        }

        const data = docSnap.data()!;
        const message = data.message || data.content || "";

        if (!message.trim()) {
            throw new HttpsError("invalid-argument", "피드백 본문이 비어있어 분석할 수 없습니다.");
        }

        try {
            console.log(`[regenerateFeedbackDraft] 요청 수신 (feedbackId: ${feedbackId})`);
            
            // 1. FAQ 프롬프트 텍스트 생성
            const faqText = buildFaqPromptText();

            // 2. 과거 답변 사례 조회
            const pastExamples = await buildPastExamplesText(db, 5);

            // 3. Gemini 프롬프트 구성 — generateFeedbackDraft 와 **같은 구현**을 쓴다.
            //    사용자 본문은 울타리 안에 들어간다(promptBoundary).
            //    `withGreetingRule: false` 는 기존 동작 보존이다 — 재생성 초안에는 인사말
            //    강제 규칙이 없었다. 통일하면 기존 초안 문구가 조용히 바뀐다.
            const prompt = buildFeedbackDraftPrompt({
                faqText,
                pastExamples,
                message,
                withGreetingRule: false,
            });

            // 4. 첨부 이미지 처리 및 Gemini API 호출
            // imageUrls 는 로그인한 누구나 임의 문자열을 넣을 수 있는 필드다. URL 을 fetch 하지
            // 않고 우리 버킷의 작성자 본인 폴더 경로로만 파싱해 Admin SDK 로 읽는다 → SSRF 표면 없음.
            const imageParts = await loadFeedbackImageParts(
                data.imageUrls,
                data.authorUid,
                "[regenerateFeedbackDraft]",
            );
            interface GeminiPart {
                text?: string;
                inlineData?: { data: string; mimeType: string };
            }
            const parts: GeminiPart[] = [{ text: prompt }, ...imageParts];

            // 지연 로드 — @google/genai 는 11 MB 라 최상위 import 하면 모든 함수의
            // 콜드스타트 비용이 된다(utils/lazyDeps.ts 참고).
            const ai = await createGenAI(geminiApiKey.value());
            const response = await ai.models.generateContent({
                model: "gemini-3.1-flash-lite",
                contents: [{ role: "user", parts }],
            });

            const text = response.text?.trim() || "";
            const result = parseAiResponse(text);
            // 응답을 읽지 못하면(빈 초안) 기존 초안을 덮어쓰지 않는다 — 예전에는 빈 초안으로 덮어쓰고
            // success 를 돌려줬다. 아래 catch 가 internal 로 바꾸고 wrapHandler 가 보고한다.
            if (!result.draft) {
                throw new Error("AI 응답에서 초안을 읽지 못했습니다");
            }

            // 5. Firestore 업데이트
            await docRef.update({
                aiDraft: result.draft,
                aiMatchedFaqId: result.faqId,
                aiMatchedFaqIndex: null, // 기존 필드는 null 처리
                aiConfidence: result.confidence,
                aiRegeneratedAt: new Date(), // 언제 재생성 했는지 추적용
            });

            console.log(
                `[regenerateFeedbackDraft] 완료 (feedbackId: ${feedbackId}): FAQ ID=${result.faqId}, 확신도=${result.confidence}`
            );

            return { success: true, ...result };
            
        } catch (err: unknown) {
            const error = err as Error;
            console.error("[regenerateFeedbackDraft] 오류:", error.message);
            // 내부 예외 문자열은 시스템 정보가 섞일 수 있어 details 로 클라이언트에 노출하지 않는다.
            throw new HttpsError("internal", "답변 초안을 재생성하는 데 실패했습니다.");
        }
    })
);
