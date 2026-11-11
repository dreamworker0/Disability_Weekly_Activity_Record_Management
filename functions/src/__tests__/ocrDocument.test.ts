/**
 * ocrDocument — 비영리 증빙 서류 OCR 콜러블.
 *
 * 호출 1건이 Gemini OCR 비용이고, storagePath 를 받으면 **Admin SDK 로 Storage 규칙을 우회해**
 * 파일을 내려받는다. 그래서 못 박는 것:
 *  1. 로그인하지 않으면 아무것도 하지 않는다
 *  2. 레이트리밋은 failClosed 이고, 입력 검증보다 **먼저** 센다(잘못된 입력 반복도 한도에 걸린다)
 *  3. 입력 상한 — imageBase64 는 MAX_BASE64_SIZE, storagePath 1024자, orgName 200자
 *  4. storagePath 인가(IDOR 차단) — superAdmin · 같은 기관 claims · 그 기관 신청자 본인만
 *  5. 중복 고유번호 판정은 자기 기관을 제외한다
 *  6. OCR 실패는 내부 메시지를 숨긴 `internal` 로 바뀐다
 *
 * App Check(`enforceAppCheck: true`)는 onCall 옵션이라 런타임이 핸들러 앞에서 막는다 —
 * 핸들러 단위 테스트로는 볼 수 없어 옵션 값만 확인한다.
 */
type CallHandler = (request: unknown) => Promise<Record<string, unknown>>;

const MAX_B64 = 7 * 1024 * 1024;

const mockRateLimit = jest.fn();
const mockAnalyze = jest.fn();
const mockDownload = jest.fn();
const mockOrgGet = jest.fn();
const mockDupGet = jest.fn();
const mockWhere = jest.fn();
const onCallOptions: Array<Record<string, unknown>> = [];

jest.mock("firebase-functions/v2/https", () => {
    class HttpsError extends Error {
        code: string;
        constructor(code: string, message: string) {
            super(message);
            this.code = code;
        }
    }
    return {
        HttpsError,
        onCall: (opts: Record<string, unknown>, handler: CallHandler) => {
            onCallOptions.push(opts);
            return handler;
        },
    };
});
jest.mock("firebase-functions/params", () => ({ defineSecret: () => ({ value: () => "x" }) }));
// wrapHandler 는 핸들러를 그대로 돌려준다 — 래퍼 동작은 wrapHandlerReporting.test 가 본다.
jest.mock("../utils/helpers", () => ({ log: jest.fn(), wrapHandler: (_name: string, h: unknown) => h, ALREADY_REPORTED: { reported: true } }));
jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: () => ({
            doc: (id: string) => ({ get: () => mockOrgGet(id) }),
            where: (...a: unknown[]) => {
                mockWhere(...a);
                const chain = {
                    where: (...b: unknown[]) => {
                        mockWhere(...b);
                        return chain;
                    },
                    get: () => mockDupGet(),
                };
                return chain;
            },
        }),
    }),
}));
jest.mock("../utils/rateLimit", () => ({ checkRateLimitByUid: (...a: unknown[]) => mockRateLimit(...a) }));
jest.mock("../utils/constants", () => ({
    getRateLimits: jest.fn().mockResolvedValue({ max: 3, windowSec: 60 }),
    MAX_BASE64_SIZE: 7 * 1024 * 1024,
}));
// parseOrgStoragePath 는 실제 구현을 쓴다 — 어떤 경로가 거부되는지가 이 테스트의 관심사다.
jest.mock("firebase-admin/storage", () => ({ getStorage: jest.fn() }));
jest.mock("../utils/lazyDeps", () => ({ createGenAI: jest.fn() }));
jest.mock("../utils/orgDocumentOcr", () => {
    const actual = jest.requireActual("../utils/orgDocumentOcr");
    return {
        parseOrgStoragePath: actual.parseOrgStoragePath,
        analyzeOrgDocument: (...a: unknown[]) => mockAnalyze(...a),
        downloadFileAsBase64: (...a: unknown[]) => mockDownload(...a),
    };
});

import { ocrDocument } from "../api/ocrDocument";

const call = ocrDocument as unknown as CallHandler;

const OCR_RESULT = {
    documentType: "고유번호증",
    uniqueNumber: "123-80-45678",
    extractedName: "행복복지관",
    nameMatch: true,
    address: "서울시",
    aiVerified: true,
    nonProfit: true,
};

function req(data: unknown, token: Record<string, unknown> = {}, uid = "u-1") {
    return { auth: { uid, token }, data };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockRateLimit.mockResolvedValue(undefined);
    mockAnalyze.mockResolvedValue({ ...OCR_RESULT });
    mockDownload.mockResolvedValue({ base64: "ZG93bmxvYWRlZA==", mimeType: "application/pdf" });
    mockOrgGet.mockResolvedValue({ exists: false, data: () => undefined });
    mockDupGet.mockResolvedValue({ docs: [] });
    jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

describe("ocrDocument — 함수 옵션", () => {
    it("App Check 를 강제하고, 상시 워밍(minInstances)을 켜지 않는다(R4)", () => {
        expect(onCallOptions[0]).toMatchObject({ enforceAppCheck: true, minInstances: 0 });
    });
});

describe("ocrDocument — 인증·레이트리밋", () => {
    it("로그인하지 않으면 unauthenticated 로 거부하고 아무것도 부르지 않는다", async () => {
        await expect(call({ data: { imageBase64: "abc" } })).rejects.toMatchObject({ code: "unauthenticated" });
        expect(mockRateLimit).not.toHaveBeenCalled();
        expect(mockAnalyze).not.toHaveBeenCalled();
    });

    it("uid 기준 ocrDocument 한도를 failClosed 로 센다", async () => {
        await call(req({ imageBase64: "abc" }));
        expect(mockRateLimit).toHaveBeenCalledWith("ocrDocument", "u-1", 3, 60, { failClosed: true });
    });

    it("한도 초과(또는 저장소 장애)면 그 오류를 전파하고 OCR 을 하지 않는다", async () => {
        const { HttpsError } = jest.requireMock("firebase-functions/v2/https");
        mockRateLimit.mockRejectedValue(new HttpsError("resource-exhausted", "요청이 너무 많습니다."));

        await expect(call(req({ imageBase64: "abc" }))).rejects.toMatchObject({ code: "resource-exhausted" });
        expect(mockDownload).not.toHaveBeenCalled();
        expect(mockAnalyze).not.toHaveBeenCalled();
    });

    it("레이트리밋은 입력 검증보다 먼저 센다 — 잘못된 입력 반복도 한도에 걸린다", async () => {
        await expect(call(req({}))).rejects.toMatchObject({ code: "invalid-argument" });
        expect(mockRateLimit).toHaveBeenCalledTimes(1);
    });
});

describe("ocrDocument — 입력 검증", () => {
    it("storagePath·imageBase64 가 둘 다 없으면 거부한다", async () => {
        await expect(call(req({ orgName: "행복복지관" }))).rejects.toMatchObject({
            code: "invalid-argument",
            message: "storagePath 또는 imageBase64가 필요합니다.",
        });
        expect(mockAnalyze).not.toHaveBeenCalled();
    });

    it("콜러블 SDK 가 undefined 를 null 로 바꿔 보내도 '없음' 으로 받는다", async () => {
        await expect(call(req({ storagePath: null, imageBase64: null }))).rejects.toMatchObject({
            message: "storagePath 또는 imageBase64가 필요합니다.",
        });
        await expect(call(req({ storagePath: null, imageBase64: "abc", mimeType: null, orgName: null }))).resolves.toBeTruthy();
    });

    it("imageBase64 가 MAX_BASE64_SIZE 를 넘으면 OCR 전에 거부한다", async () => {
        await expect(call(req({ imageBase64: "A".repeat(MAX_B64 + 1) }))).rejects.toMatchObject({
            code: "invalid-argument",
            message: "이미지 크기가 너무 큽니다 (최대 5MB).",
        });
        expect(mockAnalyze).not.toHaveBeenCalled();
    });

    it("imageBase64 가 정확히 MAX_BASE64_SIZE 면 통과한다 (경계값)", async () => {
        await expect(call(req({ imageBase64: "A".repeat(MAX_B64) }))).resolves.toBeTruthy();
        expect(mockAnalyze).toHaveBeenCalledTimes(1);
    });

    it.each([
        ["imageBase64 가 문자열이 아님", { imageBase64: 123 }, "imageBase64 가 올바르지 않습니다."],
        ["storagePath 가 1024자 초과", { storagePath: "a".repeat(1025) }, "storagePath 가 올바르지 않습니다."],
        ["mimeType 이 100자 초과", { imageBase64: "abc", mimeType: "m".repeat(101) }, "mimeType 이 올바르지 않습니다."],
        ["orgName 이 200자 초과", { imageBase64: "abc", orgName: "가".repeat(201) }, "orgName 이 올바르지 않습니다."],
    ])("%s 이면 거부한다", async (_label, data, message) => {
        await expect(call(req(data))).rejects.toMatchObject({ code: "invalid-argument", message });
        expect(mockAnalyze).not.toHaveBeenCalled();
    });
});

describe("ocrDocument — imageBase64 직접 전달", () => {
    it("받은 이미지·기관명으로 OCR 하고, mimeType 이 없으면 image/jpeg 로 본다", async () => {
        const res = await call(req({ imageBase64: "abc", orgName: "행복복지관" }));

        expect(mockAnalyze).toHaveBeenCalledWith("abc", "image/jpeg", "행복복지관", "x");
        expect(mockDownload).not.toHaveBeenCalled();
        expect(res).toEqual({ ...OCR_RESULT, duplicateUniqueNumber: false });
    });

    it("mimeType 을 주면 그대로 넘긴다", async () => {
        await call(req({ imageBase64: "abc", mimeType: "image/png" }));
        expect(mockAnalyze).toHaveBeenCalledWith("abc", "image/png", undefined, "x");
    });

    it("imageBase64 가 있으면 storagePath 보다 우선한다 — 경로를 내려받지 않는다", async () => {
        await call(req({ imageBase64: "abc", storagePath: "organizations/other-org/doc.jpg" }));
        expect(mockDownload).not.toHaveBeenCalled();
        expect(mockOrgGet).not.toHaveBeenCalled();
    });
});

describe("ocrDocument — storagePath 인가 (IDOR 차단)", () => {
    const PATH = "organizations/org-1/uniqueNumberImage.pdf";

    it("superAdmin 은 어느 기관의 증빙이든 내려받는다", async () => {
        await call(req({ storagePath: PATH }, { role: "superAdmin" }));
        expect(mockDownload).toHaveBeenCalledWith(PATH);
        expect(mockOrgGet).not.toHaveBeenCalled();
    });

    it("같은 기관 소속(claims orgId 일치)은 문서 조회 없이 허용한다", async () => {
        await call(req({ storagePath: PATH }, { role: "admin", orgId: "org-1" }));
        expect(mockDownload).toHaveBeenCalledWith(PATH);
        expect(mockOrgGet).not.toHaveBeenCalled();
    });

    it("claims 가 없는 신청 단계라도 그 기관 신청자 본인이면 허용한다", async () => {
        mockOrgGet.mockResolvedValue({ exists: true, data: () => ({ applicantUid: "u-1" }) });

        await call(req({ storagePath: PATH }, {}));
        expect(mockOrgGet).toHaveBeenCalledWith("org-1");
        expect(mockDownload).toHaveBeenCalledWith(PATH);
    });

    it("내려받은 파일의 MIME 으로 OCR 한다", async () => {
        await call(req({ storagePath: PATH, mimeType: "image/png" }, { role: "superAdmin" }));
        expect(mockAnalyze).toHaveBeenCalledWith("ZG93bmxvYWRlZA==", "application/pdf", undefined, "x");
    });

    describe("거부 — 다운로드·OCR 이 일어나지 않는다", () => {
        it.each([
            ["다른 기관 소속", { role: "admin", orgId: "org-2" }, { exists: true, data: () => ({ applicantUid: "someone-else" }) }],
            ["기관 문서가 없음", {}, { exists: false, data: () => undefined }],
            ["다른 사람이 신청한 기관", {}, { exists: true, data: () => ({ applicantUid: "u-2" }) }],
        ])("%s", async (_label, token, orgSnap) => {
            mockOrgGet.mockResolvedValue(orgSnap);

            await expect(call(req({ storagePath: PATH }, token))).rejects.toBeDefined();
            expect(mockDownload).not.toHaveBeenCalled();
            expect(mockAnalyze).not.toHaveBeenCalled();
        });

        it.each([
            ["경로 탈출(..)", "organizations/org-1/../org-2/doc.jpg"],
            ["절대경로", "/organizations/org-1/doc.jpg"],
            ["기관 폴더 밖", "feedbacks/ocr-report/u-1/doc.jpg"],
        ])("%s 경로는 superAdmin 이어도 거부한다", async (_label, storagePath) => {
            await expect(call(req({ storagePath }, { role: "superAdmin" }))).rejects.toBeDefined();
            expect(mockDownload).not.toHaveBeenCalled();
        });
    });

    // 예전에는 바깥 catch 가 이 permission-denied 를 internal("서류 인식에 실패했습니다.")로 바꿔,
    // 권한 문제가 클라이언트에 일시 장애처럼 보였다.
    it("인가 거부는 permission-denied 코드 그대로 클라이언트에 닿는다", async () => {
        await expect(call(req({ storagePath: PATH }, { role: "admin", orgId: "org-2" }))).rejects.toMatchObject({
            code: "permission-denied",
        });
    });
});

describe("ocrDocument — 중복 고유번호 판정", () => {
    it("OCR 이 고유번호를 못 찾으면 조회하지 않고 false", async () => {
        mockAnalyze.mockResolvedValue({ ...OCR_RESULT, uniqueNumber: null });

        const res = await call(req({ imageBase64: "abc" }));
        expect(res.duplicateUniqueNumber).toBe(false);
        expect(mockDupGet).not.toHaveBeenCalled();
    });

    it("pending/approved 기관만 같은 고유번호로 조회한다 (트리거와 같은 조건)", async () => {
        await call(req({ imageBase64: "abc" }));
        expect(mockWhere).toHaveBeenCalledWith("uniqueNumber", "==", "123-80-45678");
        expect(mockWhere).toHaveBeenCalledWith("status", "in", ["pending", "approved"]);
    });

    it("storagePath 경로에서는 자기 기관을 중복으로 세지 않는다", async () => {
        mockDupGet.mockResolvedValue({ docs: [{ id: "org-1" }] });

        const res = await call(req({ storagePath: "organizations/org-1/doc.jpg" }, { role: "superAdmin" }));
        expect(res.duplicateUniqueNumber).toBe(false);
    });

    it("다른 기관이 같은 고유번호를 쓰면 true", async () => {
        mockDupGet.mockResolvedValue({ docs: [{ id: "org-1" }, { id: "org-9" }] });

        const res = await call(req({ storagePath: "organizations/org-1/doc.jpg" }, { role: "superAdmin" }));
        expect(res.duplicateUniqueNumber).toBe(true);
    });

    it("imageBase64 경로는 자기 기관을 알 수 없으므로 일치하는 기관이 있으면 true", async () => {
        mockDupGet.mockResolvedValue({ docs: [{ id: "org-1" }] });

        const res = await call(req({ imageBase64: "abc" }));
        expect(res.duplicateUniqueNumber).toBe(true);
    });
});

describe("ocrDocument — 실패 처리", () => {
    it("Gemini OCR 이 실패하면 내부 메시지를 숨긴 internal 로 바꾼다", async () => {
        mockAnalyze.mockRejectedValue(new Error("GEMINI quota exceeded for key AIza-secret"));

        const err = await call(req({ imageBase64: "abc" })).catch((e: unknown) => e);
        expect(err).toMatchObject({ code: "internal", message: "서류 인식에 실패했습니다." });
        expect((err as Error).message).not.toContain("AIza");
    });

    it("Storage 다운로드가 실패해도 internal 로 바꾼다", async () => {
        mockDownload.mockRejectedValue(new Error("No such object"));
        await expect(call(req({ storagePath: "organizations/org-1/doc.jpg" }, { role: "superAdmin" }))).rejects.toMatchObject({
            code: "internal",
        });
        expect(mockAnalyze).not.toHaveBeenCalled();
    });

    it("중복 조회가 실패해도 internal 로 바꾼다", async () => {
        mockDupGet.mockRejectedValue(new Error("FAILED_PRECONDITION: index"));
        await expect(call(req({ imageBase64: "abc" }))).rejects.toMatchObject({ code: "internal" });
    });
});
