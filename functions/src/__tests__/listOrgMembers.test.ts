/**
 * listOrgMembers 단위 테스트.
 *
 * 이 함수의 존재 이유는 **필드를 줄이는 것**이다 — users 규칙을 넓히지 않고
 * 위임받은 직원에게 담당자 이름만 주기 위해서다. 그래서 두 가지를 못 박는다:
 *  1. 응답에 연락처(email/phone/fcmToken)가 절대 실리지 않는다
 *  2. 다른 기관은 볼 수 없다 (superAdmin 제외)
 *
 * firebase-functions 의 onCall 래퍼 대신 핸들러를 직접 호출한다 —
 * 에뮬레이터 없이 CI(`npm test`)에서 돈다.
 */
type CallHandler = (request: unknown) => Promise<{ members: unknown[] }>;

const mockGetDoc = jest.fn();
const mockQueryGet = jest.fn();
const mockWhere = jest.fn((..._args: unknown[]) => ({ get: mockQueryGet }));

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
        // onCall(opts, handler) → 핸들러를 그대로 돌려줘 직접 호출할 수 있게 한다
        onCall: (_opts: unknown, handler: CallHandler) => handler,
    };
});

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: () => ({
            doc: () => ({ get: mockGetDoc }),
            where: (...args: unknown[]) => mockWhere(...args),
        }),
    }),
    Timestamp: class {},
}));

import { listOrgMembers } from "../api/listOrgMembers";
import { HttpsError } from "firebase-functions/v2/https";

const call = listOrgMembers as unknown as CallHandler;

/** users 문서 조회 결과를 흉내낸다. */
function callerDoc(data: Record<string, unknown> | null) {
    return { exists: data !== null, data: () => data ?? undefined };
}

/** 기관 멤버 쿼리 결과를 흉내낸다. */
function memberDocs(docs: Array<{ id: string; data: Record<string, unknown> }>) {
    return { docs: docs.map((d) => ({ id: d.id, data: () => d.data })) };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockWhere.mockReturnValue({ get: mockQueryGet });
});

describe("listOrgMembers", () => {
    it("로그인하지 않으면 거부한다", async () => {
        await expect(call({ auth: null, data: {} })).rejects.toBeInstanceOf(HttpsError);
    });

    it("연락처를 뺀 필드만 돌려준다", async () => {
        mockGetDoc.mockResolvedValue(callerDoc({ role: "employee", organizationId: "org-1" }));
        mockQueryGet.mockResolvedValue(
            memberDocs([
                {
                    id: "u1",
                    data: {
                        name: "고관옥",
                        role: "employee",
                        status: "active",
                        // 아래 값들이 응답에 새면 이 함수는 의미가 없다
                        email: "kko915@example.com",
                        phone: "010-0000-0000",
                        fcmToken: "token-xyz",
                    },
                },
            ])
        );

        const res = await call({ auth: { uid: "u1" }, data: { orgId: "org-1" } });

        expect(res.members).toEqual([
            { id: "u1", uid: "u1", name: "고관옥", role: "employee", status: "active", disabledAtMs: null },
        ]);
        expect(JSON.stringify(res)).not.toContain("kko915@example.com");
        expect(JSON.stringify(res)).not.toContain("010-0000-0000");
        expect(JSON.stringify(res)).not.toContain("token-xyz");
    });

    it("orgId 를 생략하면 호출자 기관을 쓴다", async () => {
        mockGetDoc.mockResolvedValue(callerDoc({ role: "employee", organizationId: "org-1" }));
        mockQueryGet.mockResolvedValue(memberDocs([]));

        await call({ auth: { uid: "u1" }, data: {} });

        expect(mockWhere).toHaveBeenCalledWith("organizationId", "==", "org-1");
    });

    it("다른 기관을 요청하면 거부한다", async () => {
        mockGetDoc.mockResolvedValue(callerDoc({ role: "admin", organizationId: "org-1" }));

        await expect(
            call({ auth: { uid: "u1" }, data: { orgId: "org-2" } })
        ).rejects.toMatchObject({ code: "permission-denied" });
        expect(mockQueryGet).not.toHaveBeenCalled();
    });

    it("superAdmin 은 다른 기관도 조회할 수 있다", async () => {
        mockGetDoc.mockResolvedValue(callerDoc({ role: "superAdmin", organizationId: null }));
        mockQueryGet.mockResolvedValue(memberDocs([]));

        await call({ auth: { uid: "sa" }, data: { orgId: "org-2" } });

        expect(mockWhere).toHaveBeenCalledWith("organizationId", "==", "org-2");
    });

    it("소속 기관이 없으면 거부한다", async () => {
        mockGetDoc.mockResolvedValue(callerDoc({ role: "employee", organizationId: null }));

        await expect(
            call({ auth: { uid: "u1" }, data: {} })
        ).rejects.toMatchObject({ code: "failed-precondition" });
    });

    it("사용자 문서가 없으면 거부한다", async () => {
        mockGetDoc.mockResolvedValue(callerDoc(null));

        await expect(
            call({ auth: { uid: "ghost" }, data: {} })
        ).rejects.toMatchObject({ code: "permission-denied" });
    });

    it("이름·역할이 비어 있어도 안전한 기본값으로 채운다", async () => {
        mockGetDoc.mockResolvedValue(callerDoc({ role: "employee", organizationId: "org-1" }));
        mockQueryGet.mockResolvedValue(memberDocs([{ id: "u9", data: {} }]));

        const res = await call({ auth: { uid: "u1" }, data: {} });

        expect(res.members).toEqual([
            { id: "u9", uid: "u9", name: "-", role: "employee", status: "active", disabledAtMs: null },
        ]);
    });

    it("비활성 시각(Date)을 ms 로 내려보낸다", async () => {
        const disabledAt = new Date("2026-05-01T00:00:00Z");
        mockGetDoc.mockResolvedValue(callerDoc({ role: "employee", organizationId: "org-1" }));
        mockQueryGet.mockResolvedValue(
            memberDocs([{ id: "u8", data: { name: "퇴사자", status: "resigned", disabledAt } }])
        );

        const res = await call({ auth: { uid: "u1" }, data: {} });

        expect(res.members[0]).toMatchObject({ disabledAtMs: disabledAt.getTime() });
    });
});
