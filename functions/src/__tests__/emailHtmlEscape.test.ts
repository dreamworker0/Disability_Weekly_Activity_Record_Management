/**
 * 메일 HTML 템플릿의 사용자 입력 이스케이프.
 *
 * 기관명·신청자명·연락처는 신청자가 마음대로 적는 값이다. 이스케이프가 빠지면
 * `<a href="https://evil/login">…</a>` 같은 입력이 공식 발신자 명의 메일 안의 진짜 링크가 된다
 * (운영자 대상 피싱 / 승인 메일 수신자 대상 피싱). 템플릿을 고칠 때 이 회귀를 막는다.
 */
import { escapeHtml } from "../utils/escapeHtml";

const sendMail = jest.fn().mockResolvedValue(undefined);
jest.mock("../utils/lazyDeps", () => ({
    createMailTransporter: jest.fn(async () => ({ sendMail })),
}));
jest.mock("../utils/discord", () => ({
    escapeDiscordMarkdown: (s: string) => s,
    sendDiscordAlert: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("firebase-functions/params", () => ({
    defineSecret: () => ({ value: () => "secret" }),
}));

import { sendApprovalEmailHelper } from "../utils/sendApprovalEmail";
import { notifyNewApplication } from "../utils/notifyNewApplication";

const EVIL = '<a href="https://evil.example/login">신청 관리 페이지로 이동</a>';
const sentHtml = (): string => (sendMail.mock.calls.at(-1)?.[0] as { html: string }).html;

beforeEach(() => {
    sendMail.mockClear();
    process.env.GMAIL_USER = "noreply@example.com";
    process.env.GMAIL_APP_PASSWORD = "app-password";
    process.env.NEW_ORG_ALERT_EMAIL = "ops@example.com";
});

describe("escapeHtml", () => {
    it("& < > \" ' 를 모두 엔티티로 바꾼다", () => {
        expect(escapeHtml(`<b class="x">Tom & 'Jerry'</b>`))
            .toBe("&lt;b class=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/b&gt;");
    });

    it("이미 이스케이프된 값도 한 번 더 이스케이프한다(이중 해석 방지)", () => {
        expect(escapeHtml("&lt;")).toBe("&amp;lt;");
    });

    it("null·undefined 는 빈 문자열, 숫자는 문자열로", () => {
        expect(escapeHtml(null)).toBe("");
        expect(escapeHtml(undefined)).toBe("");
        expect(escapeHtml(42)).toBe("42");
    });

    it("한글·일반 텍스트는 그대로 둔다", () => {
        expect(escapeHtml("행복복지관 (주간활동)")).toBe("행복복지관 (주간활동)");
    });
});

describe("sendApprovalEmailHelper — 승인 메일", () => {
    it("기관명·신청자명의 HTML 을 이스케이프해 링크가 생기지 않는다", async () => {
        const result = await sendApprovalEmailHelper("applicant@example.com", EVIL, "ABC123", `<img src=x onerror=alert(1)>`);
        expect(result.success).toBe(true);

        const html = sentHtml();
        expect(html).not.toContain('href="https://evil');
        expect(html).not.toContain("<img");
        expect(html).toContain("&lt;a href=&quot;https://evil.example/login&quot;&gt;");
        expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
        // 정상 요소는 유지된다
        expect(html).toContain("ABC123");
        expect(html).toContain('href="https://disability-record-app.web.app?code=ABC123"');
    });
});

describe("notifyNewApplication — 운영자 신규 신청 알림 메일", () => {
    it("신청자 입력값을 이스케이프하고, 원래 템플릿의 링크는 하나만 남는다", async () => {
        await notifyNewApplication.run({
            params: { orgId: "org-x" },
            data: {
                before: { data: () => undefined },
                after: {
                    data: () => ({
                        status: "pending",
                        name: EVIL,
                        applicantName: "<script>alert(1)</script>",
                        applicantEmail: "a@example.com\"><a href=\"https://evil.example\">",
                        applicantPhone: "010-1234-5678",
                    }),
                },
            },
        } as unknown as Parameters<typeof notifyNewApplication.run>[0]);

        expect(sendMail).toHaveBeenCalledTimes(1);
        const html = sentHtml();
        expect(html).not.toContain("<script");
        expect(html).not.toContain('href="https://evil');
        expect(html.match(/<a /g)).toHaveLength(1); // '신청 관리 페이지로 이동' 버튼 하나뿐
        expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
        expect(html).toContain("010-1234-5678");
    });
});
