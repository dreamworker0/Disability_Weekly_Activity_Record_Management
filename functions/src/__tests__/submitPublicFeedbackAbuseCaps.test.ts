/**
 * submitPublicFeedback — **비인증 제출의 남용 상한**.
 *
 * ## 왜 이 파일이 있나
 *
 * 이 함수는 로그인 없이 호출된다. uid 가 없어 레이트리밋 키로 **제출자가 적어 낸 이메일**을
 * 썼는데, 그 값은 공격자가 정한다 — 매 호출마다 새 이메일을 넣으면 카운터도 매번 새로
 * 생기므로 "이메일당 시간당 5회" 는 사실상 **상한이 없는 것**이었다.
 *
 * 그리고 호출 1건은 그냥 문서 1건이 아니다. `feedbacks` 문서 생성이
 * `generateFeedbackDraft`(onDocumentCreated) 를 깨워 **Gemini 호출 1회 + Discord 알림 1건**을
 * 만든다. 즉 상한 없는 비인증 엔드포인트가 곧 **무제한 과금 창**이었다.
 *
 * 같은 성질의 형제 엔드포인트 `submitOrgApplication` 은 이미 이 문제를 진단해
 * 3중 키(이메일 → IP → 전역) + `failClosed` 로 막아 두었다
 * (`submitOrgApplicationRateLimitOrder.test.ts`). 이 파일은 **같은 방어를 여기에도
 * 못 박는다** — 진단만 해 두고 변종 한 곳에 적용이 빠지는 것이 이 결함의 원인이었다.
 *
 * ## 순서가 곧 방어다
 *
 * 전역을 먼저 세면 좁은 키에서 거부될 요청도 전역 카운터를 소비한다. 한 사람이 전역 상한을
 * 바닥내면 **정상 문의가 전면 차단**된다 — 상한이 방어가 아니라 서비스 거부 수단이 된다.
 * 좁은 키 → 넓은 키 순서라야 한 회선이 전역에 넣을 수 있는 양이 IP 한도로 묶인다.
 */
type CallHandler = (request: unknown) => Promise<unknown>;

/** 호출 순서와 함께 전달된 옵션(failClosed)까지 기록한다. */
const callOrder: string[] = [];
const optionsByName: Record<string, unknown> = {};

const mockCheckByUid = jest.fn((name: string, key: string, options: unknown) => {
    callOrder.push(name);
    optionsByName[name] = options;
    return Promise.resolve();
});
const mockCheckGlobal = jest.fn((name: string, options: unknown) => {
    callOrder.push(`${name}:global`);
    optionsByName[`${name}:global`] = options;
    return Promise.resolve();
});

/** 실제로 문서가 추가됐는지 — 상한에 걸린 요청은 쓰기까지 가면 안 된다. */
const mockAdd = jest.fn().mockResolvedValue({ id: "feedback-1" });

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
    getFirestore: () => ({ collection: () => ({ add: mockAdd }) }),
    FieldValue: { serverTimestamp: () => "ts" },
}));

jest.mock("../utils/rateLimit", () => ({
    checkRateLimitByUid: (name: string, key: string, _max: number, _win: number, options: unknown) =>
        mockCheckByUid(name, key, options),
    checkGlobalRateLimit: (name: string, _max: number, _win: number, options: unknown) =>
        mockCheckGlobal(name, options),
    clientIpOf: jest.requireActual("../utils/rateLimit").clientIpOf,
}));

import { submitPublicFeedback } from "../api/submitPublicFeedback";

const handler = submitPublicFeedback as unknown as CallHandler;

const payload = {
    userName: "홍길동",
    userEmail: "Test@Example.com",
    message: "문의드립니다.",
};

/** 비인증 콜러블이라 `auth` 가 없다 — 실제 호출 모양 그대로. */
function callWith(overrides: Record<string, unknown> = {}, headers: Record<string, unknown> = {}) {
    return handler({ data: { ...payload, ...overrides }, rawRequest: { headers } });
}

beforeEach(() => {
    jest.clearAllMocks();
    callOrder.length = 0;
    for (const k of Object.keys(optionsByName)) delete optionsByName[k];
});

describe("submitPublicFeedback — 남용 상한", () => {
    it("좁은 키(이메일 → IP)를 통과한 요청만 전역 카운터를 소비한다", async () => {
        await callWith();

        expect(callOrder).toEqual([
            "submitPublicFeedback",          // ① 이메일 (가장 좁다)
            "submitPublicFeedbackIp",        // ② IP
            "submitPublicFeedback:global",   // ③ 전역 (가장 넓다 — 마지막)
        ]);
    });

    /**
     * 이 테스트가 이 파일의 핵심이다. 이메일은 공격자가 정하는 값이라 ① 은 매번 통과한다 —
     * 그때 실제로 상한을 거는 것은 ②·③ 뿐이다.
     */
    it("이메일을 매번 바꿔도 IP·전역 카운터는 계속 소비된다 (키 갈아끼우기 무력화)", async () => {
        await callWith({ userEmail: "a@example.com" }, { "x-forwarded-for": "203.0.113.9" });
        await callWith({ userEmail: "b@example.com" }, { "x-forwarded-for": "203.0.113.9" });
        await callWith({ userEmail: "c@example.com" }, { "x-forwarded-for": "203.0.113.9" });

        // 이메일 키는 세 번 모두 다른 값 → 카운트가 흩어진다
        const emailKeys = mockCheckByUid.mock.calls
            .filter(([name]) => name === "submitPublicFeedback")
            .map(([, key]) => key);
        expect(new Set(emailKeys).size).toBe(3);

        // IP 키는 같은 값으로 세 번 → 실제로 누적된다
        const ipKeys = mockCheckByUid.mock.calls
            .filter(([name]) => name === "submitPublicFeedbackIp")
            .map(([, key]) => key);
        expect(ipKeys).toEqual(["203.0.113.9", "203.0.113.9", "203.0.113.9"]);

        // 전역은 호출마다 한 번씩
        expect(mockCheckGlobal).toHaveBeenCalledTimes(3);
    });

    it("이메일 한도에 걸리면 IP·전역 카운터를 건드리지 않고 문서도 만들지 않는다", async () => {
        mockCheckByUid.mockImplementationOnce((name: string) => {
            callOrder.push(name);
            return Promise.reject(Object.assign(new Error("too many"), { code: "resource-exhausted" }));
        });

        await expect(callWith()).rejects.toThrow();

        expect(callOrder).toEqual(["submitPublicFeedback"]);
        expect(mockCheckGlobal).not.toHaveBeenCalled();
        expect(mockAdd).not.toHaveBeenCalled();
    });

    it("IP 한도에 걸리면 전역 카운터를 건드리지 않는다 (전역 고갈 DoS 차단)", async () => {
        mockCheckByUid
            .mockImplementationOnce((name: string) => { callOrder.push(name); return Promise.resolve(); })
            .mockImplementationOnce((name: string) => {
                callOrder.push(name);
                return Promise.reject(Object.assign(new Error("too many"), { code: "resource-exhausted" }));
            });

        await expect(callWith()).rejects.toThrow();

        expect(callOrder).toEqual(["submitPublicFeedback", "submitPublicFeedbackIp"]);
        expect(mockCheckGlobal).not.toHaveBeenCalled();
        expect(mockAdd).not.toHaveBeenCalled();
    });

    it("전역 한도에 걸리면 문서를 만들지 않는다 (Gemini 트리거까지 가지 않는다)", async () => {
        mockCheckGlobal.mockImplementationOnce((name: string) => {
            callOrder.push(`${name}:global`);
            return Promise.reject(Object.assign(new Error("too many"), { code: "resource-exhausted" }));
        });

        await expect(callWith()).rejects.toThrow();
        expect(mockAdd).not.toHaveBeenCalled();
    });

    /**
     * 호출 1건이 곧 Gemini 비용이다. 레이트리밋 저장소가 죽은 창이 통과 창이 되면
     * 상한이 있으나 마나다 — 가용성보다 비용 차단을 택한다(문의는 재시도 가능).
     */
    it("세 검사 모두 failClosed 다 (레이트리밋 저장소 장애가 무제한 과금 창이 되지 않게)", async () => {
        await callWith();

        expect(optionsByName["submitPublicFeedback"]).toEqual({ failClosed: true });
        expect(optionsByName["submitPublicFeedbackIp"]).toEqual({ failClosed: true });
        expect(optionsByName["submitPublicFeedback:global"]).toEqual({ failClosed: true });
    });

    it("IP 키는 x-forwarded-for 에서 Google 이 붙인 접속 주소로 센다", async () => {
        await callWith({}, { "x-forwarded-for": "203.0.113.9, 10.0.0.1" });

        expect(mockCheckByUid).toHaveBeenCalledWith(
            "submitPublicFeedbackIp",
            "203.0.113.9",
            { failClosed: true },
        );
    });

    it("IP 를 알 수 없어도 거부하지 않는다 (정상 제출을 막지 않는다 — 전역이 받친다)", async () => {
        await callWith({}, {});

        expect(mockCheckByUid).toHaveBeenCalledWith(
            "submitPublicFeedbackIp",
            "unknown",
            { failClosed: true },
        );
        expect(mockAdd).toHaveBeenCalled();
    });

    it("이메일 키는 대소문자를 구분하지 않는다 (Test@ 와 test@ 가 같은 카운터)", async () => {
        await callWith({ userEmail: "Test@Example.com" });
        expect(mockCheckByUid).toHaveBeenCalledWith(
            "submitPublicFeedback",
            "test@example.com",
            { failClosed: true },
        );
    });
});
