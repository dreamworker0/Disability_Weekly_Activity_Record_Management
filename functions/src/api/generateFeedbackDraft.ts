/**
 * generateFeedbackDraft — 의견 등록 시 AI 답변 초안 자동 생성
 *
 * Firestore `feedbacks` 컬렉션 onCreate 트리거.
 * Gemini API로 FAQ 매칭 + 과거 답변 사례 참고 + 답변 초안을 생성한다.
 */
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { getFirestore } from "firebase-admin/firestore";
import { defineSecret } from "firebase-functions/params";
import { buildFaqPromptText } from "../utils/faqData";
import { sendDiscordAlert } from "../utils/discord";
import { maskEmail } from "../utils/maskPii";
import { FeedbackImagePart, loadFeedbackImageParts } from "../utils/feedbackImage";
import { createGenAI } from "../utils/lazyDeps";
import { buildFeedbackDraftPrompt, buildPastExamplesText } from "../utils/feedbackPrompt";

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
        const jsonMatch = text.match(/\{[\s\S]*?\}/);
        if (!jsonMatch) return defaults;

        const parsed = JSON.parse(jsonMatch[0]);
        return {
            faqId: parsed.faqId ?? parsed.faqIndex ?? null, // 하위호환성 일시적 유지
            confidence: typeof parsed.confidence === "number" ? parsed.confidence : 0,
            draft: parsed.draft || "",
        };
    } catch {
        console.error("[generateFeedbackDraft] JSON 파싱 실패:", text);
        return defaults;
    }
}

export const generateFeedbackDraft = onDocumentCreated(
    {
        document: "feedbacks/{feedbackId}",
        region: "asia-northeast3",
        timeoutSeconds: 90,
        memory: "512MiB",
        secrets: [geminiApiKey],
    },
    async (event) => {
        const snap = event.data;
        if (!snap) return;

        const data = snap.data();
        const message = data.message || data.content || "";

        if (!message.trim()) {
            console.log("[generateFeedbackDraft] 빈 의견 — 초안 생성 건너뜀");
            return;
        }

        // --- 디스코드 알림 ---
        // 국외(미국) 웹훅으로 나가므로 작성자 이메일은 마스킹한다.
        // 실제 답변은 앱 내 건의 관리 화면에서 하므로 원문 주소가 필요하지 않다.
        const userNameInfo = data.userName || data.authorName || "";
        const emailInfo = data.userEmail || data.authorEmail || "";
        const maskedEmailInfo = emailInfo ? maskEmail(emailInfo) : "";

        let authorName = "이름 없음";
        if (userNameInfo && maskedEmailInfo) {
            authorName = `${userNameInfo} (${maskedEmailInfo})`;
        } else if (userNameInfo) {
            authorName = userNameInfo;
        } else if (maskedEmailInfo) {
            authorName = maskedEmailInfo;
        }

        const category = data.category || "일반";
        
        let orgName = data.organizationName || "";
        if (!orgName && data.organizationId) {
            try {
                const orgDoc = await db.collection("organizations").doc(data.organizationId).get();
                if (orgDoc.exists) {
                    orgName = orgDoc.data()?.name || "";
                }
            } catch (e) {
                console.warn("[generateFeedbackDraft] 기관명 조회 실패:", e);
            }
        }
        
        const finalAuthorDisplay = orgName ? `${authorName}\n${orgName}` : authorName;
        
        await sendDiscordAlert({
            title: `💡 🆕 사용자 의견 등록`,
            description: `새로운 사용자 의견 (피드백/문의)이 등록되었습니다.`,
            color: 16776960, // 노란색
            fields: [
                { name: "작성자", value: finalAuthorDisplay, inline: true },
                { name: "분류", value: category, inline: true },
                { name: "내용", value: message, inline: false },
            ]
        }).catch(e => console.error("Discord alert error:", e));
        // ---------------------

        try {
            // 1. FAQ 프롬프트 텍스트 생성
            const faqText = buildFaqPromptText();

            // 2. 과거 답변 사례 조회
            const pastExamples = await buildPastExamplesText(db, 5);

            // 3. Gemini 프롬프트 구성 — 사용자 본문은 울타리 안에 들어간다(promptBoundary).
            //    프롬프트 자체는 regenerateFeedbackDraft 와 **같은 구현**을 쓴다. 복제를
            //    남겨 두면 한쪽만 고쳐지는 일이 생긴다.
            const prompt = buildFeedbackDraftPrompt({
                faqText,
                pastExamples,
                message,
                withGreetingRule: true,
            });

            // 4. 첨부 이미지 처리 및 Gemini API 호출
            // imageUrls 는 로그인한 누구나 임의 문자열을 넣을 수 있는 필드다. URL 을 fetch 하지
            // 않고 우리 버킷의 작성자 본인 폴더 경로로만 파싱해 Admin SDK 로 읽는다 → SSRF 표면 없음.
            const imageParts = await loadFeedbackImageParts(
                data.imageUrls,
                data.authorUid,
                "[generateFeedbackDraft]",
            );
            const parts: Array<{ text?: string } | FeedbackImagePart> = [{ text: prompt }, ...imageParts];

            // 지연 로드 — @google/genai 는 11 MB 라 최상위 import 하면 모든 함수의
            // 콜드스타트 비용이 된다(utils/lazyDeps.ts 참고).
            const ai = await createGenAI(geminiApiKey.value());
            const response = await ai.models.generateContent({
                model: "gemini-3.1-flash-lite",
                contents: [{ role: "user", parts }],
            });

            const text = response.text?.trim() || "";
            const result = parseAiResponse(text);

            // AI가 규칙을 놓칠 경우를 대비하여 접두어 강제 추가
            const prefix = "안녕하세요. 김종원입니다. 초안은 인공지능이 작성합니다.";
            let finalDraft = result.draft.trim();
            if (!finalDraft.startsWith(prefix)) {
                finalDraft = `${prefix}\n\n${finalDraft}`;
            }

            // 5. Firestore 업데이트
            await snap.ref.update({
                aiDraft: finalDraft,
                aiMatchedFaqId: result.faqId,
                aiMatchedFaqIndex: null, // 기존 필드는 null 처리
                aiConfidence: result.confidence,
            });

            console.log(
                `[generateFeedbackDraft] 완료: FAQ ID=${result.faqId}, 확신도=${result.confidence}`
            );
        } catch (err: unknown) {
            const error = err as Error;
            console.error("[generateFeedbackDraft] 오류:", error.message);

            // 실패해도 기본 초안은 저장
            await snap.ref.update({
                aiDraft: "안녕하세요. 김종원입니다. 초안은 인공지능이 작성합니다.\n\n소중한 의견 감사합니다. 검토 후 답변드리겠습니다.",
                aiMatchedFaqId: null,
                aiMatchedFaqIndex: null,
                aiConfidence: 0,
            });
        }
    }
);
