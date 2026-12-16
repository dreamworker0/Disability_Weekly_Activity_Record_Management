/**
 * submitOrgApplication 의 **접수 전 서류 확인 게이트** 단위 테스트.
 *
 * 이 게이트의 존재 이유는 운영 편의가 아니라 **민감정보를 받지 않는 것**이다.
 * 증빙서류 자리에 상담일지(내담자 실명·상담 내용)가 올라와 서버에 저장된 사례가
 * 있었다. 그래서 두 가지를 못 박는다:
 *   1. 증서로 안 읽히는 파일은 **Storage 에 저장되기 전에** 거부된다
 *   2. 판단이 불확실할 때(유형 못 읽음·OCR 실패)는 막지 않는다 — 정상 기관이
 *      스캔 품질 때문에 가입을 못 하는 일이 없어야 한다
 *
 * firebase-functions 의 onCall 래퍼 대신 핸들러를 직접 호출한다 —
 * 에뮬레이터 없이 CI(`npm test`)에서 돈다.
 */
type CallHandler = (request: unknown) => Promise<{ orgId: string }>;

const mockAnalyzeOrgDocument = jest.fn();
const mockFileSave = jest.fn().mockResolvedValue(undefined);
const mockOrgSet = jest.fn().mockResolvedValue(undefined);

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
        onCall: (_opts: unknown, handler: CallHandler) => handler,
    };
});

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: () => ({ doc: () => ({ id: "org-1", set: mockOrgSet }) }),
    }),
    FieldValue: { serverTimestamp: () => "ts" },
}));

jest.mock("firebase-admin/storage", () => ({
    getStorage: () => ({
        bucket: () => ({ name: "test-bucket", file: () => ({ save: mockFileSave }) }),
    }),
}));

// 레이트리밋은 이 파일의 관심사가 아니다(경계는 rateLimitFailClosed.test.ts 가 고정한다).
// 세 겹 키 전부 통과시켜 서류 게이트만 본다.
jest.mock("../utils/rateLimit", () => ({
    checkRateLimitByUid: jest.fn().mockResolvedValue(undefined),
    checkGlobalRateLimit: jest.fn().mockResolvedValue(undefined),
    clientIpOf: () => "203.0.113.9",
}));
jest.mock("../utils/helpers", () => ({
    log: jest.fn(),
    wrapHandler: (_name: string, handler: CallHandler) => handler,
}));
jest.mock("../utils/secretParams", () => ({
    AI_SECRETS: [],
    aiKeys: () => ({ claude: "claude-test-key", gemini: "gemini-test-key" }),
}));
jest.mock("../utils/orgDocumentOcr", () => ({
    analyzeOrgDocument: (...args: unknown[]) => mockAnalyzeOrgDocument(...args),
    // 실제 판정 로직을 그대로 쓴다 — 게이트가 이 함수와 함께 옳게 동작하는지 봐야 한다.
    isRegistrationDocument: jest.requireActual("../utils/orgDocumentOcr").isRegistrationDocument,
    orgDocumentPath: jest.requireActual("../utils/orgDocumentOcr").orgDocumentPath,
}));

import { submitOrgApplication } from "../api/submitOrgApplication";
import { HttpsError } from "firebase-functions/v2/https";

const handler = submitOrgApplication as unknown as CallHandler;

const validPayload = {
    orgName: "무지개동산 예가원",
    applicantName: "홍길동",
    applicantEmail: "test@example.com",
    applicantPhone: "010-0000-0000",
    message: "",
    imageBase64: Buffer.from("fake-file").toString("base64"),
    imageMimeType: "application/pdf",
};

function call(overrides: Record<string, unknown> = {}) {
    return handler({ data: { ...validPayload, ...overrides } });
}

function ocrResult(documentType: string | null) {
    return {
        documentType,
        uniqueNumber: null,
        extractedName: null,
        nameMatch: false,
        address: null,
        aiVerified: false,
        nonProfit: false,
        raw: "",
    };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockFileSave.mockResolvedValue(undefined);
    mockOrgSet.mockResolvedValue(undefined);
});

describe("submitOrgApplication — 접수 전 서류 확인", () => {
    describe("증서가 아닌 파일은 저장하지 않고 거부한다", () => {
        // ⭐ 실제 사고 재현: 상담일지가 올라왔고 AI 는 "기타" 로 정확히 짚었지만,
        //    그 판정이 저장 후에 나와서 막지 못했다.
        it("상담일지처럼 '기타' 로 읽힌 파일은 거부된다", async () => {
            mockAnalyzeOrgDocument.mockResolvedValue(ocrResult("기타"));

            await expect(call()).rejects.toThrow(/기관 증빙서류로 확인되지 않았습니다/);
        });

        it("거부된 신청은 Storage 에도 Firestore 에도 남지 않는다", async () => {
            mockAnalyzeOrgDocument.mockResolvedValue(ocrResult("기타"));

            await expect(call()).rejects.toThrow(HttpsError);
            expect(mockFileSave).not.toHaveBeenCalled();
            expect(mockOrgSet).not.toHaveBeenCalled();
        });

        it("거부 사유가 신청자에게 그대로 전달된다(‘시스템 오류’ 로 뭉개지지 않는다)", async () => {
            mockAnalyzeOrgDocument.mockResolvedValue(ocrResult("개별 상담 일지"));

            await expect(call()).rejects.toMatchObject({ code: "failed-precondition" });
            await expect(call()).rejects.toThrow(/개인정보가 담긴 내부 문서는 제출하지 마세요/);
        });
    });

    describe("증빙서류는 통과시킨다", () => {
        it.each([
            "고유번호증",
            "사업자등록증",
            "법인등기부등본",
            "등기사항전부증명서",
            "사회복지시설 신고증",
            "비영리민간단체등록증",
            "법인설립허가증",
        ])("%s 은 접수된다", async documentType => {
            mockAnalyzeOrgDocument.mockResolvedValue(ocrResult(documentType));

            await expect(call()).resolves.toMatchObject({ success: true });
            expect(mockFileSave).toHaveBeenCalled();
        });
    });

    describe("불확실할 때는 막지 않는다", () => {
        // 서류는 멀쩡한데 스캔 품질 때문에 유형을 못 읽는 정상 기관이 실제로 있었다.
        it("문서 유형을 읽지 못하면 접수된다", async () => {
            mockAnalyzeOrgDocument.mockResolvedValue(ocrResult(null));

            await expect(call()).resolves.toMatchObject({ success: true });
            expect(mockFileSave).toHaveBeenCalled();
        });

        // Gemini 장애가 신규 가입 중단이 되면 안 된다.
        it("OCR 자체가 실패해도 접수된다", async () => {
            mockAnalyzeOrgDocument.mockRejectedValue(new Error("Gemini unavailable"));

            await expect(call()).resolves.toMatchObject({ success: true });
            expect(mockFileSave).toHaveBeenCalled();
        });
    });

    // 다운로드 토큰 URL 은 storage.rules 를 거치지 않는다 — 링크가 새면 아무나 고유번호증을 연다.
    // 그래서 토큰을 붙이지 않고, 문서에는 객체 경로만 남긴다(화면은 getOrgDocument 로 내려받는다).
    describe("증빙서류를 공개 링크로 남기지 않는다", () => {
        it("저장할 때 다운로드 토큰을 붙이지 않는다", async () => {
            mockAnalyzeOrgDocument.mockResolvedValue(ocrResult("고유번호증"));

            await call();

            const [, options] = mockFileSave.mock.calls[0];
            expect(options).toEqual({ metadata: { contentType: "application/pdf" } });
            expect(JSON.stringify(options)).not.toContain("firebaseStorageDownloadTokens");
        });

        it("기관 문서에는 토큰 URL 이 아니라 객체 경로를 남긴다", async () => {
            mockAnalyzeOrgDocument.mockResolvedValue(ocrResult("고유번호증"));

            const result = await call();

            const saved = mockOrgSet.mock.calls[0][0];
            expect(saved.uniqueNumberImageUrl).toBe("organizations/org-1/uniqueNumberImage.pdf");
            expect(saved.uniqueNumberImageUrl).not.toMatch(/token=|https?:/);
            // 응답으로도 링크를 돌려주지 않는다
            expect(result).not.toHaveProperty("uniqueNumberImageUrl");
        });
    });

    describe("기존 입력 검증은 그대로다", () => {
        it("5MB 초과 파일은 크기 초과 사유로 거부된다", async () => {
            const oversized = Buffer.alloc(5 * 1024 * 1024 + 1).toString("base64");

            await expect(call({ imageBase64: oversized })).rejects.toThrow(/5MB/);
            expect(mockAnalyzeOrgDocument).not.toHaveBeenCalled();
        });

        it("필수 항목이 없으면 거부된다", async () => {
            await expect(call({ orgName: "" })).rejects.toThrow(/필수 입력 항목/);
        });
    });

    // 승인 초대 코드는 신청자 번호로 카카오 알림톡으로 간다 — 유선 번호면 못 받는다.
    describe("신청자 번호는 휴대폰만 받는다", () => {
        it.each(["02-123-4567", "031-1234-5678", "070-1234-5678", "1588-1234"])(
            "%s(유선·대표번호)는 OCR 전에 거부된다",
            async applicantPhone => {
                await expect(call({ applicantPhone })).rejects.toMatchObject({ code: "invalid-argument" });
                await expect(call({ applicantPhone })).rejects.toThrow(/휴대폰 번호/);
                expect(mockAnalyzeOrgDocument).not.toHaveBeenCalled();
            },
        );

        it.each(["010-1234-5678", "01012345678", "011-123-4567", " 010 1234 5678 "])(
            "%s 는 접수된다",
            async applicantPhone => {
                mockAnalyzeOrgDocument.mockResolvedValue(ocrResult("고유번호증"));

                await expect(call({ applicantPhone })).resolves.toHaveProperty("orgId", "org-1");
            },
        );
    });

    // 기관명·신청자 이름은 승인 알림톡(공식 카카오 채널)·메일·Discord 본문에 그대로 들어간다.
    describe("기관명·신청자 이름에는 링크와 서식 기호를 받지 않는다", () => {
        it.each([
            ["orgName", "[신청 승인 바로가기](https://evil.example)"],
            ["orgName", "행복복지관 www.evil.example"],
            ["orgName", "행복복지관 evil.kr 에서 재로그인"],
            ["orgName", "<b>행복복지관</b>"],
            ["applicantName", "홍길동 https://evil.example"],
            ["applicantName", "홍길동{}"],
        ])("%s=%s 는 OCR 전에 거부된다", async (field, value) => {
            await expect(call({ [field]: value })).rejects.toMatchObject({ code: "invalid-argument" });
            await expect(call({ [field]: value })).rejects.toThrow(/인터넷 주소나/);
            expect(mockAnalyzeOrgDocument).not.toHaveBeenCalled();
        });

        it.each(["(사)행복복지관", "사회복지법인 행복·나눔 센터", "Hope Center 2"])(
            "괄호·가운뎃점·영문 이름(%s)은 접수된다",
            async orgName => {
                mockAnalyzeOrgDocument.mockResolvedValue(ocrResult("고유번호증"));

                await expect(call({ orgName })).resolves.toHaveProperty("orgId", "org-1");
            },
        );
    });
});
