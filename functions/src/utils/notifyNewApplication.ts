/**
 * notifyNewApplication — 기관 신청 시 슈퍼관리자에게 이메일 알림 및 디스코드 알림
 */
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import { escapeDiscordMarkdown, sendDiscordAlert } from "./discord";
import { maskEmail, maskPhone, maskName } from "./maskPii";
import { GMAIL_APP_PASSWORD } from "./secretParams";
import { createMailTransporter } from "./lazyDeps";
import { escapeHtml } from "./escapeHtml";

export const notifyNewApplication = onDocumentWritten(
    { document: "organizations/{orgId}", secrets: [GMAIL_APP_PASSWORD] },
    async (event) => {
        const before = event.data?.before.data();
        const after = event.data?.after.data();
        
        if (!after) return; // 데이터가 완전히 삭제된 경우 무시

        const orgId = event.params.orgId;
        const orgName = (after.name as string) || "이름 없음";
        // Discord 서식에 넣는 기관명 — 신청자가 정한 값이라 서식 기호를 무력화한다(보안 점검 14번)
        const orgNameMd = escapeDiscordMarkdown(orgName);
        const applicantName = (after.applicantName as string) || "이름 없음";
        // 원문 — 담당자 안내 메일 본문처럼 실제 연락에 필요한 곳에만 쓴다
        const rawEmail = after.applicantEmail as string | undefined;
        const rawPhone = after.applicantPhone as string | undefined;
        const orgEmail = rawEmail || "이메일 없음";
        const orgPhone = rawPhone || "전화번호 없음";

        const isNewApplication = (!before && after.status === "pending") || (before?.status !== "pending" && after.status === "pending");
        const isRejected = before?.status !== "rejected" && after.status === "rejected";
        const isApproved = before?.status !== "approved" && after.status === "approved";
        const isWithdrawn = before?.status !== "withdrawn" && after.status === "withdrawn";

        // 탈퇴 사유 코드 → 한글 라벨 (src/lib/constants.ts ORG_WITHDRAWAL_REASONS 와 동기 유지)
        const WITHDRAWAL_REASON_LABELS: Record<string, string> = {
            service_inconvenience: "서비스 이용 불편",
            org_closed: "기관 폐업/사업 종료",
            moved_to_other: "타 서비스로 이전",
            temporary_stop: "일시 중단 (추후 재이용)",
            etc: "기타",
        };

        // 1. 신규 기관 신청
        if (isNewApplication) {
            // 디스코드 알림 — 국외(미국) 웹훅이므로 연락처는 마스킹해서 보낸다.
            // 원문이 필요하면 아래 관리자 이메일 또는 신청 관리 페이지에서 확인한다.
            await sendDiscordAlert({
                title: `🏢 🆕 새 기관 신청 접수`,
                description: `**${orgNameMd}** (신청자: ${maskName(applicantName)}) 기관이 사용 신청을 했습니다. 관리자 대시보드에서 승인을 진행해주세요.`,
                color: 3447003, // 파란색 계열
                fields: [
                    { name: "신청자 연락처", value: maskPhone(rawPhone), inline: true },
                    { name: "기관 이메일", value: maskEmail(rawEmail), inline: true }
                ]
            }).catch(e => console.error("Discord alert error:", e));

            // 기존 이메일 알림 로직
            if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) {
                console.error("GMAIL_USER 또는 GMAIL_APP_PASSWORD 환경변수가 설정되지 않았습니다.");
                return;
            }

            const appliedAt = after.createdAt
                ? new Date((after.createdAt as { seconds: number }).seconds * 1000).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })
                : new Date().toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });

            // 수신자는 환경변수로 설정 (functions/.env / CI ENV_FILE 시크릿의 NEW_ORG_ALERT_EMAIL).
            // 하드코딩 폴백 제거: 미설정 시 개인 이메일로 신청자 PII 가 유출되지 않도록 이메일 발송을 건너뛴다.
            const adminEmail = process.env.NEW_ORG_ALERT_EMAIL;
            if (!adminEmail) {
                console.error("NEW_ORG_ALERT_EMAIL 환경변수가 설정되지 않아 신규 기관 이메일 알림을 건너뜁니다.");
                return;
            }

            // 메일 HTML 에 들어가는 신청자 입력값은 모두 이스케이프한다 — 기관명 칸에 링크 태그를
            // 넣으면 공식 발신자 메일 안의 진짜 버튼이 된다(utils/escapeHtml.ts). 제목은 HTML 이
            // 아니므로 원문을 쓴다(헤더 인코딩은 nodemailer 가 한다).
            const safe = {
                orgName: escapeHtml(orgName),
                applicantName: escapeHtml(applicantName),
                orgEmail: escapeHtml(orgEmail),
                orgPhone: escapeHtml(orgPhone),
                appliedAt: escapeHtml(appliedAt),
            };

            const mailOptions = {
                from: `"장애인 주간활동지원 기록관리 시스템" <${process.env.GMAIL_USER}>`,
                to: adminEmail,
                subject: `[장애인 주간활동지원] 새 기관 신청: ${orgName}`,
                html: `
                    <div style="font-family: 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
                        <div style="background: linear-gradient(135deg, #3B82F6, #2563EB); color: white; padding: 24px; border-radius: 12px 12px 0 0;">
                            <h2 style="margin: 0; font-size: 20px;">🏢 새 기관 신청이 접수되었습니다</h2>
                        </div>
                        <div style="background: #F8FAFC; padding: 24px; border: 1px solid #E2E8F0; border-top: none; border-radius: 0 0 12px 12px;">
                            <table style="width: 100%; border-collapse: collapse;">
                                <tr>
                                    <td style="padding: 12px 0; border-bottom: 1px solid #E2E8F0; color: #64748B; width: 100px;">기관명</td>
                                    <td style="padding: 12px 0; border-bottom: 1px solid #E2E8F0; font-weight: 600; color: #1E293B;">${safe.orgName}</td>
                                </tr>
                                <tr>
                                    <td style="padding: 12px 0; border-bottom: 1px solid #E2E8F0; color: #64748B;">신청자</td>
                                    <td style="padding: 12px 0; border-bottom: 1px solid #E2E8F0; color: #1E293B;">${safe.applicantName}</td>
                                </tr>
                                <tr>
                                    <td style="padding: 12px 0; border-bottom: 1px solid #E2E8F0; color: #64748B;">이메일</td>
                                    <td style="padding: 12px 0; border-bottom: 1px solid #E2E8F0; color: #1E293B;">${safe.orgEmail}</td>
                                </tr>
                                <tr>
                                    <td style="padding: 12px 0; border-bottom: 1px solid #E2E8F0; color: #64748B;">연락처</td>
                                    <td style="padding: 12px 0; border-bottom: 1px solid #E2E8F0; color: #1E293B;">${safe.orgPhone}</td>
                                </tr>
                                <tr>
                                    <td style="padding: 12px 0; color: #64748B;">신청일시</td>
                                    <td style="padding: 12px 0; color: #1E293B;">${safe.appliedAt}</td>
                                </tr>
                            </table>
                            <div style="margin-top: 20px; text-align: center;">
                                <a href="https://disability-record-app.web.app/super-admin/applications"
                                   style="display: inline-block; background: #3B82F6; color: white; padding: 12px 28px; border-radius: 8px; text-decoration: none; font-weight: 600;">
                                    신청 관리 페이지로 이동
                                </a>
                            </div>
                        </div>
                        <p style="text-align: center; color: #94A3B8; font-size: 12px; margin-top: 16px;">
                            이 메일은 장애인 주간활동지원 기록관리 시스템에서 자동 발송되었습니다.
                        </p>
                    </div>
                `,
            };

            try {
                // 지연 로드 — nodemailer 를 최상위 import 하면 모든 함수의 콜드스타트
                // 비용이 된다(utils/lazyDeps.ts 참고).
                const transporter = await createMailTransporter();
                await transporter.sendMail(mailOptions);
                console.log(`신청 알림 이메일 전송 완료: org=${orgId}, name=${orgName}, to=${maskEmail(adminEmail)}`);
            } catch (err: unknown) {
                console.error("신청 알림 이메일 전송 실패:", (err as Error).message);
            }
        } 
        
        // 2. 기관 승인 보류(거절) 알림
        else if (isRejected) {
            // 운영자가 거절 시 입력한 사유(rejectionReason). 없으면 사유 미입력 반려.
            // 예전에는 aiVerifyDetail.reason 을 읽었는데 그 필드는 채워지는 곳이 없어
            // 항상 폴백 문구만 나갔다 (2026-07-29 수정, 해당 잔재 필드는 제거됨).
            const reason = (after.rejectionReason as string | undefined)?.trim() || "사유 미입력";
            
            await sendDiscordAlert({
                title: `⛔ 🏢 기관 신청 보류(거절)`,
                description: `**${orgNameMd}** 기관의 가입 신청이 보류되었습니다.\n\n**사유**: ${reason}`,
                color: 15158332, // 빨간색 계열
                fields: [
                    { name: "신청자", value: maskName(applicantName), inline: true }
                ]
            }).catch(e => console.error("Discord alert error:", e));
        }

        // 3. 기관 승인 완료 알림
        else if (isApproved) {
            await sendDiscordAlert({
                title: `🎉 🏢 기관 가입 승인 완료`,
                description: `**${orgNameMd}** 기관이 성공적으로 계정을 발급받았습니다.`,
                color: 5763719, // 녹색 계열 (Success)
                fields: [
                    { name: "신청자", value: maskName(applicantName), inline: true }
                ]
            }).catch(e => console.error("Discord alert error:", e));
        }

        // 4. 기관 자진 탈퇴 알림 (이탈 추적)
        else if (isWithdrawn) {
            const reasonCode = (after.withdrawalReason as string) || "etc";
            const reasonLabel = WITHDRAWAL_REASON_LABELS[reasonCode] || reasonCode;
            const reasonDetail = (after.withdrawalReasonDetail as string) || "";
            await sendDiscordAlert({
                title: `👋 🏢 기관 자진 탈퇴`,
                description: `**${orgNameMd}** 기관이 서비스를 자진 탈퇴했습니다.\n\n**사유**: ${reasonLabel}` +
                    (reasonDetail ? `\n**상세**: ${escapeDiscordMarkdown(reasonDetail).slice(0, 1000)}` : ""),
                color: 15105570, // 주황색 계열
                fields: [
                    { name: "탈퇴 기관", value: orgNameMd, inline: true }
                ]
            }).catch(e => console.error("Discord alert error:", e));
        }
    }
);
