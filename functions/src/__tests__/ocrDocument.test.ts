/**
 * ocrDocument — 비영리 증빙 서류 OCR 콜러블 (운영자 'AI 재분석' 전용).
 *
 * 호출 1건이 Gemini OCR 비용이고, storagePath 를 받으면 **Admin SDK 로 Storage 규칙을 우회해**
 * 파일을 내려받는다. 그래서 못 박는 것:
 *  1. 로그인하지 않았거나 superAdmin 이 아니면 아무것도 하지 않는다 — 예전에는 기관 소속이 없는
 *     아무 계정이나 부를 수 있어 AI 요금을 무한정 쓰게 만들 수 있었다
 *  2. 레이트리밋은 failClosed 이고, 입력 검증보다 **먼저** 센다(잘못된 입력 반복도 한도에 걸린다)
 *  3. 입력은 storagePath(1024자)·orgName(200자)뿐 — 파일을 직접 넣는 imageBase64 경로는 없다
 *  4. storagePath 는 기관 폴더 안만 — 경로 탈출·절대경로·폴더 밖은 거부
 *  5. 중복 고유번호 판정은 자기 기관을 제외하고, 표기(하이픈 유무)를 함께 본다
 *  6. OCR 실패는 내부 메시지를 숨긴 `internal` 로 바뀐다
 *
 * App Check(`enforceAppCheck: true`)는 onCall 옵션이라 런타임이 핸들러 앞에서 막는다 —
 * 핸들러 단위 테스트로는 볼 수 없어 옵션 값만 확인한다.
 */
type CallHandler = (request: unknown) => Promise<Record<string, unknown>>;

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
jest.mock("firebase-functions/params", () => ({ defineSecret: (name: string) => ({ value: () => `${name}-value` }) }));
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

/** defineSecret 모킹이 돌려주는 값 — 함수가 두 키를 묶어 OCR 에 넘기는지 본다 */
const AI_KEYS = { claude: "ANTHROPIC_API_KEY-value", gemini: "GEMINI_API_KEY-value" };

const OCR_RESULT = {
    documentType: "고유번호증",
    uniqueNumber: "123-80-45678",
    extractedName: "행복복지관",
    nameMatch: true,
    address: "서울시",
    aiVerified: true,
    nonProfit: true,
};

const SUPER = { role: "superAdmin" };
const PATH = "organizations/org-1/uniqueNumberImage.pdf";

function req(data: unknown, token: Record<string, unknown> = SUPER, uid = "u-1") {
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

describe("ocrDocument — 인증·권한·레이트리밋", () => {
    it("로그인하지 않으면 unauthenticated 로 거부하고 아무것도 부르지 않는다", async () => {
        await expect(call({ data: { storagePath: PATH } })).rejects.toMatchObject({ code: "unauthenticated" });
        expect(mockRateLimit).not.toHaveBeenCalled();
        expect(mockAnalyze).not.toHaveBeenCalled();
    });

    it.each([
        ["기관 소속이 없는 계정", {}],
        ["기관 관리자", { role: "admin", orgId: "org-1" }],
        ["직원", { role: "employee", orgId: "org-1" }],
    ])("%s 은(는) permission-denied — 레이트리밋 저장소도 건드리지 않는다", async (_label, token) => {
        await expect(call(req({ storagePath: PATH }, token))).rejects.toMatchObject({ code: "permission-denied" });
        expect(mockRateLimit).not.toHaveBeenCalled();
        expect(mockDownload).not.toHaveBeenCalled();
        expect(mockAnalyze).not.toHaveBeenCalled();
    });

    it("uid 기준 ocrDocument 한도를 failClosed 로 센다", async () => {
        await call(req({ storagePath: PATH }));
        expect(mockRateLimit).toHaveBeenCalledWith("ocrDocument", "u-1", 3, 60, { failClosed: true });
    });

    it("한도 초과(또는 저장소 장애)면 그 오류를 전파하고 OCR 을 하지 않는다", async () => {
        const { HttpsError } = jest.requireMock("firebase-functions/v2/https");
        mockRateLimit.mockRejectedValue(new HttpsError("resource-exhausted", "요청이 너무 많습니다."));

        await expect(call(req({ storagePath: PATH }))).rejects.toMatchObject({ code: "resource-exhausted" });
        expect(mockDownload).not.toHaveBeenCalled();
        expect(mockAnalyze).not.toHaveBeenCalled();
    });

    it("레이트리밋은 입력 검증보다 먼저 센다 — 잘못된 입력 반복도 한도에 걸린다", async () => {
        await expect(call(req({}))).rejects.toMatchObject({ code: "invalid-argument" });
        expect(mockRateLimit).toHaveBeenCalledTimes(1);
    });
});

describe("ocrDocument — 입력 검증", () => {
    it("storagePath 가 없으면 거부한다", async () => {
        await expect(call(req({ orgName: "행복복지관" }))).rejects.toMatchObject({ code: "invalid-argument" });
        expect(mockAnalyze).not.toHaveBeenCalled();
    });

    // 예전의 '파일 직접 전달' 경로. 이제 이 값만으로는 아무것도 분석하지 않는다.
    it("imageBase64 만 보내면 거부하고 OCR 하지 않는다", async () => {
        await expect(call(req({ imageBase64: "abc", mimeType: "text/plain" }))).rejects.toMatchObject({
            code: "invalid-argument",
        });
        expect(mockAnalyze).not.toHaveBeenCalled();
    });

    it("imageBase64 를 함께 보내도 무시하고 storagePath 의 파일로 OCR 한다", async () => {
        await call(req({ storagePath: PATH, imageBase64: "abc", mimeType: "text/plain" }));
        expect(mockDownload).toHaveBeenCalledWith(PATH);
        expect(mockAnalyze).toHaveBeenCalledWith("ZG93bmxvYWRlZA==", "application/pdf", undefined, AI_KEYS);
    });

    it("콜러블 SDK 가 undefined 를 null 로 바꿔 보낸 orgName 은 '없음' 으로 받는다", async () => {
        await expect(call(req({ storagePath: PATH, orgName: null }))).resolves.toBeTruthy();
    });

    it.each([
        ["storagePath 가 문자열이 아님", { storagePath: 123 }, "storagePath 가 올바르지 않습니다."],
        ["storagePath 가 1024자 초과", { storagePath: "a".repeat(1025) }, "storagePath 가 올바르지 않습니다."],
        ["orgName 이 200자 초과", { storagePath: PATH, orgName: "가".repeat(201) }, "orgName 이 올바르지 않습니다."],
    ])("%s 이면 거부한다", async (_label, data, message) => {
        await expect(call(req(data))).rejects.toMatchObject({ code: "invalid-argument", message });
        expect(mockAnalyze).not.toHaveBeenCalled();
    });
});

describe("ocrDocument — storagePath", () => {
    it("superAdmin 은 어느 기관의 증빙이든 내려받아 그 파일의 MIME 으로 OCR 한다", async () => {
        const res = await call(req({ storagePath: PATH, orgName: "행복복지관" }));
        expect(mockDownload).toHaveBeenCalledWith(PATH);
        expect(mockAnalyze).toHaveBeenCalledWith("ZG93bmxvYWRlZA==", "application/pdf", "행복복지관", AI_KEYS);
        expect(res).toEqual({ ...OCR_RESULT, duplicateUniqueNumber: false });
    });

    it.each([
        ["경로 탈출(..)", "organizations/org-1/../org-2/doc.jpg"],
        ["절대경로", "/organizations/org-1/doc.jpg"],
        ["기관 폴더 밖", "feedbacks/ocr-report/u-1/doc.jpg"],
    ])("%s 경로는 permission-denied 로 거부하고 내려받지 않는다", async (_label, storagePath) => {
        await expect(call(req({ storagePath }))).rejects.toMatchObject({ code: "permission-denied" });
        expect(mockDownload).not.toHaveBeenCalled();
        expect(mockAnalyze).not.toHaveBeenCalled();
    });
});

describe("ocrDocument — 중복 고유번호 판정", () => {
    it("OCR 이 고유번호를 못 찾으면 조회하지 않고 false", async () => {
        mockAnalyze.mockResolvedValue({ ...OCR_RESULT, uniqueNumber: null });

        const res = await call(req({ storagePath: PATH }));
        expect(res.duplicateUniqueNumber).toBe(false);
        expect(mockDupGet).not.toHaveBeenCalled();
    });

    it("하이픈 표기·숫자 표기 둘 다로 조회하고, 상태는 쿼리에 넣지 않는다 (트리거와 같은 조건)", async () => {
        await call(req({ storagePath: PATH }));
        expect(mockWhere).toHaveBeenCalledWith("uniqueNumber", "in", ["123-80-45678", "1238045678"]);
        // 한 쿼리에 in 절이 둘이면 Firestore 가 거부할 수 있어 상태는 메모리에서 거른다
        expect(mockWhere).toHaveBeenCalledTimes(1);
    });

    it("같은 번호라도 거절·탈퇴된 기관은 중복이 아니다", async () => {
        mockDupGet.mockResolvedValue({
            docs: [
                { id: "org-9", data: () => ({ status: "rejected" }) },
                { id: "org-8", data: () => ({ status: "withdrawn" }) },
            ],
        });

        const res = await call(req({ storagePath: PATH }));
        expect(res.duplicateUniqueNumber).toBe(false);
    });

    it("자기 기관은 중복으로 세지 않는다", async () => {
        mockDupGet.mockResolvedValue({ docs: [{ id: "org-1", data: () => ({ status: "pending" }) }] });

        const res = await call(req({ storagePath: PATH }));
        expect(res.duplicateUniqueNumber).toBe(false);
    });

    it("다른 기관이 같은 고유번호를 쓰면 true", async () => {
        mockDupGet.mockResolvedValue({
            docs: [
                { id: "org-1", data: () => ({ status: "pending" }) },
                { id: "org-9", data: () => ({ status: "approved" }) },
            ],
        });

        const res = await call(req({ storagePath: PATH }));
        expect(res.duplicateUniqueNumber).toBe(true);
    });
});

describe("ocrDocument — 실패 처리", () => {
    it("Gemini OCR 이 실패하면 내부 메시지를 숨긴 internal 로 바꾼다", async () => {
        mockAnalyze.mockRejectedValue(new Error("GEMINI quota exceeded for key AIza-secret"));

        const err = await call(req({ storagePath: PATH })).catch((e: unknown) => e);
        expect(err).toMatchObject({ code: "internal", message: "서류 인식에 실패했습니다." });
        expect((err as Error).message).not.toContain("AIza");
    });

    it("Storage 다운로드가 실패해도 internal 로 바꾼다", async () => {
        mockDownload.mockRejectedValue(new Error("No such object"));
        await expect(call(req({ storagePath: PATH }))).rejects.toMatchObject({ code: "internal" });
        expect(mockAnalyze).not.toHaveBeenCalled();
    });

    it("중복 조회가 실패해도 internal 로 바꾼다", async () => {
        mockDupGet.mockRejectedValue(new Error("FAILED_PRECONDITION: index"));
        await expect(call(req({ storagePath: PATH }))).rejects.toMatchObject({ code: "internal" });
    });
});
