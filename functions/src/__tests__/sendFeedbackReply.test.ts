/**
 * sendFeedbackReply — 답변이 질문자에게 실제로 닿는가.
 *
 * 비로그인 공개 문의(authorUid = "public-inquiry")는 계정이 없다. 예전에는 로그인 건의와 같은
 * 경로를 타서 존재하지 않는 uid 로 푸시·앱 내 알림을 보냈고, 문의자는 답변을 영영 받지 못했다
 * (문의 화면은 "남겨주신 이메일로 답변해 드립니다" 를 약속한다). 그래서 못 박는 것:
 *  1. 공개 문의는 이메일로 보내고, 푸시·앱 내 알림을 만들지 않는다
 *  2. 메일이 실패하면 답변을 저장하지 않는다 — 저장하면 "이미 답변됨" 으로 막혀 다시 못 보낸다
 *  3. 문의자가 적은 값(이름·문의)은 메일 HTML 에서 이스케이프된다
 *  4. 로그인 사용자의 건의는 예전처럼 푸시 + 앱 내 알림
 */
type CallHandler = (request: unknown) => Promise<{ success: boolean; channel: "email" | "app" }>;

const mockGet = jest.fn();
const mockUpdate = jest.fn();
const mockSendMail = jest.fn();
const mockPush = jest.fn();
const mockInApp = jest.fn();

jest.mock("firebase-functions/v2/https", () => {
    class HttpsError extends Error {
        code: string;
        constructor(code: string, message: string) {
            super(message);
            this.code = code;
        }
    }
    return { HttpsError, onCall: (_opts: unknown, handler: CallHandler) => handler };
});
jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({ collection: () => ({ doc: () => ({ get: mockGet, update: mockUpdate }) }) }),
    FieldValue: { serverTimestamp: () => "SERVER_TS" },
}));
jest.mock("firebase-functions/params", () => ({ defineSecret: () => ({ value: () => "secret" }) }));
jest.mock("../utils/sendNotification", () => ({
    sendPushToUser: (...a: unknown[]) => mockPush(...a),
    createInAppNotification: (...a: unknown[]) => mockInApp(...a),
}));
jest.mock("../utils/lazyDeps", () => ({
    createMailTransporter: async () => ({ sendMail: (...a: unknown[]) => mockSendMail(...a) }),
}));

import { sendFeedbackReply, replyPushPreview } from "../utils/sendFeedbackReply";

const call = sendFeedbackReply as unknown as CallHandler;
const superAdmin = (data: Record<string, unknown>) => ({ auth: { uid: "sa", token: { role: "superAdmin" } }, data });

function seed(feedback: Record<string, unknown> | null) {
    mockGet.mockResolvedValue({ exists: feedback !== null, data: () => feedback });
}

const PUBLIC = {
    authorUid: "public-inquiry",
    userName: "김<b>문의</b>",
    userEmail: "asker@example.com",
    message: "가입은 어떻게 하나요?\n<script>alert(1)</script>",
    status: "unread",
};

beforeEach(() => {
    jest.clearAllMocks();
    process.env.GMAIL_USER = "noreply@example.com";
    process.env.GMAIL_APP_PASSWORD = "app-password";
    mockUpdate.mockResolvedValue(undefined);
    mockSendMail.mockResolvedValue({ messageId: "m1" });
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
});

describe("sendFeedbackReply — 비로그인 공개 문의", () => {
    it("문의자 이메일로 답변을 보내고, 푸시·앱 내 알림은 만들지 않는다", async () => {
        seed(PUBLIC);
        const res = await call(superAdmin({ feedbackId: "fb-1", replyText: "초대 코드를 받아\n가입하시면 됩니다." }));

        expect(res).toEqual({ success: true, channel: "email" });
        expect(mockSendMail).toHaveBeenCalledTimes(1);
        const mail = mockSendMail.mock.calls[0][0];
        expect(mail.to).toBe("asker@example.com");
        expect(mail.html).toContain("초대 코드를 받아<br>가입하시면 됩니다.");
        expect(mockPush).not.toHaveBeenCalled();
        expect(mockInApp).not.toHaveBeenCalled();
        expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: "resolved", replyChannel: "email" }));
    });

    it("문의자가 적은 이름·문의는 메일 HTML 에서 이스케이프된다", async () => {
        seed(PUBLIC);
        await call(superAdmin({ feedbackId: "fb-1", replyText: "답변" }));
        const { html } = mockSendMail.mock.calls[0][0];
        expect(html).not.toContain("<script>");
        expect(html).not.toContain("<b>문의</b>");
        expect(html).toContain("&lt;script&gt;");
    });

    it("메일이 실패하면 답변을 저장하지 않는다 — 다시 보낼 수 있어야 한다", async () => {
        seed(PUBLIC);
        mockSendMail.mockRejectedValue(new Error("SMTP down"));
        await expect(call(superAdmin({ feedbackId: "fb-1", replyText: "답변" }))).rejects.toMatchObject({ code: "unavailable" });
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it("메일 설정이 없으면 저장하지 않고 실패를 알린다", async () => {
        seed(PUBLIC);
        delete process.env.GMAIL_APP_PASSWORD;
        await expect(call(superAdmin({ feedbackId: "fb-1", replyText: "답변" }))).rejects.toMatchObject({ code: "unavailable" });
        expect(mockSendMail).not.toHaveBeenCalled();
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it("문의자 이메일이 없거나 이상하면 보내지도 저장하지도 않는다", async () => {
        for (const userEmail of [undefined, "", "not-an-email", "a@b"]) {
            seed({ ...PUBLIC, userEmail });
            await expect(call(superAdmin({ feedbackId: "fb-1", replyText: "답변" }))).rejects.toMatchObject({ code: "failed-precondition" });
        }
        expect(mockSendMail).not.toHaveBeenCalled();
        expect(mockUpdate).not.toHaveBeenCalled();
    });
});

describe("sendFeedbackReply — 로그인 사용자의 건의", () => {
    it("답변을 저장하고 푸시 + 앱 내 알림을 보낸다 (메일은 보내지 않는다)", async () => {
        seed({ authorUid: "emp-1", organizationId: "org-1", status: "unread" });
        const res = await call(superAdmin({ feedbackId: "fb-2", replyText: "확인했습니다." }));

        expect(res).toEqual({ success: true, channel: "app" });
        expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: "resolved", replyChannel: "app" }));
        expect(mockPush).toHaveBeenCalledWith("emp-1", expect.objectContaining({ title: "의견에 답변이 도착했습니다" }));
        expect(mockInApp).toHaveBeenCalledWith("emp-1", "feedback_reply", expect.any(String), "확인했습니다.", "org-1");
        expect(mockSendMail).not.toHaveBeenCalled();
    });
});

describe("sendFeedbackReply — 마크다운 답변", () => {
    const MD_REPLY = "## 안내\n**초대 코드**를 받아 가입하세요.\n- 관리자에게 요청\n- [도움말](https://example.com/faq) 참고";

    it("이메일 HTML 은 서식대로, 텍스트 본문은 기호를 걷은 평문으로 보낸다", async () => {
        seed(PUBLIC);
        await call(superAdmin({ feedbackId: "fb-1", replyText: MD_REPLY }));
        const { html, text } = mockSendMail.mock.calls[0][0];
        expect(html).toContain("<strong>초대 코드</strong>");
        expect(html).toContain("<ul");
        expect(html).toContain('<a href="https://example.com/faq"');
        expect(html).not.toContain("**");
        expect(text).toContain("초대 코드를 받아 가입하세요.");
        expect(text).toContain("• 관리자에게 요청");
        expect(text).not.toMatch(/\*\*|##|\]\(/);
    });

    it("문의에 적힌 위험한 링크·HTML 은 메일에서 링크·태그가 되지 않는다", async () => {
        seed({ ...PUBLIC, message: "[여기](javascript:alert(1)) <img src=x onerror=alert(1)>" });
        await call(superAdmin({ feedbackId: "fb-1", replyText: "답변" }));
        const { html } = mockSendMail.mock.calls[0][0];
        expect(html).not.toContain('href="javascript');
        expect(html).not.toContain("<img");
        expect(html).toContain("&lt;img");
    });

    it("푸시 미리보기는 평문(80자 자르기), 앱 내 알림은 마크다운 원문 그대로", async () => {
        seed({ authorUid: "emp-1", organizationId: "org-1", status: "unread" });
        await call(superAdmin({ feedbackId: "fb-2", replyText: MD_REPLY }));
        const body: string = mockPush.mock.calls[0][1].body;
        expect(body).not.toMatch(/\*\*|##|\]\(|\n/);
        expect(body.startsWith("안내 초대 코드를 받아 가입하세요.")).toBe(true);
        expect(mockInApp).toHaveBeenCalledWith("emp-1", "feedback_reply", expect.any(String), MD_REPLY, "org-1");
    });

    it("긴 답변의 푸시 미리보기는 기호를 걷은 뒤 80자에서 자른다", () => {
        const preview = replyPushPreview(`**${"가".repeat(100)}**`);
        expect(preview).toBe(`${"가".repeat(80)}...`);
    });
});

describe("sendFeedbackReply — 공통 경계", () => {
    it("이미 답변한 의견은 다시 보내지 않는다", async () => {
        seed({ ...PUBLIC, status: "resolved" });
        await expect(call(superAdmin({ feedbackId: "fb-1", replyText: "답변" }))).rejects.toMatchObject({ code: "already-exists" });
        expect(mockSendMail).not.toHaveBeenCalled();
    });

    it("superAdmin 만 답변할 수 있다", async () => {
        seed(PUBLIC);
        await expect(call({ auth: { uid: "a", token: { role: "admin" } }, data: { feedbackId: "fb-1", replyText: "x" } }))
            .rejects.toMatchObject({ code: "permission-denied" });
        expect(mockSendMail).not.toHaveBeenCalled();
    });
});
