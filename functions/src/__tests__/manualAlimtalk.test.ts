/**
 * sendManualApprovalAlimtalk · sendManualRejectionAlimtalk 단위 테스트.
 *
 * 둘 다 superAdmin 이 신청 관리 화면에서 부르는 **유료·비멱등** 발송이다. 그래서 못 박는 것:
 *  1. superAdmin(claims) 만 — 로그인·역할 확인이 레이트리밋·문서 조회보다 먼저다
 *  2. 레이트리밋은 manualAlimtalk 설정으로 uid 단위에 건다 (연타 = 신청자에게 중복 알림톡)
 *  3. 기관 문서가 없으면 not-found, orgId 에 경로 구분자를 넣을 수 없다
 *  4. 승인: 알림톡 성공 / 실패 → 이메일 폴백 / 둘 다 실패(captureError) — 각 경로에서 발송은 1회
 *  5. 반려: 사유는 클라이언트가 아니라 **문서의 rejectionReason** 을 쓴다, 이메일 폴백 없음, 실패는 그대로 돌려준다
 */
type CallResult = { success: boolean; message: string; fallbackUsed?: string };
type CallHandler = (request: unknown) => Promise<CallResult>;

const mockOrgGet = jest.fn();
const mockDocPath = jest.fn();
const mockRateLimit = jest.fn();
const mockGetRateLimits = jest.fn();
const mockApprovalAlimtalk = jest.fn();
const mockRejectionAlimtalk = jest.fn();
const mockEmail = jest.fn();
const mockCaptureError = jest.fn();
const mockCaptureWarning = jest.fn();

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
jest.mock("firebase-functions/params", () => ({ defineSecret: () => ({ value: () => "x" }) }));
jest.mock("firebase-admin/firestore", () => {
    /** formatAppliedDate 의 instanceof 판정용 최소 Timestamp */
    class Timestamp {
        constructor(private readonly d: Date) {}
        toDate() {
            return this.d;
        }
    }
    return {
        Timestamp,
        getFirestore: () => ({
            doc: (path: string) => {
                mockDocPath(path);
                return { path, get: () => mockOrgGet(path) };
            },
        }),
    };
});
jest.mock("../utils/rateLimit", () => ({ checkRateLimitByUid: (...a: unknown[]) => mockRateLimit(...a) }));
jest.mock("../utils/constants", () => ({ getRateLimits: (...a: unknown[]) => mockGetRateLimits(...a) }));
// wrapHandler 는 핸들러를 그대로 돌려준다 — 래퍼 동작은 wrapHandlerReporting.test 가 본다.
jest.mock("../utils/helpers", () => ({ log: jest.fn(), wrapHandler: (_name: string, h: unknown) => h, ALREADY_REPORTED: { reported: true } }));
jest.mock("../utils/sendAlimtalk", () => ({
    sendApprovalAlimtalk: (...a: unknown[]) => mockApprovalAlimtalk(...a),
    sendRejectionAlimtalk: (...a: unknown[]) => mockRejectionAlimtalk(...a),
}));
jest.mock("../utils/sendApprovalEmail", () => ({
    sendApprovalEmailHelper: (...a: unknown[]) => mockEmail(...a),
}));
jest.mock("../utils/sentry", () => ({
    captureError: (...a: unknown[]) => mockCaptureError(...a),
    captureWarning: (...a: unknown[]) => mockCaptureWarning(...a),
}));

import { sendManualApprovalAlimtalk } from "../utils/sendManualApprovalAlimtalk";
import { sendManualRejectionAlimtalk } from "../utils/sendManualRejectionAlimtalk";
import { Timestamp } from "firebase-admin/firestore";

const approve = sendManualApprovalAlimtalk as unknown as CallHandler;
const reject = sendManualRejectionAlimtalk as unknown as CallHandler;

function request(role = "superAdmin", data: Record<string, unknown> = { orgId: "org-1" }) {
    return { auth: { uid: "sa-1", token: { role } }, data };
}

function seedOrg(org: Record<string, unknown> | null) {
    mockOrgGet.mockResolvedValue({ exists: org !== null, data: () => (org ? { ...org } : undefined) });
}

const APPROVED_ORG = {
    status: "approved",
    name: "행복복지관",
    applicantName: "김신청",
    applicantPhone: "010-1234-5678",
    applicantEmail: "applicant@example.com",
    inviteCode: "ABCDEF",
};

/** 2026-07-27T16:00:00Z = KST 2026-07-28 01:00 — UTC 로 포맷하면 하루 밀린다 */
const CREATED_AT_UTC = new Date("2026-07-27T16:00:00Z");

const REJECTED_ORG = {
    status: "rejected",
    name: "행복복지관",
    applicantName: "김신청",
    applicantPhone: "010-1234-5678",
    applicantEmail: "applicant@example.com",
    rejectionReason: "  고유번호증 사본이 흐립니다.  ",
    createdAt: new (Timestamp as unknown as new (d: Date) => unknown)(CREATED_AT_UTC),
};

beforeEach(() => {
    jest.clearAllMocks();
    mockRateLimit.mockResolvedValue(undefined);
    mockGetRateLimits.mockResolvedValue({ max: 5, windowSec: 600 });
    mockApprovalAlimtalk.mockResolvedValue({ success: true, message: "발송 성공" });
    mockRejectionAlimtalk.mockResolvedValue({ success: true, message: "발송 성공" });
    mockEmail.mockResolvedValue({ success: true });
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe.each([
    ["sendManualApprovalAlimtalk", approve, APPROVED_ORG],
    ["sendManualRejectionAlimtalk", reject, REJECTED_ORG],
])("%s — 공통 경계", (fnName, call, org) => {
    it("비로그인은 unauthenticated — 레이트리밋·문서 조회 전에 막는다", async () => {
        seedOrg(org);
        await expect(call({ data: { orgId: "org-1" } })).rejects.toMatchObject({ code: "unauthenticated" });
        expect(mockRateLimit).not.toHaveBeenCalled();
        expect(mockOrgGet).not.toHaveBeenCalled();
    });

    it.each(["admin", "employee", undefined])("claims 역할이 %s 면 permission-denied", async (role) => {
        seedOrg(org);
        await expect(call({ auth: { uid: "u1", token: { role } }, data: { orgId: "org-1" } })).rejects.toMatchObject({
            code: "permission-denied",
        });
        expect(mockRateLimit).not.toHaveBeenCalled();
        expect(mockOrgGet).not.toHaveBeenCalled();
        expect(mockApprovalAlimtalk).not.toHaveBeenCalled();
        expect(mockRejectionAlimtalk).not.toHaveBeenCalled();
    });

    it("레이트리밋은 manualAlimtalk 설정으로 호출자 uid 에 건다", async () => {
        seedOrg(org);
        await call(request());

        expect(mockGetRateLimits).toHaveBeenCalledWith("manualAlimtalk");
        expect(mockRateLimit).toHaveBeenCalledWith(fnName, "sa-1", 5, 600);
        // 상한 확인이 문서 조회·발송보다 먼저다
        expect(mockRateLimit.mock.invocationCallOrder[0]).toBeLessThan(mockOrgGet.mock.invocationCallOrder[0]);
    });

    it("레이트리밋에 걸리면 문서를 읽지도 보내지도 않는다", async () => {
        seedOrg(org);
        mockRateLimit.mockRejectedValue(Object.assign(new Error("too many"), { code: "resource-exhausted" }));

        await expect(call(request())).rejects.toMatchObject({ code: "resource-exhausted" });
        expect(mockOrgGet).not.toHaveBeenCalled();
        expect(mockApprovalAlimtalk).not.toHaveBeenCalled();
        expect(mockRejectionAlimtalk).not.toHaveBeenCalled();
    });

    it("기관 문서가 없으면 not-found", async () => {
        seedOrg(null);
        await expect(call(request())).rejects.toMatchObject({ code: "not-found" });
        expect(mockApprovalAlimtalk).not.toHaveBeenCalled();
        expect(mockRejectionAlimtalk).not.toHaveBeenCalled();
    });

    it.each([{}, { orgId: "" }, { orgId: 123 }, { orgId: "a/b" }])(
        "orgId 가 올바르지 않으면 invalid-argument (%p)",
        async (data) => {
            seedOrg(org);
            await expect(call(request("superAdmin", data))).rejects.toMatchObject({ code: "invalid-argument" });
            expect(mockDocPath).not.toHaveBeenCalled();
        },
    );

    it("organizations/{orgId} 문서를 읽는다", async () => {
        seedOrg(org);
        await call(request());
        expect(mockDocPath).toHaveBeenCalledWith("organizations/org-1");
    });
});

describe("sendManualApprovalAlimtalk — 발송 경로", () => {
    it("알림톡이 성공하면 이메일은 보내지 않는다", async () => {
        seedOrg(APPROVED_ORG);

        const res = await approve(request());

        expect(res).toEqual({ success: true, message: "발송 성공" });
        expect(mockApprovalAlimtalk).toHaveBeenCalledTimes(1);
        expect(mockApprovalAlimtalk).toHaveBeenCalledWith("010-1234-5678", "김신청", "행복복지관", "ABCDEF");
        expect(mockEmail).not.toHaveBeenCalled();
        expect(mockCaptureWarning).not.toHaveBeenCalled();
    });

    it("프록시가 메시지를 주지 않으면 기본 성공 문구를 돌려준다", async () => {
        seedOrg(APPROVED_ORG);
        mockApprovalAlimtalk.mockResolvedValue({ success: true });

        const res = await approve(request());

        expect(res).toEqual({ success: true, message: "알림톡이 성공적으로 발송되었습니다." });
    });

    it("신청자명이 없으면 기관명으로 부른다", async () => {
        seedOrg({ ...APPROVED_ORG, applicantName: undefined });
        await approve(request());
        expect(mockApprovalAlimtalk).toHaveBeenCalledWith("010-1234-5678", "행복복지관", "행복복지관", "ABCDEF");
    });

    it("코드·연락처는 클라이언트가 아니라 기관 문서에서 읽는다", async () => {
        seedOrg(APPROVED_ORG);
        await approve(request("superAdmin", { orgId: "org-1", inviteCode: "HACKED", applicantPhone: "01099999999" }));
        expect(mockApprovalAlimtalk).toHaveBeenCalledWith("010-1234-5678", "김신청", "행복복지관", "ABCDEF");
    });

    it("알림톡이 실패하면 경고를 남기고 이메일로 한 번 폴백한다", async () => {
        seedOrg(APPROVED_ORG);
        mockApprovalAlimtalk.mockResolvedValue({ success: false, code: -99, message: "템플릿 불일치" });

        const res = await approve(request());

        expect(mockCaptureWarning).toHaveBeenCalledWith(
            "Alimtalk delivery failed - triggering email fallback",
            expect.objectContaining({ orgId: "org-1", alimtalkErrorCode: -99, alimtalkErrorMessage: "템플릿 불일치" }),
        );
        expect(mockEmail).toHaveBeenCalledTimes(1);
        expect(mockEmail).toHaveBeenCalledWith("applicant@example.com", "행복복지관", "ABCDEF", "김신청");
        expect(res).toMatchObject({ success: true, fallbackUsed: "email" });
        expect(mockCaptureError).not.toHaveBeenCalled();
        // 알림톡 재시도로 중복 발송하지 않는다
        expect(mockApprovalAlimtalk).toHaveBeenCalledTimes(1);
    });

    it("알림톡·이메일이 모두 실패하면 captureError 로 보고하고 실패를 돌려준다", async () => {
        seedOrg(APPROVED_ORG);
        mockApprovalAlimtalk.mockResolvedValue({ success: false, code: -1, message: "fail" });
        mockEmail.mockResolvedValue({ success: false, message: "SMTP auth failed" });

        const res = await approve(request());

        expect(res.success).toBe(false);
        expect(res.message).toContain("SMTP auth failed");
        expect(res).not.toHaveProperty("fallbackUsed");
        expect(mockCaptureError).toHaveBeenCalledTimes(1);
        const [err, ctx] = mockCaptureError.mock.calls[0];
        expect((err as Error).message).toBe("Alimtalk and Email Fallback both failed");
        expect(ctx).toMatchObject({ orgId: "org-1", emailErrorMessage: "SMTP auth failed" });
        expect(mockApprovalAlimtalk).toHaveBeenCalledTimes(1);
        expect(mockEmail).toHaveBeenCalledTimes(1);
    });

    it("알림톡이 실패했는데 이메일이 없으면 폴백 없이 실패를 돌려준다", async () => {
        seedOrg({ ...APPROVED_ORG, applicantEmail: undefined });
        mockApprovalAlimtalk.mockResolvedValue({ success: false, message: "fail" });

        const res = await approve(request());

        expect(res).toEqual({
            success: false,
            message: "알림톡 전송에 실패했으며, 이메일 백업을 발송할 신청자 이메일 정보가 없습니다.",
        });
        expect(mockEmail).not.toHaveBeenCalled();
        expect(mockCaptureWarning).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ applicantEmail: "N/A" }),
        );
    });

    it("전화번호가 없으면 아무것도 보내지 않고 실패를 돌려준다", async () => {
        seedOrg({ ...APPROVED_ORG, applicantPhone: undefined });

        const res = await approve(request());

        expect(res).toEqual({ success: false, message: "신청자 전화번호가 없습니다." });
        expect(mockApprovalAlimtalk).not.toHaveBeenCalled();
        expect(mockEmail).not.toHaveBeenCalled();
    });

    it("초대코드가 없으면(아직 승인 전) 보내지 않는다", async () => {
        seedOrg({ ...APPROVED_ORG, status: "pending", inviteCode: undefined });

        const res = await approve(request());

        expect(res).toEqual({ success: false, message: "초대코드가 없습니다." });
        expect(mockApprovalAlimtalk).not.toHaveBeenCalled();
    });

    // 예전에는 반려 콜러블과 달리 상태 가드가 없어, 초대코드가 남은 탈퇴·반려 기관에도
    // "승인됐습니다 + 초대코드" 알림톡이 나갔다.
    it.each(["withdrawn", "rejected", "deleted", "pending"])(
        "status 가 %s 인 기관에는 승인 알림톡을 보내지 않는다",
        async (status) => {
            seedOrg({ ...APPROVED_ORG, status });
            const res = await approve(request());
            expect(res).toEqual({ success: false, message: "승인된 기관만 승인 안내를 보낼 수 있습니다." });
            expect(mockApprovalAlimtalk).not.toHaveBeenCalled();
            expect(mockEmail).not.toHaveBeenCalled();
        },
    );
});

describe("sendManualRejectionAlimtalk — 발송 경로", () => {
    it("사유는 문서의 rejectionReason(trim) 을 쓰고, 클라이언트가 보낸 사유는 무시한다", async () => {
        seedOrg(REJECTED_ORG);

        const res = await reject(request("superAdmin", { orgId: "org-1", rejectionReason: "클라이언트가 바꾼 사유" }));

        expect(res).toEqual({ success: true, message: "발송 성공" });
        expect(mockRejectionAlimtalk).toHaveBeenCalledTimes(1);
        expect(mockRejectionAlimtalk).toHaveBeenCalledWith(
            "010-1234-5678",
            "김신청",
            "행복복지관",
            "2026.07.28",
            "고유번호증 사본이 흐립니다.",
        );
    });

    it("신청일자는 KST 로 포맷한다 — Date 로 저장된 값도 받는다", async () => {
        seedOrg({ ...REJECTED_ORG, createdAt: CREATED_AT_UTC });
        await reject(request());
        expect(mockRejectionAlimtalk.mock.calls[0][3]).toBe("2026.07.28");
    });

    it("신청일자를 알 수 없으면 '확인 불가' 로 보낸다", async () => {
        seedOrg({ ...REJECTED_ORG, createdAt: "2026-07-28" });
        await reject(request());
        expect(mockRejectionAlimtalk.mock.calls[0][3]).toBe("확인 불가");
    });

    it("신청자명이 없으면 기관명으로, 기관명도 없으면 '신청 기관' 으로 부른다", async () => {
        seedOrg({ ...REJECTED_ORG, applicantName: undefined, name: undefined });
        await reject(request());
        expect(mockRejectionAlimtalk.mock.calls[0].slice(1, 3)).toEqual(["신청 기관", "신청 기관"]);
    });

    it.each(["pending", "approved", "withdrawn"])("status 가 %s 면 반려 안내를 보내지 않는다", async (status) => {
        seedOrg({ ...REJECTED_ORG, status });

        const res = await reject(request());

        expect(res).toEqual({ success: false, message: "반려 상태인 기관만 반려 안내를 보낼 수 있습니다." });
        expect(mockRejectionAlimtalk).not.toHaveBeenCalled();
    });

    it("전화번호가 없으면 보내지 않는다", async () => {
        seedOrg({ ...REJECTED_ORG, applicantPhone: undefined });

        const res = await reject(request());

        expect(res).toEqual({ success: false, message: "신청자 전화번호가 없습니다." });
        expect(mockRejectionAlimtalk).not.toHaveBeenCalled();
    });

    it.each([undefined, "", "   "])("문서에 사유가 없으면(%p) 보내지 않는다 — 빈 변수는 알리고가 거부한다", async (reason) => {
        seedOrg({ ...REJECTED_ORG, rejectionReason: reason });

        const res = await reject(request("superAdmin", { orgId: "org-1", rejectionReason: "클라이언트 사유" }));

        expect(res).toEqual({ success: false, message: "반려 사유가 저장되어 있지 않아 발송하지 않았습니다." });
        expect(mockRejectionAlimtalk).not.toHaveBeenCalled();
    });

    it("알림톡이 실패하면 이메일 폴백 없이 경고만 남기고 실패를 돌려준다", async () => {
        seedOrg(REJECTED_ORG);
        mockRejectionAlimtalk.mockResolvedValue({ success: false, code: -99, message: "템플릿 불일치" });

        const res = await reject(request());

        expect(res).toEqual({ success: false, message: "템플릿 불일치" });
        expect(mockEmail).not.toHaveBeenCalled();
        expect(mockCaptureWarning).toHaveBeenCalledWith("Rejection alimtalk delivery failed (no fallback)", {
            orgId: "org-1",
            orgName: "행복복지관",
            alimtalkErrorCode: -99,
            alimtalkErrorMessage: "템플릿 불일치",
        });
        // 비멱등 — 재시도하지 않는다
        expect(mockRejectionAlimtalk).toHaveBeenCalledTimes(1);
    });

    it("실패 메시지가 없으면 기본 실패 문구를 돌려준다", async () => {
        seedOrg(REJECTED_ORG);
        mockRejectionAlimtalk.mockResolvedValue({ success: false });

        const res = await reject(request());

        expect(res).toEqual({ success: false, message: "반려 안내 알림톡 발송에 실패했습니다." });
    });

    it("성공 메시지가 없으면 기본 성공 문구를 돌려준다", async () => {
        seedOrg(REJECTED_ORG);
        mockRejectionAlimtalk.mockResolvedValue({ success: true });

        const res = await reject(request());

        expect(res).toEqual({ success: true, message: "반려 안내 알림톡을 발송했습니다." });
    });
});
