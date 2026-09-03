/**
 * recordAuditSession 단위 테스트 — **클라이언트가 실제로 보내는 모양**으로 부른다.
 *
 * 이 파일이 생긴 이유: Zod 전환 직후 로그인·로그아웃 접속기록이 전건
 * `invalid-argument` 로 거절됐다(2026-09-03 Sentry). 원인은 콜러블 SDK 가
 * `{ sessionId: undefined }` 의 키를 **살려 둔 채 값만 null 로** 직렬화하는 것이었는데,
 * 기존 테스트가 `{ action: "login" }` 처럼 키를 아예 빼고 불러서 그 차이를 못 잡았다.
 *
 * 그래서 여기서는 `sessionId: null`·`denyReason: null` 을 **명시적으로 넣어** 부른다.
 * 접속기록은 법정 보관 의무(2년)라 조용한 누락이 곧 손실이다.
 */
type CallHandler = (request: unknown) => Promise<{ sessionId: string | null }>;

const mockAdd = jest.fn();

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
    getFirestore: () => ({ collection: (path: string) => ({ add: (entry: unknown) => mockAdd(path, entry) }) }),
    Timestamp: {
        fromDate: (date: Date) => ({ __date: date }),
        // expireAtFrom(보존 2년) 이 쓴다
        fromMillis: (ms: number) => ({ __ms: ms }),
    },
}));

import { recordAuditSession } from "../api/recordAuditSession";
import { HttpsError } from "firebase-functions/v2/https";

const call = recordAuditSession as unknown as CallHandler;

/** 로그인한 admin. rawRequest 는 IP·UA 추출에만 쓰인다. */
function request(data: Record<string, unknown>) {
    return {
        auth: { uid: "uid-1", token: { role: "admin", orgId: "org-1" } },
        data,
        rawRequest: { ip: "1.2.3.4", headers: { "user-agent": "Chrome" } },
    };
}

/** add() 에 넘어간 (컬렉션 경로, 문서) */
function lastWrite(): { path: string; entry: Record<string, unknown> } {
    const [path, entry] = mockAdd.mock.calls[mockAdd.mock.calls.length - 1];
    return { path, entry };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockAdd.mockResolvedValue({ id: "log-1" });
});

describe("recordAuditSession — 콜러블 SDK 의 직렬화 모양", () => {
    it("로그인: sessionId·denyReason 이 null 로 와도 기록한다", async () => {
        const result = await call(request({ action: "login", sessionId: null, denyReason: null }));

        expect(result).toEqual({ sessionId: "log-1" });
        expect(lastWrite().path).toBe("organizations/org-1/accessLogs");
        expect(lastWrite().entry).toMatchObject({ action: "login", actorUid: "uid-1", ip: "1.2.3.4" });
    });

    it("로그아웃: denyReason 만 null 이고 sessionId 는 로그인 때 받은 값이다", async () => {
        const result = await call(request({ action: "logout", sessionId: "log-1", denyReason: null }));

        expect(result).toEqual({ sessionId: "log-1" });
        expect(lastWrite().entry).toMatchObject({ action: "logout", sessionId: "log-1" });
    });

    it("접속 거부: sessionId 가 null 이고 사유는 정해진 코드다", async () => {
        await call(request({ action: "loginDenied", sessionId: null, denyReason: "inactive" }));

        expect(lastWrite().entry).toMatchObject({ action: "loginDenied", denyReason: "inactive" });
    });

    it("정해지지 않은 거부 사유는 unknown 으로 눕힌다 — 자유 문자열이 로그로 새지 않는다", async () => {
        await call(request({ action: "loginDenied", sessionId: null, denyReason: "내담자 김OO 상담 중" }));

        expect(lastWrite().entry).toMatchObject({ denyReason: "unknown" });
    });

    it("잘못된 값은 그대로 거부한다 — null 허용이 검증을 푼 것은 아니다", async () => {
        await expect(call(request({ action: "login", sessionId: "a/b" }))).rejects.toThrow(HttpsError);
        await expect(call(request({ action: "휴면", sessionId: null }))).rejects.toThrow(HttpsError);
        expect(mockAdd).not.toHaveBeenCalled();
    });

    it("인증 없이 부르면 unauthenticated 로 막는다", async () => {
        await expect(call({ data: { action: "login" }, rawRequest: { headers: {} } }))
            .rejects.toMatchObject({ code: "unauthenticated" });
    });
});
