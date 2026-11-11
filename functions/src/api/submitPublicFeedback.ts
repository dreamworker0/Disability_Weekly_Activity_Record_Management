import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { wrapHandler } from "../utils/helpers";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { checkRateLimitByUid, checkGlobalRateLimit, clientIpOf } from "../utils/rateLimit";
import { getRateLimits, PUBLIC_INQUIRY_AUTHOR_UID } from "../utils/constants";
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
    wrapHandler("submitPublicFeedback", async (request: CallableRequest) => {
        // 1. 입력 정보 추출 + 유효성 검사
        const { userName, userEmail, message } = parseInput(inputSchema, request.data);

        // 2. Rate Limit 검사 — 키를 세 겹으로 둔다.
        //
        // 비인증 공개 엔드포인트이고 호출 1건이 곧 비용이다: `feedbacks` 문서 생성이
        // `generateFeedbackDraft`(onDocumentCreated) 를 깨워 **Gemini 호출 1회 + Discord
        // 알림 1건**을 만든다. 그런데 예전 키는 `userEmail` **하나**였고 그 값은 제출자가
        // 적어 낸다 — 이메일만 갈아 끼우면 카운터도 매번 새로 생겨 상한이 없는 것과 같았다.
        //
        //  ① 이메일   — 정상 사용자의 오조작·연타 방지(사람이 쓰는 키)
        //  ② IP       — 같은 회선에서 이메일만 바꾸는 반복 제출 차단
        //  ③ 전역     — ①②를 모두 우회하는 분산 남용의 최종 방어선(일 상한)
        //
        // **순서가 좁은 키 → 넓은 키다.** 전역을 먼저 세면 좁은 키에서 거부될 요청도 전역
        // 카운터를 소비한다 — 한 사람이 전역 상한을 바닥내면 그날 남은 시간 동안 **정상
        // 문의가 전면 차단**된다. 상한이 방어가 아니라 서비스 거부 수단이 되는 것이다.
        // 좁은 키를 먼저 통과한 요청만 전역을 소비하게 해서, 한 IP 가 하루에 전역에 넣을 수
        // 있는 양을 ②의 한도(시간당 5회)로 묶는다.
        //
        // 세 검사 모두 `failClosed` 다. 레이트리밋 저장소가 죽은 창이 곧 무제한 Gemini 비용
        // 창이 되므로 가용성보다 비용 차단을 택한다(문의는 재시도가 가능하다).
        //
        // 같은 성질의 형제 엔드포인트 `submitOrgApplication` 과 **같은 구조**다. 한쪽만
        // 고치면 남은 쪽이 그대로 남는 것이 이 결함의 원인이었으니, 둘 중 하나를 손볼 때는
        // 다른 쪽도 함께 본다. 고정 테스트: `__tests__/submitPublicFeedbackAbuseCaps.test.ts`.
        const failClosed = { failClosed: true } as const;
        const safeEmail = userEmail.trim().toLowerCase();

        const rl = await getRateLimits("submitPublicFeedback");
        await checkRateLimitByUid("submitPublicFeedback", safeEmail, rl.max, rl.windowSec, failClosed);

        const ipRl = await getRateLimits("submitPublicFeedbackIp");
        await checkRateLimitByUid(
            "submitPublicFeedbackIp",
            clientIpOf(request.rawRequest),
            ipRl.max,
            ipRl.windowSec,
            failClosed,
        );

        const globalRl = await getRateLimits("submitPublicFeedbackGlobal");
        await checkGlobalRateLimit(
            "submitPublicFeedback",
            globalRl.max,
            globalRl.windowSec,
            failClosed,
        );

        try {
            const db = getFirestore();
            
            await db.collection("feedbacks").add({
                type: 'inquiry', // 퍼블릭 문의 명시
                authorUid: PUBLIC_INQUIRY_AUTHOR_UID, // 익명 처리 (DB 필수 항목 회피)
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
    })
);
