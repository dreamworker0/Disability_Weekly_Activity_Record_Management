import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { checkRateLimitByUid } from "../utils/rateLimit";
import { getRateLimits } from "../utils/constants";
import { z } from "zod";
import { parseInput, trimmed } from "../utils/validateInput";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const inputSchema = z.object({
    userName: trimmed("이름을 입력해주세요.", 100),
    userEmail: z.string({ error: "유효한 이메일 주소를 입력해주세요." })
        .transform((v) => v.trim())
        .refine((v) => EMAIL_REGEX.test(v), "유효한 이메일 주소를 입력해주세요."),
    // 비로그인 경로다 — 본문 상한을 두지 않으면 누구나 큰 문서를 밀어 넣을 수 있다.
    message: trimmed("문의 내용을 입력해주세요.", 5000),
});

export const submitPublicFeedback = onCall(
    { 
        region: "asia-northeast3", 
        timeoutSeconds: 30,
        enforceAppCheck: true,
    },
    async (request) => {
        // 입력 정보 추출 + 유효성 검사
        const { userName, userEmail, message } = parseInput(inputSchema, request.data);

        // Rate Limit: 동일 이메일로 1시간에 5회 이상 제출 방지
        const safeEmail = userEmail.trim().toLowerCase();
        const rl = await getRateLimits("submitPublicFeedback");
        await checkRateLimitByUid("submitPublicFeedback", safeEmail, rl.max, rl.windowSec);

        try {
            const db = getFirestore();
            
            await db.collection("feedbacks").add({
                type: 'inquiry', // 퍼블릭 문의 명시
                authorUid: 'public-inquiry', // 익명 처리 (DB 필수 항목 회피)
                userName: userName.trim(),
                userEmail: safeEmail,
                message: message.trim(),
                content: message.trim(), // 호환성을 위해 둘 다 저장
                status: 'unread',
                createdAt: FieldValue.serverTimestamp(),
            });

            return { success: true };
        } catch (error) {
            // Rate limit 에러는 그대로 전파
            if (error instanceof HttpsError) throw error;
            console.error("public feedback error:", error);
            throw new HttpsError("internal", "문의 등록 중 서버 오류가 발생했습니다.");
        }
    }
);
