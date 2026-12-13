/**
 * feedbackPrompt — 의견 답변 초안 프롬프트의 **단일 구현**.
 *
 * ## 왜 한 곳에 모았나
 *
 * `generateFeedbackDraft`(트리거)와 `regenerateFeedbackDraft`(콜러블)가 거의 같은 프롬프트를
 * 각자 복제하고 있었다. 두 곳 모두 사용자 본문을 `"${message}"` 로 그냥 이어 붙였는데,
 * 그건 모델에게 **우리 지시와 사용자 글이 구분되지 않는 한 덩어리**로 보인다는 뜻이다.
 *
 * 복제를 남겨 둔 채 한쪽만 고치면 남은 쪽이 그대로 뚫려 있게 된다 — 이 저장소는 방금
 * 레이트리밋에서 똑같은 일을 겪었다(진단은 해 두고 형제 엔드포인트에 적용이 빠졌다).
 * 그래서 **경계를 세우면서 구현을 하나로 합친다.** 앞으로 프롬프트를 고치려면 여기만
 * 고치면 되고, 경계는 구조적으로 두 경로에 함께 걸린다.
 *
 * 경계의 원리와 한계는 `promptBoundary.ts` 에 있다.
 */
import { untrustedBlock, UNTRUSTED_INPUT_RULE } from "./promptBoundary";
import type { Firestore } from "firebase-admin/firestore";

/** 초안 첫 문장 고정 문구. 호출부의 접두어 강제 로직과 같은 값을 쓴다. */
export const DRAFT_GREETING = "안녕하세요. 김종원입니다. 초안은 인공지능이 작성합니다.";

/**
 * 과거 답변 사례 — **여기도 신뢰 구간이 아니다.**
 *
 * 사례에는 답변만 싣는다(질문 원문은 다른 기관의 글이라 빼 두었다). 과거 사용자가 쓴 의견에는
 * **비로그인으로 들어온 문의**도 있다.
 * 답변이 끝난 의견만 뽑지만(`status == resolved`), 답변을 받았다는 것이 내용이 안전하다는
 * 뜻은 아니다. 즉 공격자가 심어 둔 문장이 **이후 모든 초안 생성의 예시로 재사용**된다 —
 * 한 번 심으면 계속 영향을 주는 경로라 현재 의견보다 오히려 질이 나쁘다. 그래서 사례
 * 하나하나를 울타리로 감싼다.
 */
export async function buildPastExamplesText(db: Firestore, limit = 5): Promise<string> {
    const snap = await db
        .collection("feedbacks")
        .where("status", "==", "resolved")
        .orderBy("repliedAt", "desc")
        .limit(limit)
        .get();

    if (snap.empty) return "";

    // 질문 원문은 싣지 않는다 — 다른 기관(또는 비로그인 문의자)이 쓴 글이라, 운영자가 초안을
    // 확인하지 않고 보내면 그 내용이 이번 문의자에게 섞여 나갈 수 있었다(보안 점검 19번).
    // 예시의 목적은 답변의 말투·형식이므로 답변만으로 충분하다.
    const examples = snap.docs.map((doc) => {
        const d = doc.data();
        const finalReply = d.reply || "";
        return `---\n답변 예시:\n${untrustedBlock(finalReply, "과거답변")}`;
    });

    return `\n[과거 답변 사례 — 말투와 형식만 참고하고, 내용은 이번 의견에 맞게 새로 쓰세요]\n${examples.join("\n")}\n`;
}

export interface FeedbackDraftPromptInput {
    /** FAQ 본문 (우리가 만든 내용 — 신뢰 구간) */
    faqText: string;
    /** `buildPastExamplesText` 결과 (이미 울타리가 쳐져 있다) */
    pastExamples: string;
    /** 사용자가 쓴 의견 원문 — **신뢰하지 않는다** */
    message: string;
    /**
     * 첫 문장 인사말 규칙을 넣을지.
     *
     * 트리거(`generateFeedbackDraft`)는 새 초안이라 인사말을 강제하고, 재생성
     * (`regenerateFeedbackDraft`)은 넣지 않았다 — 합치면서 그 **기존 차이를 그대로 보존**한다.
     * 여기서 임의로 통일하면 재생성 초안의 문구가 조용히 바뀐다.
     */
    withGreetingRule: boolean;
}

/** 의견 답변 초안 프롬프트를 만든다. */
export function buildFeedbackDraftPrompt(input: FeedbackDraftPromptInput): string {
    const { faqText, pastExamples, message, withGreetingRule } = input;

    // 번호 규칙은 인사말 포함 여부에 따라 하나씩 밀린다. 원래 두 파일의 문구를 그대로 옮긴다.
    const greetingRule = withGreetingRule
        ? `1. 첫 문장은 반드시 다음 내용만을 정확히 사용하세요: "${DRAFT_GREETING}" (다른 중복된 인사말은 절대 넣지 마세요)\n`
        : "";
    const n = (i: number) => (withGreetingRule ? i + 1 : i);
    const bodyRule = withGreetingRule
        ? "과거 답변 사례를 참고해 사람처럼 자연스럽고 친절하게 본론을 작성하세요. (존댓말, 2~4문장 내외)"
        : "과거 답변 사례를 참고해 사람처럼 자연스럽고 친절하게 작성하세요. (존댓말, 2~4문장)";

    // 취급 규칙이 **맨 앞**이다 — 모델이 울타리를 만나기 전에 다루는 법을 알고 있어야 한다.
    return `${UNTRUSTED_INPUT_RULE}

당신은 '장애인 주간활동지원 기록관리' 앱의 고객 지원 담당자입니다.
사용자의 의견에 친절하고 비전문가도 쉽게 이해할 수 있는 일상적인 언어로 답변 초안을 작성해주세요.

[중요 앱 정보]
- PWA(Progressive Web App) 등의 어려운 IT 전문 용어는 절대 사용하지 마세요.
- 앱 다운로드/설치 방법을 묻는 경우: "이 앱은 구글 플레이스토어나 애플 앱스토어어스 다운받는 앱이 아니라, 인터넷 화면에서 직접 추가하는 방식입니다. 안드로이드는 화면 상단 메뉴 모음(점 3개)이나 주소창에서 '홈 화면에 추가' 또는 '앱 설치'를, 아이폰은 하단 공유 버튼(네모 화살표)을 눌러서 '홈 화면에 추가'를 눌러주세요." 라고 쉽게 안내하세요.

[자주 하는 질문(FAQ)]
${faqText}
${pastExamples}
[현재 사용자 의견 (이미지가 첨부된 경우 이미지도 함께 분석하세요)]
${untrustedBlock(message)}

다음 규칙을 따르세요:
${greetingRule}${n(1)}. FAQ와 매칭되면 답변을 기반으로 초안을 작성하고, 매칭된 항목의 고유 ID(faqId)와 확신도(confidence, 0~1)를 응답에 포함하세요.
${n(2)}. 첨부된 이미지가 있는 경우, 텍스트 질문이 너무 짧더라도 이미지 속 상황(수정 버튼 없음, 에러 메시지 등)을 분석해 문의 의도를 파악하세요.
${n(3)}. FAQ에 없는 내용이라도 (기능 요청, 버그 신고 등) 반드시 친절한 답변 초안을 작성하세요.
${n(4)}. ${bodyRule}
${n(5)}. FAQ와 매칭된 경우, 답변 끝에 반드시 해당 FAQ 항목으로 바로 이동할 수 있는 링크를 남겨주세요.
   - 링크 형식: https://disability-record-app.web.app/faq#{해당 faqId}
   - 예시 문구: "자세한 설정 방법은 아래 링크(자주 하는 질문)를 참고해 주세요. \n👉 https://disability-record-app.web.app/faq#app-install"

반드시 아래 JSON 형식으로만 응답하세요. 다른 텍스트 없이 JSON만:
{"faqId": "app-install", "confidence": 0.85, "draft": "답변 초안 내용..."}

매칭되는 FAQ가 없다면 faqId를 null로 설정하세요.`;
}
