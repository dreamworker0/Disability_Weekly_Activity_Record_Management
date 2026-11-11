/**
 * sendApprovalSideEffects 단위 테스트 — 자동 승인 확정 뒤 부수효과.
 *
 * 승인은 호출자가 트랜잭션으로 이미 확정했다. 이 함수는 "알리기" 만 한다. 그래서 못 박는 것:
 *  1. 기관 admin 의 organizationStatus 전환 + 앱 내 알림 (users 격리 필드는 organizationId)
 *  2. 알림톡을 먼저 보내고, 성공하면 이메일은 보내지 않는다 — 같은 안내가 두 번 가지 않는다
 *  3. 알림톡이 실패하거나(결과/예외) 전화번호가 없으면 이메일로 폴백한다
 *  4. 둘 다 실패하면 captureError 로 보고한다 (신청자가 승인 사실을 모르는 상태)
 *  5. 어느 단계가 실패해도 던지지 않는다 — 승인은 되돌리지 않는다
 */
const mockAdminQueryGet = jest.fn();
const mockNotifAdd = jest.fn();
const mockAlimtalk = jest.fn();
const mockEmail = jest.fn();
const mockCaptureError = jest.fn();
const mockCaptureWarning = jest.fn();

jest.mock("firebase-admin/firestore", () => {
    const makeUsersQuery = (filters: unknown[][]): unknown => ({
        where: (field: string, op: string, value: unknown) => makeUsersQuery([...filters, [field, op, value]]),
        get: () => mockAdminQueryGet(filters),
    });
    return {
        getFirestore: () => ({
            collection: (name: string) =>
                name === "notifications" ? { add: (...a: unknown[]) => mockNotifAdd(...a) } : makeUsersQuery([]),
        }),
        FieldValue: { serverTimestamp: () => "SERVER_TS" },
    };
});
jest.mock("../utils/sendAlimtalk", () => ({
    sendApprovalAlimtalk: (...a: unknown[]) => mockAlimtalk(...a),
}));
jest.mock("../utils/sendApprovalEmail", () => ({
    sendApprovalEmailHelper: (...a: unknown[]) => mockEmail(...a),
}));
jest.mock("../utils/sentry", () => ({
    captureError: (...a: unknown[]) => mockCaptureError(...a),
    captureWarning: (...a: unknown[]) => mockCaptureWarning(...a),
}));

import { sendApprovalSideEffects } from "../utils/sendApprovalSideEffects";

const ORG = {
    name: "행복복지관",
    applicantName: "김신청",
    applicantPhone: "010-1234-5678",
    applicantEmail: "applicant@example.com",
};

function adminDoc(id: string, update = jest.fn().mockResolvedValue(undefined)) {
    return { id, ref: { update } };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockAdminQueryGet.mockResolvedValue({ docs: [] });
    mockNotifAdd.mockResolvedValue({ id: "n1" });
    mockAlimtalk.mockResolvedValue({ success: true });
    mockEmail.mockResolvedValue({ success: true });
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe("sendApprovalSideEffects — 기관 admin 상태 전환·알림", () => {
    it("이 기관의 admin 만 조회한다 (users 격리 필드는 organizationId)", async () => {
        await sendApprovalSideEffects("org-1", ORG, "ABCDEF");

        expect(mockAdminQueryGet).toHaveBeenCalledWith([
            ["organizationId", "==", "org-1"],
            ["role", "==", "admin"],
        ]);
    });

    it("admin 마다 organizationStatus 를 approved 로 바꾸고 앱 내 알림을 하나씩 만든다", async () => {
        const a1 = adminDoc("admin-1");
        const a2 = adminDoc("admin-2");
        mockAdminQueryGet.mockResolvedValue({ docs: [a1, a2] });

        await sendApprovalSideEffects("org-1", ORG, "ABCDEF");

        expect(a1.ref.update).toHaveBeenCalledWith({ organizationStatus: "approved" });
        expect(a2.ref.update).toHaveBeenCalledWith({ organizationStatus: "approved" });
        expect(mockNotifAdd).toHaveBeenCalledTimes(2);
        expect(mockNotifAdd).toHaveBeenCalledWith({
            targetUid: "admin-1",
            type: "approval",
            title: "기관 승인 완료",
            message: "행복복지관 기관이 승인되었습니다. 초대 코드: ABCDEF",
            organizationId: "org-1",
            read: false,
            createdAt: "SERVER_TS",
        });
        expect(mockNotifAdd.mock.calls[1][0]).toMatchObject({ targetUid: "admin-2", organizationId: "org-1" });
    });

    it("익명 신청 단계(admin 없음)에서는 알림을 만들지 않는다", async () => {
        await sendApprovalSideEffects("org-1", ORG, "ABCDEF");

        expect(mockNotifAdd).not.toHaveBeenCalled();
        // 신청자 안내는 그대로 나간다
        expect(mockAlimtalk).toHaveBeenCalledTimes(1);
    });

    it("admin 갱신이 실패해도 보고만 하고 신청자 안내는 계속한다", async () => {
        const err = new Error("users update failed");
        mockAdminQueryGet.mockResolvedValue({ docs: [adminDoc("admin-1", jest.fn().mockRejectedValue(err))] });

        await expect(sendApprovalSideEffects("org-1", ORG, "ABCDEF")).resolves.toBeUndefined();

        expect(mockCaptureError).toHaveBeenCalledWith(err, {
            context: "sendApprovalSideEffects:notifyAdmins",
            orgId: "org-1",
        });
        expect(mockAlimtalk).toHaveBeenCalledTimes(1);
    });

    it("admin 조회 자체가 실패해도 신청자 안내는 계속한다", async () => {
        mockAdminQueryGet.mockRejectedValue(new Error("query failed"));

        await sendApprovalSideEffects("org-1", ORG, "ABCDEF");

        expect(mockCaptureError).toHaveBeenCalledTimes(1);
        expect(mockAlimtalk).toHaveBeenCalledTimes(1);
    });
});

describe("sendApprovalSideEffects — 알림톡 → 이메일 폴백", () => {
    it("알림톡이 성공하면 이메일은 보내지 않는다 (중복 안내 없음)", async () => {
        await sendApprovalSideEffects("org-1", ORG, "ABCDEF", "AutoApprove");

        expect(mockAlimtalk).toHaveBeenCalledTimes(1);
        expect(mockAlimtalk).toHaveBeenCalledWith("010-1234-5678", "김신청", "행복복지관", "ABCDEF");
        expect(mockEmail).not.toHaveBeenCalled();
        expect(mockCaptureWarning).not.toHaveBeenCalled();
        expect(mockCaptureError).not.toHaveBeenCalled();
    });

    it("신청자명이 없으면 기관명으로, 기관명도 없으면 '기관' 으로 부른다", async () => {
        await sendApprovalSideEffects("org-1", { applicantPhone: "01011112222", name: "행복복지관" }, "ABCDEF");
        expect(mockAlimtalk).toHaveBeenLastCalledWith("01011112222", "행복복지관", "행복복지관", "ABCDEF");

        await sendApprovalSideEffects("org-1", { applicantPhone: "01011112222" }, "ABCDEF");
        expect(mockAlimtalk).toHaveBeenLastCalledWith("01011112222", "기관", "기관", "ABCDEF");
    });

    it("알림톡이 실패 결과를 돌려주면 경고를 남기고 이메일로 한 번 폴백한다", async () => {
        mockAlimtalk.mockResolvedValue({ success: false, code: -99, message: "템플릿 불일치" });

        await sendApprovalSideEffects("org-1", ORG, "ABCDEF");

        expect(mockCaptureWarning).toHaveBeenCalledWith(
            "Auto-approval alimtalk failed - triggering email fallback",
            { orgId: "org-1", centerName: "행복복지관", alimtalkErrorCode: -99, alimtalkErrorMessage: "템플릿 불일치" },
        );
        expect(mockEmail).toHaveBeenCalledTimes(1);
        expect(mockEmail).toHaveBeenCalledWith("applicant@example.com", "행복복지관", "ABCDEF", "김신청");
        // 폴백이 성공했으니 오류 보고는 없다
        expect(mockCaptureError).not.toHaveBeenCalled();
    });

    it("알림톡이 예외를 던져도 이메일로 폴백한다", async () => {
        mockAlimtalk.mockRejectedValue(new Error("proxy down"));

        await expect(sendApprovalSideEffects("org-1", ORG, "ABCDEF")).resolves.toBeUndefined();

        expect(mockEmail).toHaveBeenCalledTimes(1);
    });

    it("전화번호가 없으면 알림톡을 시도하지 않고 바로 이메일로 보낸다", async () => {
        await sendApprovalSideEffects("org-1", { ...ORG, applicantPhone: undefined }, "ABCDEF");

        expect(mockAlimtalk).not.toHaveBeenCalled();
        expect(mockEmail).toHaveBeenCalledTimes(1);
    });

    it("알림톡·이메일이 모두 실패하면 captureError 로 보고한다", async () => {
        mockAlimtalk.mockResolvedValue({ success: false, code: -1, message: "fail" });
        mockEmail.mockResolvedValue({ success: false, message: "SMTP auth failed" });

        await expect(sendApprovalSideEffects("org-1", ORG, "ABCDEF")).resolves.toBeUndefined();

        expect(mockCaptureError).toHaveBeenCalledTimes(1);
        const [err, ctx] = mockCaptureError.mock.calls[0];
        expect(err).toBeInstanceOf(Error);
        expect((err as Error).message).toBe("Auto-approval: alimtalk and email both failed");
        expect(ctx).toEqual({ orgId: "org-1", centerName: "행복복지관", emailErrorMessage: "SMTP auth failed" });
        // 재시도로 중복 발송하지 않는다
        expect(mockAlimtalk).toHaveBeenCalledTimes(1);
        expect(mockEmail).toHaveBeenCalledTimes(1);
    });

    it("이메일 헬퍼가 예외를 던져도 함수는 던지지 않는다", async () => {
        mockAlimtalk.mockResolvedValue({ success: false });
        mockEmail.mockRejectedValue(new Error("transporter crashed"));

        await expect(sendApprovalSideEffects("org-1", ORG, "ABCDEF")).resolves.toBeUndefined();
        expect(mockEmail).toHaveBeenCalledTimes(1);
    });

    it("전화번호·이메일이 모두 없으면 아무것도 보내지 않는다", async () => {
        await sendApprovalSideEffects("org-1", { name: "행복복지관" }, "ABCDEF");

        expect(mockAlimtalk).not.toHaveBeenCalled();
        expect(mockEmail).not.toHaveBeenCalled();
    });

    // 예전에는 전화번호가 있는데 알림톡이 실패하고 이메일이 없으면 "전화번호/이메일 모두 없음" 이라는
    // 사실과 다른 경고만 남고 오류 보고가 없었다 — 자동 승인에는 결과를 볼 운영자가 없어 조용히 묻혔다.
    it("알림톡 실패 + 이메일 없음이면 '안내 불가' 를 captureError 로 보고한다", async () => {
        mockAlimtalk.mockResolvedValue({ success: false, code: "E1", message: "발송 실패" });
        await sendApprovalSideEffects("org-1", { name: "행복복지관", applicantPhone: "010-1234-5678" }, "ABCDEF");

        expect(mockEmail).not.toHaveBeenCalled();
        expect(mockCaptureError).toHaveBeenCalledWith(
            expect.objectContaining({ message: "Auto-approval: alimtalk failed and no email for fallback" }),
            expect.objectContaining({ orgId: "org-1" }),
        );
    });

    it("알림톡이 예외를 던지면 경고로 남기고 이메일로 폴백한다", async () => {
        mockAlimtalk.mockRejectedValue(new Error("proxy down"));
        mockEmail.mockResolvedValue({ success: true });
        await sendApprovalSideEffects("org-1", { name: "행복복지관", applicantPhone: "010-1234-5678", applicantEmail: "a@example.com" }, "ABCDEF");

        expect(mockCaptureWarning).toHaveBeenCalledWith(expect.stringContaining("threw"), expect.objectContaining({ orgId: "org-1" }));
        expect(mockEmail).toHaveBeenCalledTimes(1);
        expect(mockCaptureError).not.toHaveBeenCalled();
    });

    it("이메일 발송이 예외를 던지면 오류로 보고한다", async () => {
        mockAlimtalk.mockResolvedValue({ success: false });
        mockEmail.mockRejectedValue(new Error("SMTP crashed"));
        await sendApprovalSideEffects("org-1", { name: "행복복지관", applicantPhone: "010-1234-5678", applicantEmail: "a@example.com" }, "ABCDEF");

        expect(mockCaptureError).toHaveBeenCalledWith(
            expect.objectContaining({ message: "Auto-approval: alimtalk failed and email threw" }),
            expect.objectContaining({ emailErrorMessage: "SMTP crashed" }),
        );
    });
});
