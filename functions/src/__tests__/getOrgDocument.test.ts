/**
 * getOrgDocument 단위 테스트 — 증빙서류 열람의 경계.
 *
 * 예전에는 다운로드 토큰 URL 을 문서에 저장해, 링크만 있으면 storage.rules 를 거치지 않고
 * 고유번호증을 열 수 있었다. 이제 이 콜러블만 파일을 내준다. 못 박는 것:
 *  1. superAdmin 만 — claims 와 문서 역할을 둘 다 본다, 비활성 계정은 거부
 *  2. 경로는 기관 문서에서 읽고 **그 기관의 uniqueNumberImage.{jpg,pdf}** 만 내준다
 *     (문서 값이 다른 기관·다른 파일을 가리켜도 Admin SDK 로 읽지 않는다)
 *  3. 예전 토큰 URL 형태의 문서도 열린다(정리 스크립트를 돌리기 전 데이터)
 *  4. 파기된 서류는 not-found 로 안내한다
 */
type Result = { base64: string; mimeType: string };
type CallHandler = (request: unknown) => Promise<Result>;

const mockUserGet = jest.fn();
const mockOrgGet = jest.fn();
const mockAssertActive = jest.fn();
const mockRateLimit = jest.fn();
const mockFile = jest.fn();
const mockExists = jest.fn();
const mockDownload = jest.fn();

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
    getFirestore: () => ({
        collection: (name: string) => ({
            doc: (id: string) => ({ id, get: name === "users" ? mockUserGet : mockOrgGet }),
        }),
    }),
}));

jest.mock("firebase-admin/storage", () => ({
    getStorage: () => ({
        bucket: () => ({
            file: (path: string) => {
                mockFile(path);
                return { exists: mockExists, download: mockDownload };
            },
        }),
    }),
}));

jest.mock("../utils/rateLimit", () => ({ checkRateLimitByUid: (...a: unknown[]) => mockRateLimit(...a) }));
jest.mock("../utils/constants", () => ({
    getRateLimits: jest.fn().mockResolvedValue({ max: 120, windowSec: 3600 }),
}));
jest.mock("../utils/callerGuard", () => ({ assertCallerActive: (...a: unknown[]) => mockAssertActive(...a) }));
jest.mock("../utils/helpers", () => ({ log: jest.fn(), wrapHandler: (_name: string, h: unknown) => h, ALREADY_REPORTED: { reported: true } }));

import { getOrgDocument } from "../api/getOrgDocument";

const call = getOrgDocument as unknown as CallHandler;

function request(role = "superAdmin", data: Record<string, unknown> = { orgId: "org-1" }) {
    return { auth: { uid: "sa-1", token: { role } }, data };
}

function seed({ callerRole = "superAdmin", stored = "organizations/org-1/uniqueNumberImage.jpg" as string | null, orgExists = true } = {}) {
    mockUserGet.mockResolvedValue({ data: () => ({ role: callerRole, status: "active" }) });
    mockOrgGet.mockResolvedValue({
        exists: orgExists,
        data: () => (orgExists ? { uniqueNumberImageUrl: stored ?? undefined } : undefined),
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    mockAssertActive.mockResolvedValue(undefined);
    mockRateLimit.mockResolvedValue(undefined);
    mockExists.mockResolvedValue([true]);
    mockDownload.mockResolvedValue([Buffer.from("image-bytes")]);
});

describe("getOrgDocument", () => {
    it("superAdmin 에게 그 기관의 증빙서류를 base64 로 내준다", async () => {
        seed();
        const res = await call(request());
        expect(mockFile).toHaveBeenCalledWith("organizations/org-1/uniqueNumberImage.jpg");
        expect(res).toEqual({ base64: Buffer.from("image-bytes").toString("base64"), mimeType: "image/jpeg" });
    });

    it("PDF 는 application/pdf 로 내준다", async () => {
        seed({ stored: "organizations/org-1/uniqueNumberImage.pdf" });
        await expect(call(request())).resolves.toMatchObject({ mimeType: "application/pdf" });
    });

    it("예전 토큰 URL 형태의 문서도 경로로 바꿔 연다", async () => {
        seed({
            stored: "https://firebasestorage.googleapis.com/v0/b/bucket/o/organizations%2Forg-1%2FuniqueNumberImage.jpg?alt=media&token=abc",
        });
        await call(request());
        expect(mockFile).toHaveBeenCalledWith("organizations/org-1/uniqueNumberImage.jpg");
    });

    it.each([
        ["다른 기관 폴더", "organizations/org-2/uniqueNumberImage.jpg"],
        ["같은 기관의 다른 파일", "organizations/org-1/other.jpg"],
        ["경로 탈출", "organizations/org-1/../org-2/uniqueNumberImage.jpg"],
        ["기관 폴더 밖", "feedbacks/x/uniqueNumberImage.jpg"],
    ])("문서 값이 %s 를 가리키면 읽지 않는다", async (_label, stored) => {
        seed({ stored });
        await expect(call(request())).rejects.toMatchObject({ code: "failed-precondition" });
        expect(mockFile).not.toHaveBeenCalled();
    });

    it("보존기간이 지나 비운 문서는 not-found 로 안내한다", async () => {
        seed({ stored: "" });
        await expect(call(request())).rejects.toMatchObject({ code: "not-found" });
        expect(mockFile).not.toHaveBeenCalled();
    });

    it("없는 기관은 not-found", async () => {
        seed({ orgExists: false });
        await expect(call(request())).rejects.toMatchObject({ code: "not-found" });
    });

    it("파일이 이미 지워졌으면 not-found", async () => {
        seed();
        mockExists.mockResolvedValue([false]);
        await expect(call(request())).rejects.toMatchObject({ code: "not-found" });
        expect(mockDownload).not.toHaveBeenCalled();
    });

    it("비로그인은 unauthenticated", async () => {
        await expect(call({ data: { orgId: "org-1" } })).rejects.toMatchObject({ code: "unauthenticated" });
    });

    it.each(["admin", "employee"])("claims 가 %s 면 거부한다 — 자기 기관 서류라도", async (role) => {
        seed();
        await expect(call(request(role))).rejects.toMatchObject({ code: "permission-denied" });
        expect(mockRateLimit).not.toHaveBeenCalled();
        expect(mockFile).not.toHaveBeenCalled();
    });

    it("claims 는 superAdmin 이어도 문서 역할이 강등됐으면 거부한다 (claims 지연)", async () => {
        seed({ callerRole: "admin" });
        await expect(call(request())).rejects.toMatchObject({ code: "permission-denied" });
        expect(mockFile).not.toHaveBeenCalled();
    });

    it("비활성 계정의 남은 토큰으로는 부를 수 없다", async () => {
        seed();
        mockAssertActive.mockRejectedValue(Object.assign(new Error("비활성"), { code: "permission-denied" }));
        await expect(call(request())).rejects.toMatchObject({ code: "permission-denied" });
        expect(mockFile).not.toHaveBeenCalled();
    });

    it("레이트리밋을 uid 로 건다", async () => {
        seed();
        await call(request());
        expect(mockRateLimit).toHaveBeenCalledWith("getOrgDocument", "sa-1", 120, 3600);
    });

    it("orgId 에 경로 구분자를 넣을 수 없다", async () => {
        seed();
        await expect(call(request("superAdmin", { orgId: "a/b" }))).rejects.toMatchObject({ code: "invalid-argument" });
        expect(mockFile).not.toHaveBeenCalled();
    });
});
