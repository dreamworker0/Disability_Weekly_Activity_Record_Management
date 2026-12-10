/**
 * sendFeedbackReply — 슈퍼관리자가 피드백에 답변을 발송
 *
 * onCall 함수 (슈퍼관리자 전용). 답변을 Firestore에 저장하고 질문자에게 전달한다.
 *  - 로그인 사용자의 건의: FCM 푸시 + 앱 내 알림
 *  - 비로그인 공개 문의(`submitPublicFeedback`, authorUid = "public-inquiry"): **이메일**
 *
 * 예전에는 공개 문의도 같은 경로를 타서 존재하지 않는 uid("public-inquiry")로 푸시·앱 내 알림을
 * 보냈다 — 문의자는 계정이 없으니 답변을 영영 받지 못했고(문의 화면은 "이메일로 답변" 을 약속한다),
 * notifications 에는 아무도 읽지 않는 문서가 쌓였다.
 */
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { wrapHandler } from "./helpers";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { sendPushToUser, createInAppNotification } from "./sendNotification";
import { z } from "zod";
import { parseInput, docId, trimmed } from "./validateInput";
import { PUBLIC_INQUIRY_AUTHOR_UID } from "./constants";
import { GMAIL_APP_PASSWORD } from "./secretParams";
import { createMailTransporter } from "./lazyDeps";
import { escapeHtml } from "./escapeHtml";
import { maskEmail } from "./maskPii";
import { markdownToPlainText, renderMarkdownEmailHtml } from "./miniMarkdown";

const db = getFirestore();

const REQUIRED = "feedbackId와 replyText가 필요합니다.";
const inputSchema = z.object({
    feedbackId: docId(REQUIRED),
    // 답변은 이메일 본문으로도 나가므로 상한을 둔다.
    replyText: trimmed(REQUIRED, 5000),
});

/** 메일 본문에 다시 보여 줄 원래 문의의 최대 길이 */
const QUOTE_MAX = 1000;
const SIMPLE_EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** 푸시 알림에 싣는 답변 미리보기 길이 */
const PREVIEW_MAX = 80;

/**
 * 푸시 미리보기 — 답변은 마크다운이라 기호를 걷어 낸다(푸시는 서식을 그리지 못해 **·# 가 그대로 보인다).
 * 줄바꿈도 한 칸 띄어쓰기로 접는다. 앱 내 알림에는 원문을 두고 알림함 화면이 서식대로 그린다.
 */
export function replyPushPreview(reply: string): string {
    const plain = markdownToPlainText(reply).replace(/\s*\n\s*/g, " ").trim();
    return plain.length > PREVIEW_MAX ? `${plain.slice(0, PREVIEW_MAX)}...` : plain;
}

/**
 * 공개 문의자에게 답변 메일을 보낸다. 실패하면 예외 — 호출자는 답변을 저장하지 않는다
 * (저장하면 "이미 답변됨" 으로 막혀 다시 보낼 수 없다).
 */
export async function sendPublicInquiryReplyEmail(params: {
    to: string;
    userName: string;
    question: string;
    reply: string;
}): Promise<void> {
    if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) {
        throw new Error("GMAIL_USER 또는 GMAIL_APP_PASSWORD 가 설정되지 않았습니다.");
    }
    // 이름·문의 내용은 문의자가 적은 값이다 — 공식 발신자 명의 메일에 그대로 넣으면 임의 HTML(링크)을
    // 실어 보낼 수 있다(utils/escapeHtml.ts). 답변·문의 본문은 마크다운으로 해석해 그리되,
    // renderMarkdownEmailHtml 이 글자를 모두 이스케이프하고 http·https·mailto 링크만 만든다.
    const question = params.question.length > QUOTE_MAX ? `${params.question.slice(0, QUOTE_MAX)}…` : params.question;
    const greeting = params.userName ? `${escapeHtml(params.userName)}님, 안녕하세요.` : "안녕하세요.";

    const transporter = await createMailTransporter();
    await transporter.sendMail({
        from: `"장애인 주간활동 기록 시스템" <${process.env.GMAIL_USER}>`,
        to: params.to,
        subject: "[주간활동기록] 문의하신 내용에 답변드립니다",
        text: `${params.userName ? `${params.userName}님, ` : ""}안녕하세요.\n\n${markdownToPlainText(params.reply)}\n\n---\n보내 주신 문의:\n${markdownToPlainText(question)}\n`,
        html: `
            <div style="font-family: 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
                <div style="background: linear-gradient(135deg, #3B82F6, #2563EB); color: white; padding: 24px; border-radius: 12px 12px 0 0;">
                    <h2 style="margin: 0; font-size: 20px;">문의하신 내용에 답변드립니다</h2>
                </div>
                <div style="background: #F8FAFC; padding: 24px; border: 1px solid #E2E8F0; border-top: none; border-radius: 0 0 12px 12px;">
                    <p style="color: #1E293B; font-size: 16px;">${greeting}</p>
                    <div style="background: white; border: 1px solid #E2E8F0; border-radius: 8px; padding: 16px; margin: 16px 0; color: #1E293B; line-height: 1.7;">
                        ${renderMarkdownEmailHtml(params.reply)}
                    </div>
                    <p style="color: #64748B; font-size: 13px; margin: 20px 0 6px;">보내 주신 문의</p>
                    <div style="border-left: 3px solid #CBD5E1; padding: 4px 12px; color: #64748B; font-size: 13px; line-height: 1.6;">
                        ${renderMarkdownEmailHtml(question)}
                    </div>
                </div>
                <p style="text-align: center; color: #94A3B8; font-size: 12px; margin-top: 16px;">
                    이 메일은 장애인 주간활동 기록 시스템에서 발송되었습니다.
                </p>
            </div>
        `,
    });
}

export const sendFeedbackReply = onCall(
    {
        region: "asia-northeast3",
        timeoutSeconds: 30,
        enforceAppCheck: true,
        secrets: [GMAIL_APP_PASSWORD],
    },
    wrapHandler("sendFeedbackReply", async (request: CallableRequest) => {
        // 1. 인증 확인
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "인증이 필요합니다.");
        }

        // 2. superAdmin 권한 확인
        if (request.auth.token.role !== "superAdmin") {
            throw new HttpsError("permission-denied", "시스템 관리자만 사용할 수 있습니다.");
        }

        // 3. 요청 데이터 검증
        const { feedbackId, replyText } = parseInput(inputSchema, request.data);
        const reply = replyText.trim();

        // 4. 피드백 문서 조회
        const feedbackRef = db.collection("feedbacks").doc(feedbackId);
        const feedbackDoc = await feedbackRef.get();

        if (!feedbackDoc.exists) {
            throw new HttpsError("not-found", "해당 의견을 찾을 수 없습니다.");
        }

        const feedbackData = feedbackDoc.data()!;

        // 이미 답변 완료된 의견인지 확인
        if (feedbackData.status === "resolved") {
            throw new HttpsError("already-exists", "이미 답변이 발송된 의견입니다.");
        }

        // 5-a. 비로그인 공개 문의 — 이메일로 답한다. 메일이 나간 뒤에만 답변을 저장한다.
        if (feedbackData.authorUid === PUBLIC_INQUIRY_AUTHOR_UID) {
            const email = typeof feedbackData.userEmail === "string" ? feedbackData.userEmail.trim() : "";
            if (!SIMPLE_EMAIL.test(email)) {
                throw new HttpsError("failed-precondition", "문의자 이메일 주소가 없거나 올바르지 않아 답변을 보낼 수 없습니다.");
            }
            try {
                await sendPublicInquiryReplyEmail({
                    to: email,
                    userName: typeof feedbackData.userName === "string" ? feedbackData.userName : "",
                    question: String(feedbackData.message ?? feedbackData.content ?? ""),
                    reply,
                });
            } catch (err) {
                console.error(`[sendFeedbackReply] 답변 메일 발송 실패: ${feedbackId} → ${maskEmail(email)}:`, (err as Error).message);
                throw new HttpsError("unavailable", "답변 메일을 보내지 못했습니다. 잠시 후 다시 시도해 주세요.");
            }

            await feedbackRef.update({
                reply,
                repliedAt: FieldValue.serverTimestamp(),
                repliedBy: "superAdmin",
                replyChannel: "email",
                status: "resolved",
            });
            console.log(`[sendFeedbackReply] 공개 문의 답변 메일 발송: ${feedbackId} → ${maskEmail(email)}`);
            return { success: true, channel: "email" as const };
        }

        // 5-b. 로그인 사용자의 건의 — 답변 저장 후 푸시 + 앱 내 알림
        await feedbackRef.update({
            reply,
            repliedAt: FieldValue.serverTimestamp(),
            repliedBy: "superAdmin",
            replyChannel: "app",
            status: "resolved",
        });

        const targetUid = feedbackData.authorUid || feedbackData.uid;
        const orgId = feedbackData.organizationId || "";

        if (targetUid) {
            // 답변 미리보기 (푸시에 표시할 짧은 평문)
            const previewText = replyPushPreview(reply);

            // FCM 푸시 알림
            await sendPushToUser(targetUid, {
                title: "의견에 답변이 도착했습니다",
                body: previewText,
            });

            // 앱 내 알림 (마크다운 원문 전체 저장 — 알림함이 서식대로 그린다)
            await createInAppNotification(
                targetUid,
                "feedback_reply",
                "의견에 답변이 도착했습니다",
                reply,
                orgId
            );

            console.log(`[sendFeedbackReply] 답변 발송 완료: ${feedbackId} → ${targetUid}`);
        } else {
            console.warn(`[sendFeedbackReply] 질문자 UID 없음: ${feedbackId}`);
        }

        return { success: true, channel: "app" as const };
    })
);
