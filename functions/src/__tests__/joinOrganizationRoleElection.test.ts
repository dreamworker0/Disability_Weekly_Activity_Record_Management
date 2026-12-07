/**
 * joinOrganization — admin 자동 선출 경계 단위 테스트.
 *
 * 초대코드는 "아는 사람은 누구나 이 기관의 멤버가 된다"는 단일 자격증명이다. 그래서 가입이
 * **어떤 역할을 주는지**가 보안 경계다. 예전 조건("이 기관에 admin 문서가 없으면 admin")은
 * 권한 상승 경로였다:
 *   ① 기관의 유일한 admin 이 계정을 탈퇴하면 익명화 작업(anonymizeDeletedAuthUsers)이 그 문서의 role·organizationId 를
 *      null 로 비운다 → 멤버는 있는데 admin 은 없는 상태
 *   ② 코드를 아는 사람이 자기 users 문서를 { organizationId: null, role: 'employee' } 로 바꾼다
 *      (firestore.rules 가 '기관 나가기'로 허용하는 경로)
 *   ③ 그 코드로 다시 가입 → hasAdmin 이 false 라 **admin 으로 승격**
 * 지금은 "멤버가 0명" 일 때만 admin 을 준다. 이 파일이 그 경계를 고정한다.
 *
 * 형제 파일 joinOrganization.emulator.test.ts 는 로직을 복제한 미러이고 CI 에서 돌지 않는다
 * (`npm test` 가 emulator 를 제외한다). 그래서 실제 핸들러를 직접 부르는 이 테스트를 둔다.
 */
type CallHandler = (request: unknown) => Promise<{ role: string; orgId: string }>;

const mockOrgQueryGet = jest.fn();
const mockPreRegGet = jest.fn();
const mockPreRegDelete = jest.fn();
const mockTxGet = jest.fn();
const mockTxSet = jest.fn();
const mockRunTransaction = jest.fn();
const mockSetCustomUserClaims = jest.fn();
const mockCaptureWarning = jest.fn();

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
        collection: (name: string) => {
            if (name === "organizations") {
                return {
                    // 초대코드 조회: .where().where().limit().get()
                    where: () => ({
                        where: () => ({ limit: () => ({ get: mockOrgQueryGet }) }),
                    }),
                    doc: () => ({
                        collection: () => ({
                            where: () => ({ get: mockPreRegGet }),
                            doc: () => ({ delete: mockPreRegDelete }),
                        }),
                    }),
                };
            }
            // users
            return {
                doc: (id: string) => ({ id }),
                where: (...args: unknown[]) => ({ membersQuery: args }),
            };
        },
        runTransaction: (cb: unknown) => mockRunTransaction(cb),
    }),
}));

jest.mock("firebase-admin/auth", () => ({
    getAuth: () => ({ setCustomUserClaims: mockSetCustomUserClaims }),
}));

jest.mock("../utils/rateLimit", () => ({ checkRateLimitByUid: jest.fn() }));
jest.mock("../utils/constants", () => ({
    getRateLimits: jest.fn().mockResolvedValue({ max: 5, windowSec: 3600 }),
}));
// wrapHandler 는 핸들러를 그대로 돌려준다 — 래퍼 동작은 wrapHandlerReporting.test 가 본다.
jest.mock("../utils/helpers", () => ({ log: jest.fn(), wrapHandler: (_name: string, h: unknown) => h, ALREADY_REPORTED: { reported: true } }));
jest.mock("../utils/sentry", () => ({ captureWarning: mockCaptureWarning }));

import { joinOrganization } from "../api/joinOrganization";

const call = joinOrganization as unknown as CallHandler;

const ORG_ID = "org-1";

/** 초대코드가 가리키는 승인된 기관 1건. */
function seedApprovedOrg() {
    mockOrgQueryGet.mockResolvedValue({
        empty: false,
        docs: [{ id: ORG_ID, data: () => ({ name: "테스트 복지관" }) }],
    });
    mockPreRegGet.mockResolvedValue({ empty: true, docs: [] });
}

/**
 * 트랜잭션을 실제로 실행한다.
 * @param members 이 기관의 기존 users 문서(organizationId == ORG_ID 로 잡히는 것들)
 * @param existingSelf 호출자의 기존 users 문서 (없으면 null)
 */
function seedTransaction(
    members: Array<Record<string, unknown>>,
    existingSelf: Record<string, unknown> | null = null,
) {
    mockRunTransaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
        mockTxGet
            // 1) 호출자 본인 문서
            .mockResolvedValueOnce({
                exists: existingSelf !== null,
                data: () => existingSelf ?? undefined,
            })
            // 2) 기관 멤버 목록
            .mockResolvedValueOnce({
                empty: members.length === 0,
                docs: members.map((m, i) => ({ id: `m${i}`, data: () => m })),
            });
        return cb({ get: mockTxGet, set: mockTxSet });
    });
}

function request(uid = "joiner", email = "joiner@example.com") {
    return {
        auth: {
            uid,
            token: {
                email,
                name: "가입자",
                firebase: { sign_in_provider: "google.com" },
            },
        },
        data: { code: "ABC123" },
    };
}

beforeEach(() => {
    jest.clearAllMocks();
    seedApprovedOrg();
});

describe("joinOrganization — admin 자동 선출", () => {
    it("멤버가 0명인 기관의 첫 가입자는 admin (정상 온보딩)", async () => {
        seedTransaction([]);

        const res = await call(request());

        expect(res.role).toBe("admin");
        expect(mockSetCustomUserClaims).toHaveBeenCalledWith("joiner", {
            role: "admin",
            orgId: ORG_ID,
        });
    });

    it("admin 이 이미 있으면 employee", async () => {
        seedTransaction([{ role: "admin", email: "boss@example.com" }]);

        const res = await call(request());

        expect(res.role).toBe("employee");
    });

    it("admin 이 없어도 멤버가 있으면 admin 으로 승격되지 않는다 (권한 상승 차단)", async () => {
        // 유일한 admin 이 탈퇴한 뒤의 상태: 남은 직원만 organizationId 를 들고 있다.
        seedTransaction([{ role: "employee", email: "coworker@example.com" }]);

        const res = await call(request());

        expect(res.role).toBe("employee");
        // claims 까지 employee 여야 한다 — firestore.rules 는 claims 만 본다.
        expect(mockSetCustomUserClaims).toHaveBeenCalledWith("joiner", {
            role: "employee",
            orgId: ORG_ID,
        });
        // 문서에 기록되는 역할도 employee
        expect(mockTxSet).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ role: "employee", organizationId: ORG_ID }),
        );
    });

    it("기관을 나갔다 같은 코드로 재가입해도 승격되지 않는다", async () => {
        // '기관 나가기'(organizationId=null 자기 수정) 뒤 재가입하는 경로.
        seedTransaction(
            [{ role: "employee", email: "stayer@example.com" }],
            { organizationId: null, role: "employee", email: "joiner@example.com" },
        );

        const res = await call(request());

        expect(res.role).toBe("employee");
    });

    it("admin 없는 기관 가입은 경고로 남긴다 (플랫폼이 관리자를 지정해야 한다)", async () => {
        seedTransaction([{ role: "employee", email: "coworker@example.com" }]);

        await call(request());

        expect(mockCaptureWarning).toHaveBeenCalledWith(
            expect.stringContaining("no admin"),
            expect.objectContaining({ orgId: ORG_ID, joinedUid: "joiner" }),
        );
    });

    it("정상 가입(admin 있음)에는 경고를 남기지 않는다", async () => {
        seedTransaction([{ role: "admin", email: "boss@example.com" }]);

        await call(request());

        expect(mockCaptureWarning).not.toHaveBeenCalled();
    });

    it("첫 가입자(멤버 0명)에도 경고를 남기지 않는다", async () => {
        seedTransaction([]);

        await call(request());

        expect(mockCaptureWarning).not.toHaveBeenCalled();
    });

    it("이미 기관에 소속돼 있으면 거부한다", async () => {
        seedTransaction([], { organizationId: ORG_ID, role: "employee" });

        await expect(call(request())).rejects.toMatchObject({ code: "already-exists" });
        expect(mockTxSet).not.toHaveBeenCalled();
    });
});
