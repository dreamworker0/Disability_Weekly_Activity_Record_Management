/**
 * submitOrgApplication — 레이트리밋 **검사 순서**.
 *
 * 이 파일이 고정하는 것은 "세 겹이 걸려 있다" 가 아니라 **어떤 순서로 걸리는가** 다.
 *
 * 전역 상한을 먼저 세면, 좁은 키(이메일·IP)에서 거부될 요청도 전역 카운터를 소비한다.
 * 한 사람이 한 IP 로 200번 두드리면 6번째부터는 IP 한도로 거부되는데도 전역 카운터는
 * 200까지 올라가, 그날 남은 시간 동안 **정상 신청이 전면 차단**된다. 상한이 방어가 아니라
 * 서비스 거부 수단이 되는 것이다(PR #265 리뷰에서 지적된 실제 결함).
 *
 * 좁은 키 → 넓은 키 순서면 한 IP 가 하루에 전역에 넣을 수 있는 양이 IP 한도(시간당 5회)로
 * 묶인다. 순서가 곧 방어이므로 테스트로 못 박는다.
 */
type CallHandler = (request: unknown) => Promise<unknown>;

/** 호출 순서를 한 배열에 기록한다. */
const callOrder: string[] = [];

const mockCheckByUid = jest.fn((name: string) => {
    callOrder.push(name);
    return Promise.resolve();
});
const mockCheckGlobal = jest.fn((name: string) => {
    callOrder.push(`${name}:global`);
    return Promise.resolve();
});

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
    getFirestore: () => ({ collection: () => ({ doc: () => ({ id: "org-1", set: jest.fn() }) }) }),
    FieldValue: { serverTimestamp: () => "ts" },
}));

jest.mock("firebase-admin/storage", () => ({
    getStorage: () => ({ bucket: () => ({ name: "test-bucket", file: () => ({ save: jest.fn() }) }) }),
}));

jest.mock("../utils/rateLimit", () => ({
    checkRateLimitByUid: (name: string) => mockCheckByUid(name),
    checkGlobalRateLimit: (name: string) => mockCheckGlobal(name),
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
// 레이트리밋 단계에서 순서만 보므로 OCR 은 "판단 불가"(통과)로 둔다.
jest.mock("../utils/orgDocumentOcr", () => ({
    analyzeOrgDocument: jest.fn().mockResolvedValue({ documentType: null }),
    isRegistrationDocument: jest.requireActual("../utils/orgDocumentOcr").isRegistrationDocument,
    orgDocumentPath: jest.requireActual("../utils/orgDocumentOcr").orgDocumentPath,
}));

import { submitOrgApplication } from "../api/submitOrgApplication";

const handler = submitOrgApplication as unknown as CallHandler;

const payload = {
    orgName: "무지개동산 예가원",
    applicantName: "홍길동",
    applicantEmail: "Test@Example.com",
    applicantPhone: "010-1234-5678",
    imageBase64: Buffer.from("fake-image-bytes").toString("base64"),
    imageMimeType: "image/jpeg",
};

beforeEach(() => {
    jest.clearAllMocks();
    callOrder.length = 0;
});

describe("submitOrgApplication — 레이트리밋 검사 순서", () => {
    it("좁은 키(이메일 → IP)를 통과한 요청만 전역 카운터를 소비한다", async () => {
        await handler({ data: payload, rawRequest: { headers: {} } });

        expect(callOrder).toEqual([
            "submitOrgApplication",          // ① 이메일 (가장 좁다)
            "submitOrgApplicationIp",        // ② IP
            "submitOrgApplication:global",   // ③ 전역 (가장 넓다 — 마지막)
        ]);
    });

    it("이메일 한도에 걸리면 IP·전역 카운터를 건드리지 않는다", async () => {
        mockCheckByUid.mockImplementationOnce((name: string) => {
            callOrder.push(name);
            return Promise.reject(Object.assign(new Error("too many"), { code: "resource-exhausted" }));
        });

        await expect(handler({ data: payload, rawRequest: { headers: {} } })).rejects.toThrow();

        expect(callOrder).toEqual(["submitOrgApplication"]);
        expect(mockCheckGlobal).not.toHaveBeenCalled();
    });

    it("IP 한도에 걸리면 전역 카운터를 건드리지 않는다 (전역 고갈 DoS 차단)", async () => {
        mockCheckByUid
            .mockImplementationOnce((name: string) => { callOrder.push(name); return Promise.resolve(); })
            .mockImplementationOnce((name: string) => {
                callOrder.push(name);
                return Promise.reject(Object.assign(new Error("too many"), { code: "resource-exhausted" }));
            });

        await expect(handler({ data: payload, rawRequest: { headers: {} } })).rejects.toThrow();

        expect(callOrder).toEqual(["submitOrgApplication", "submitOrgApplicationIp"]);
        expect(mockCheckGlobal).not.toHaveBeenCalled();
    });

    it("IP 키는 x-forwarded-for 에서 뽑은 값으로 센다", async () => {
        await handler({
            data: payload,
            rawRequest: { headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" } },
        });
        expect(mockCheckByUid).toHaveBeenCalledWith("submitOrgApplicationIp");
    });
});
