/**
 * sendApprovalEmail — 기관 승인 시 이메일 발송 (서버사이드)
 *
 * 프론트엔드 EmailJS 키 노출을 방지하기 위해 Cloud Function으로 이전.
 * notifyNewApplication.ts의 nodemailer/Gmail SMTP 패턴을 재활용한다.
 */
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { wrapHandler } from "./helpers";
import { checkRateLimitByUid } from "./rateLimit";
import { getRateLimits } from "./constants";
import { GMAIL_APP_PASSWORD } from "./secretParams";
import { maskEmail } from "./maskPii";
import { z } from "zod";
import { boundedString, optionalInput, parseInput, trimmed } from "./validateInput";
import { createMailTransporter } from "./lazyDeps";
import { escapeHtml } from "./escapeHtml";

const SERVICE_URL = "https://disability-record-app.web.app";

export async function sendApprovalEmailHelper(
    recipientEmail: string,
    orgName: string,
    inviteCode: string,
    applicantName?: string
): Promise<{ success: boolean; message?: string }> {
    // Gmail 환경변수 확인
    if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) {
        console.error("GMAIL_USER 또는 GMAIL_APP_PASSWORD 환경변수가 설정되지 않았습니다.");
        return { success: false, message: "GMAIL 설정 미비" };
    }

    // 기관명·신청자명은 신청자가 적은 값이고, 이 메일은 신청자가 적은 주소로 나간다 —
    // 이스케이프 없이 넣으면 공식 발신자 명의로 제3자에게 임의 HTML(링크)을 보낼 수 있다
    // (utils/escapeHtml.ts). 초대코드는 서버가 만든 값이지만 URL·HTML 양쪽 규칙을 지킨다.
    // 제목은 HTML 이 아니므로 원문을 쓴다.
    const safeDisplayName = escapeHtml(applicantName || orgName);
    const safeOrgName = escapeHtml(orgName);
    const safeInviteCode = escapeHtml(inviteCode);
    const serviceUrl = escapeHtml(`${SERVICE_URL}?code=${encodeURIComponent(inviteCode)}`);

    const mailOptions = {
        from: `"장애인 주간활동 기록 시스템" <${process.env.GMAIL_USER}>`,
        to: recipientEmail,
        subject: `[주간활동기록] ${orgName} 기관 승인 완료`,
        html: `
            <div style="font-family: 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
                <div style="background: linear-gradient(135deg, #3B82F6, #2563EB); color: white; padding: 24px; border-radius: 12px 12px 0 0;">
                    <h2 style="margin: 0; font-size: 20px;">✅ 기관 승인이 완료되었습니다</h2>
                </div>
                <div style="background: #F8FAFC; padding: 24px; border: 1px solid #E2E8F0; border-top: none; border-radius: 0 0 12px 12px;">
                    <p style="color: #1E293B; font-size: 16px;">안녕하세요, <strong>${safeDisplayName}</strong>님!</p>
                    <p style="color: #475569;"><strong>${safeOrgName}</strong> 기관의 신청이 승인되었습니다.</p>
                    <div style="background: white; border: 1px solid #E2E8F0; border-radius: 8px; padding: 16px; margin: 16px 0; text-align: center;">
                        <p style="color: #64748B; font-size: 14px; margin: 0 0 8px;">초대 코드</p>
                        <p style="color: #1E293B; font-size: 24px; font-weight: 700; margin: 0; letter-spacing: 2px;">${safeInviteCode}</p>
                    </div>
                    <p style="color: #475569; font-size: 14px;">위 초대 코드를 직원들에게 공유하여 기관에 가입하도록 안내해 주세요.</p>
                    <div style="margin-top: 20px; text-align: center;">
                        <a href="${serviceUrl}"
                           style="display: inline-block; background: #3B82F6; color: white; padding: 12px 28px; border-radius: 8px; text-decoration: none; font-weight: 600;">
                            서비스 바로가기
                        </a>
                    </div>
                </div>
                <p style="text-align: center; color: #94A3B8; font-size: 12px; margin-top: 16px;">
                    이 메일은 장애인 주간활동 기록 시스템에서 자동 발송되었습니다.
                </p>
            </div>
        `,
    };

    try {
        // 지연 로드 — utils/lazyDeps.ts 참고.
        const transporter = await createMailTransporter();
        await transporter.sendMail(mailOptions);
        console.log(`승인 이메일 전송 완료: to=${maskEmail(recipientEmail)}, org=${orgName}`);
        return { success: true };
    } catch (err: unknown) {
        console.error("승인 이메일 전송 실패:", (err as Error).message);
        return { success: false, message: (err as Error).message };
    }
}

const REQUIRED = "recipientEmail, orgName, inviteCode는 필수입니다.";
const inputSchema = z.object({
    recipientEmail: trimmed(REQUIRED, 320),
    orgName: trimmed(REQUIRED, 200),
    inviteCode: trimmed(REQUIRED, 32),
    // null 도 "없음" 으로 받는다 — 다른 콜러블과 같은 관례(validateInput.optionalInput).
    applicantName: optionalInput(boundedString("applicantName 이 올바르지 않습니다.", 100)),
});

export const sendApprovalEmail = onCall(
    { region: "asia-northeast3", secrets: [GMAIL_APP_PASSWORD], enforceAppCheck: true },
    wrapHandler("sendApprovalEmail", async (request: CallableRequest) => {
        // 인증 확인
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "인증이 필요합니다.");
        }
        // superAdmin 권한 확인
        if (request.auth.token.role !== "superAdmin") {
            throw new HttpsError("permission-denied", "시스템 관리자만 사용할 수 있습니다.");
        }

        // Rate Limiting
        const rl = await getRateLimits("sendApprovalEmail");
        await checkRateLimitByUid(
            "sendApprovalEmail",
            request.auth.uid,
            rl.max,
            rl.windowSec
        );

        // 파라미터 검증
        const { recipientEmail, orgName, inviteCode, applicantName } =
            parseInput(inputSchema, request.data);

        const result = await sendApprovalEmailHelper(recipientEmail, orgName, inviteCode, applicantName);
        if (!result.success) {
            throw new HttpsError("internal", result.message || "이메일 발송에 실패했습니다.");
        }

        return { success: true };
    })
);
