/**
 * autoApproveOrgApplication 단위 테스트 — 기관 신청 자동 승인의 경계 (ADR-0015).
 *
 * 승인은 되돌리기 비싼 동작이다(초대코드 발급 → 알림톡 → 직원 가입 → 이용자 민감정보 적재).
 * 그래서 못 박는 것:
 *  1. 네 조건(기관명 일치·고유번호·비영리·중복 없음)을 **모두** 만족할 때만 승인한다
 *  2. 하나라도 놓치면 pending 을 유지한다 — 자동 반려하지 않는다
 *  3. status 가 pending 인 신청만 대상이다 (이미 결정된 건·검증 완료 건은 건드리지 않는다)
 *  4. 멱등성 — 재전달·수동 승인 경합에도 승인/초대코드/알림톡은 한 번뿐이다 (트랜잭션 재확인)
 *  5. 초대코드는 allocateInviteCode(CSPRNG + 트랜잭션 중복 확인)로 발급한다 (R15)
 *  6. 비멱등 발송은 sendApprovalSideEffects 에 맡기고, 승인을 성사시킨 실행에서만 1회 부른다
 *  7. 실패는 pending 유지 + Sentry 보고 + 문서에 마스킹된 실패 기록
 *  8. 증빙 경로가 이 기관 폴더 밖이면 OCR 하지 않는다 (IDOR)
 */
type TriggerHandler = (event: unknown) => Promise<void>;
type Snapshot = { exists: boolean; data: () => Record<string, unknown> | undefined };
type TxLike = { get: (target: unknown) => Promise<unknown>; update: (ref: unknown, patch: Record<string, unknown>) => void };
type QueryLike = { kind: "query"; name: string; filters: unknown[][] };

/** 테스트가 들여다보는 "라이브" 기관 문서 — 트랜잭션 update 가 여기에 반영된다. */
let live: { exists: boolean; data: Record<string, unknown> };
/** 중복 고유번호 쿼리가 돌려줄 문서들 */
let dupDocs: Array<{ id: string; status?: string }>;

const mockPreGet = jest.fn();
const mockTxGet = jest.fn();
const mockTxUpdate = jest.fn();
const mockRunTransaction = jest.fn();
const mockDupQuery = jest.fn();
const mockAllocate = jest.fn();
const mockSideEffects = jest.fn();
const mockAnalyze = jest.fn();
const mockDownload = jest.fn();
const mockCaptureError = jest.fn();

jest.mock("firebase-functions/v2/firestore", () => ({
    onDocumentCreated: (_opts: unknown, handler: TriggerHandler) => handler,
}));
jest.mock("firebase-functions/params", () => ({ defineSecret: (name: string) => ({ value: () => `${name}-value` }) }));
jest.mock("firebase-admin/firestore", () => {
    const makeQuery = (name: string, filters: unknown[][]): unknown => ({
        kind: "query",
        name,
        filters,
        where: (field: string, op: string, value: unknown) => makeQuery(name, [...filters, [field, op, value]]),
    });
    return {
        getFirestore: () => ({
            doc: (path: string) => ({ kind: "doc", path, get: () => mockPreGet(path) }),
            collection: (name: string) => makeQuery(name, []),
            runTransaction: (cb: unknown) => mockRunTransaction(cb),
        }),
        FieldValue: { serverTimestamp: () => "SERVER_TS", delete: () => "DELETE_FIELD" },
    };
});
// getStorage 는 downloadFileAsBase64 안에서만 쓰인다 — 그 함수는 아래에서 대체한다.
jest.mock("firebase-admin/storage", () => ({ getStorage: jest.fn() }));
// 경로 인가(parseOrgStoragePath)는 실제 구현을 쓴다 — IDOR 차단을 진짜로 검증하기 위해서다.
jest.mock("../utils/orgDocumentOcr", () => ({
    ...jest.requireActual("../utils/orgDocumentOcr"),
    analyzeOrgDocument: (...a: unknown[]) => mockAnalyze(...a),
    downloadFileAsBase64: (...a: unknown[]) => mockDownload(...a),
}));
jest.mock("../utils/sendApprovalSideEffects", () => ({
    sendApprovalSideEffects: (...a: unknown[]) => mockSideEffects(...a),
}));
jest.mock("../utils/sentry", () => ({
    captureError: (...a: unknown[]) => mockCaptureError(...a),
    captureWarning: jest.fn(),
}));
jest.mock("../utils/inviteCode", () => ({
    allocateInviteCode: (...a: unknown[]) => mockAllocate(...a),
    // 실제 구현은 Timestamp.now() 를 찍는다 — 고정해 단정 가능하게 만든다.
    inviteCodeFields: (code: string) => ({ inviteCode: code, inviteCodeIssuedAt: "ISSUED_AT" }),
}));

import { autoApproveOrgApplication } from "../triggers/autoApproveOrgApplication";

const handler = autoApproveOrgApplication as unknown as TriggerHandler;

const IMAGE_URL =
    "https://firebasestorage.googleapis.com/v0/b/bkt/o/organizations%2Forg-1%2Fcert.jpg?alt=media&token=t";

const APPLICATION = {
    status: "pending",
    name: "행복복지관",
    applicantName: "김신청",
    applicantPhone: "010-1234-5678",
    applicantEmail: "applicant@example.com",
    uniqueNumberImageUrl: IMAGE_URL,
};

function event(data: Record<string, unknown> | undefined, orgId = "org-1") {
    return { params: { orgId }, data: data ? { data: () => data } : undefined };
}

/**
 * OCR 결과. aiVerified 는 실제 analyzeOrgDocument 와 같은 규칙(기관명 일치 && 검증번호가 맞는 고유번호)으로 만든다
 * — 목이 실제로는 나올 수 없는 조합을 만들어 내면 테스트가 엉뚱한 경로를 검증하게 된다.
 */
function ocr(
    over: { nameMatch?: boolean; uniqueNumber?: string | null; nonProfit?: boolean; uniqueNumberValid?: boolean } = {},
) {
    const nameMatch = over.nameMatch ?? true;
    const uniqueNumber = "uniqueNumber" in over ? over.uniqueNumber ?? null : "123-82-12345";
    const uniqueNumberValid = !!uniqueNumber && (over.uniqueNumberValid ?? true);
    return {
        documentType: "고유번호증",
        uniqueNumber,
        extractedName: nameMatch ? "행복복지관" : "다른복지관",
        nameMatch,
        address: "서울시 중구",
        aiVerified: nameMatch && uniqueNumberValid,
        nonProfit: over.nonProfit ?? true,
        uniqueNumberValid,
        raw: "{}",
    };
}

function snapshot(): Snapshot {
    return { exists: live.exists, data: () => (live.exists ? { ...live.data } : undefined) };
}

/** Firestore 처럼 트랜잭션을 한 번에 하나씩 직렬 실행한다 — 동시 재전달 경합을 재현하기 위해서다. */
let txChain: Promise<unknown> = Promise.resolve();
function runTx(cb: (tx: TxLike) => Promise<unknown>): Promise<unknown> {
    const tx: TxLike = {
        get: (target) => mockTxGet(target),
        update: (ref, patch) => mockTxUpdate(ref, patch),
    };
    const run = txChain.then(() => cb(tx));
    txChain = run.catch(() => undefined);
    return run;
}

function approvalPatches() {
    return mockTxUpdate.mock.calls.filter(([, patch]) => patch.status === "approved");
}

beforeEach(() => {
    jest.clearAllMocks();
    live = { exists: true, data: { ...APPLICATION } };
    dupDocs = [];
    txChain = Promise.resolve();

    mockPreGet.mockImplementation(async () => snapshot());
    mockTxGet.mockImplementation(async (target: { kind: string }) => {
        if (target.kind === "query") {
            mockDupQuery((target as QueryLike).filters);
            // 상태를 주지 않은 문서는 pending 으로 본다(같은 번호로 신청 중인 기관)
            return { docs: dupDocs.map((d) => ({ id: d.id, data: () => ({ status: d.status ?? "pending" }) })) };
        }
        return snapshot();
    });
    mockTxUpdate.mockImplementation((_ref: unknown, patch: Record<string, unknown>) => {
        live.data = { ...live.data, ...patch };
    });
    mockRunTransaction.mockImplementation(runTx);
    mockAllocate.mockResolvedValue("ABCDEF");
    mockDownload.mockResolvedValue({ base64: "BASE64", mimeType: "image/jpeg" });
    mockAnalyze.mockResolvedValue(ocr());
    mockSideEffects.mockResolvedValue(undefined);

    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe("autoApproveOrgApplication — 네 조건을 모두 만족하면 승인", () => {
    it("승인·검증 상세·초대코드를 한 번의 트랜잭션 update 로 쓴다", async () => {
        await handler(event(APPLICATION));

        expect(mockTxUpdate).toHaveBeenCalledTimes(1);
        const [ref, patch] = mockTxUpdate.mock.calls[0];
        expect(ref.path).toBe("organizations/org-1");
        expect(patch).toEqual({
            aiVerified: true,
            aiVerifyDetail: {
                documentType: "고유번호증",
                uniqueNumber: "123-82-12345",
                extractedName: "행복복지관",
                nameMatch: true,
                address: "서울시 중구",
                nonProfit: true,
                uniqueNumberValid: true,
                duplicateUniqueNumber: false,
            },
            uniqueNumber: "123-82-12345",
            address: "서울시 중구",
            // 직전 실행의 실패 기록은 이번 성공으로 지운다
            aiVerifyError: "DELETE_FIELD",
            status: "approved",
            approvedAt: "SERVER_TS",
            inviteCode: "ABCDEF",
            inviteCodeIssuedAt: "ISSUED_AT",
        });
    });

    it("증빙 다운로드 URL 을 기관 폴더 경로로 풀어 OCR 하고, 신청 기관명·AI 키 묶음(Claude·Gemini)을 넘긴다", async () => {
        await handler(event(APPLICATION));

        expect(mockDownload).toHaveBeenCalledWith("organizations/org-1/cert.jpg");
        expect(mockAnalyze).toHaveBeenCalledWith("BASE64", "image/jpeg", "행복복지관", {
            claude: "ANTHROPIC_API_KEY-value",
            gemini: "GEMINI_API_KEY-value",
        });
    });

    it("증빙이 URL 이 아니라 Storage 경로로 저장돼 있어도 그대로 쓴다", async () => {
        const app = { ...APPLICATION, uniqueNumberImageUrl: "organizations/org-1/cert.pdf" };
        live.data = { ...app };
        await handler(event(app));

        expect(mockDownload).toHaveBeenCalledWith("organizations/org-1/cert.pdf");
        expect(approvalPatches()).toHaveLength(1);
    });

    it("초대코드는 allocateInviteCode 로 발급한다 — organizations 컬렉션과 자기 orgId 를 넘긴다", async () => {
        await handler(event(APPLICATION));

        expect(mockAllocate).toHaveBeenCalledTimes(1);
        const [tx, coll, selfOrgId] = mockAllocate.mock.calls[0];
        expect(tx).toEqual(expect.objectContaining({ get: expect.any(Function), update: expect.any(Function) }));
        expect(coll).toMatchObject({ kind: "query", name: "organizations", filters: [] });
        expect(selfOrgId).toBe("org-1");
    });

    it("중복 검사·코드 할당(읽기)이 승인 쓰기보다 먼저 일어난다 — 트랜잭션 '쓰기 전 읽기' 제약", async () => {
        await handler(event(APPLICATION));

        const dupOrder = mockDupQuery.mock.invocationCallOrder[0];
        const allocOrder = mockAllocate.mock.invocationCallOrder[0];
        const writeOrder = mockTxUpdate.mock.invocationCallOrder[0];
        expect(dupOrder).toBeLessThan(allocOrder);
        expect(allocOrder).toBeLessThan(writeOrder);
    });

    // 하이픈 표기와 숫자 표기를 함께 본다 — 예전에는 문자열 그대로 비교해서 하이픈만 빼면
    // 이미 등록된 번호로도 중복 검사를 통과했다.
    it("중복 검사는 같은 고유번호(두 표기)의 pending/approved 기관을 트랜잭션 안에서 조회한다", async () => {
        await handler(event(APPLICATION));

        // 상태(pending/approved)는 메모리에서 거른다 — 한 쿼리에 in 절이 둘이면 Firestore 가 거부할 수 있다
        expect(mockDupQuery).toHaveBeenCalledWith([
            ["uniqueNumber", "in", ["123-82-12345", "1238212345"]],
        ]);
    });

    it("중복 조회 결과에 자기 자신만 있으면 중복이 아니다", async () => {
        dupDocs = [{ id: "org-1" }];
        await handler(event(APPLICATION));

        expect(approvalPatches()).toHaveLength(1);
    });

    it("부수효과(알림·알림톡·이메일)는 커밋 뒤 sendApprovalSideEffects 에 한 번 맡긴다", async () => {
        await handler(event(APPLICATION));

        expect(mockSideEffects).toHaveBeenCalledTimes(1);
        expect(mockSideEffects).toHaveBeenCalledWith("org-1", APPLICATION, "ABCDEF", "AutoApprove");
        expect(mockSideEffects.mock.invocationCallOrder[0]).toBeGreaterThan(
            mockTxUpdate.mock.invocationCallOrder[0],
        );
    });

    it("승인 로그에 초대코드를 남기지 않는다 — 코드는 기관 관리자 자격증명이다", async () => {
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
        await handler(event(APPLICATION));

        const logged = logSpy.mock.calls.flat().join("\n");
        expect(logged).toContain("자동 승인 확정");
        expect(logged).not.toContain("ABCDEF");
    });
});

describe("autoApproveOrgApplication — 조건 하나라도 놓치면 pending 유지 (자동 반려 없음)", () => {
    it.each([
        ["기관명 불일치", { nameMatch: false }],
        ["고유번호 미추출", { uniqueNumber: null }],
        // 위조·오독 서류의 번호는 대부분 검증번호가 맞지 않는다
        ["고유번호 검증번호 불일치", { uniqueNumberValid: false }],
        ["비영리 아님", { nonProfit: false }],
        ["기관명 불일치 + 비영리 아님", { nameMatch: false, nonProfit: false }],
    ])("%s → 승인하지 않고 검증 상세만 기록한다", async (_label, over) => {
        const result = ocr(over);
        mockAnalyze.mockResolvedValue(result);

        await handler(event(APPLICATION));

        expect(mockTxUpdate).toHaveBeenCalledTimes(1);
        const [, patch] = mockTxUpdate.mock.calls[0];
        expect(patch).not.toHaveProperty("status");
        expect(patch).not.toHaveProperty("inviteCode");
        expect(patch).toMatchObject({
            aiVerified: result.aiVerified,
            aiVerifyDetail: {
                nameMatch: result.nameMatch,
                nonProfit: result.nonProfit,
                uniqueNumberValid: result.uniqueNumberValid,
                duplicateUniqueNumber: false,
            },
            uniqueNumber: result.uniqueNumber || "",
        });
        expect(live.data.status).toBe("pending");
        expect(mockAllocate).not.toHaveBeenCalled();
        expect(mockSideEffects).not.toHaveBeenCalled();
        // 미충족이면 중복 조회 비용도 쓰지 않는다
        expect(mockDupQuery).not.toHaveBeenCalled();
    });

    it("같은 번호라도 거절·탈퇴·삭제된 기관은 중복으로 보지 않고 승인한다", async () => {
        dupDocs = [
            { id: "org-r", status: "rejected" },
            { id: "org-w", status: "withdrawn" },
            { id: "org-d", status: "deleted" },
        ];

        await handler(event(APPLICATION));

        expect(live.data.status).toBe("approved");
    });

    it("같은 고유번호의 다른 기관이 있으면 승인 보류 + duplicateUniqueNumber 를 기록한다", async () => {
        dupDocs = [{ id: "org-1" }, { id: "org-other" }];

        await handler(event(APPLICATION));

        expect(mockTxUpdate).toHaveBeenCalledTimes(1);
        const [, patch] = mockTxUpdate.mock.calls[0];
        expect(patch).not.toHaveProperty("status");
        expect(patch.aiVerifyDetail).toMatchObject({ duplicateUniqueNumber: true });
        expect(live.data.status).toBe("pending");
        expect(mockAllocate).not.toHaveBeenCalled();
        expect(mockSideEffects).not.toHaveBeenCalled();
    });

    it("어떤 미충족 경우에도 status 를 rejected 로 바꾸지 않는다", async () => {
        for (const over of [{ nameMatch: false }, { uniqueNumber: null }, { uniqueNumberValid: false }, { nonProfit: false }]) {
            live = { exists: true, data: { ...APPLICATION } };
            mockAnalyze.mockResolvedValue(ocr(over));
            await handler(event(APPLICATION));
            expect(live.data.status).toBe("pending");
        }
        expect(mockTxUpdate.mock.calls.some(([, patch]) => "status" in patch)).toBe(false);
    });
});

describe("autoApproveOrgApplication — 대상 판별", () => {
    it.each(["approved", "rejected", "withdrawn", "deleted"])(
        "생성 시점 status 가 %s 면 아무것도 하지 않는다",
        async (status) => {
            await handler(event({ ...APPLICATION, status }));

            expect(mockPreGet).not.toHaveBeenCalled();
            expect(mockDownload).not.toHaveBeenCalled();
            expect(mockRunTransaction).not.toHaveBeenCalled();
        },
    );

    it("이미 검증 완료(aiVerified: true)된 신청은 다시 분석하지 않는다", async () => {
        await handler(event({ ...APPLICATION, aiVerified: true }));

        expect(mockDownload).not.toHaveBeenCalled();
        expect(mockRunTransaction).not.toHaveBeenCalled();
    });

    it("스냅샷 데이터가 없으면 아무것도 하지 않는다", async () => {
        await handler(event(undefined));

        expect(mockPreGet).not.toHaveBeenCalled();
        expect(mockRunTransaction).not.toHaveBeenCalled();
    });

    it("증빙서류가 없으면 OCR 없이 pending 유지 (사람 심사로)", async () => {
        const noImage: Record<string, unknown> = { ...APPLICATION };
        delete noImage.uniqueNumberImageUrl;
        await handler(event(noImage));

        expect(mockPreGet).not.toHaveBeenCalled();
        expect(mockDownload).not.toHaveBeenCalled();
        expect(mockRunTransaction).not.toHaveBeenCalled();
    });
});

describe("autoApproveOrgApplication — 증빙 경로 인가 (IDOR)", () => {
    it.each([
        ["타 기관 폴더 URL", "https://firebasestorage.googleapis.com/v0/b/bkt/o/organizations%2Forg-2%2Fcert.jpg?alt=media"],
        ["타 기관 폴더 경로", "organizations/org-2/cert.jpg"],
        ["상위 경로 탈출", "organizations/org-1/../org-2/cert.jpg"],
        ["기관 폴더 밖", "certificates/org-1/cert.jpg"],
        ["절대 경로", "/organizations/org-1/cert.jpg"],
    ])("%s 는 OCR 하지 않고 pending 유지", async (_label, url) => {
        await handler(event({ ...APPLICATION, uniqueNumberImageUrl: url }));

        expect(mockDownload).not.toHaveBeenCalled();
        expect(mockAnalyze).not.toHaveBeenCalled();
        expect(mockRunTransaction).not.toHaveBeenCalled();
        expect(live.data.status).toBe("pending");
    });
});

describe("autoApproveOrgApplication — 멱등성·경합", () => {
    it.each([
        ["수동 승인됨", { exists: true, data: { ...APPLICATION, status: "approved", inviteCode: "MANUAL" } }],
        ["검증 완료됨", { exists: true, data: { ...APPLICATION, aiVerified: true } }],
        ["문서 삭제됨", { exists: false, data: {} }],
    ])("라이브 사전 확인에서 %s 이면 OCR 비용 없이 종료한다", async (_label, state) => {
        live = state;
        await handler(event(APPLICATION));

        expect(mockDownload).not.toHaveBeenCalled();
        expect(mockAnalyze).not.toHaveBeenCalled();
        expect(mockRunTransaction).not.toHaveBeenCalled();
    });

    it("OCR 도중 superAdmin 이 수동 승인하면 초대코드를 덮어쓰지 않고 알림톡도 보내지 않는다", async () => {
        mockAnalyze.mockImplementation(async () => {
            live.data = { ...live.data, status: "approved", inviteCode: "MANUAL" };
            return ocr();
        });

        await handler(event(APPLICATION));

        expect(mockTxUpdate).not.toHaveBeenCalled();
        expect(mockAllocate).not.toHaveBeenCalled();
        expect(mockSideEffects).not.toHaveBeenCalled();
        expect(live.data.inviteCode).toBe("MANUAL");
    });

    it("OCR 도중 문서가 사라지면 아무것도 쓰지 않는다", async () => {
        mockAnalyze.mockImplementation(async () => {
            live.exists = false;
            return ocr();
        });

        await handler(event(APPLICATION));

        expect(mockTxUpdate).not.toHaveBeenCalled();
        expect(mockSideEffects).not.toHaveBeenCalled();
    });

    it("같은 생성 이벤트가 동시에 두 번 전달돼도 승인·코드 발급·발송은 한 번뿐이다", async () => {
        await Promise.all([handler(event(APPLICATION)), handler(event(APPLICATION))]);

        // 두 실행 모두 사전 확인은 통과했다 — 그러니 막은 것은 트랜잭션 재확인이다
        expect(mockAnalyze).toHaveBeenCalledTimes(2);
        expect(approvalPatches()).toHaveLength(1);
        expect(mockAllocate).toHaveBeenCalledTimes(1);
        expect(mockSideEffects).toHaveBeenCalledTimes(1);
        expect(live.data.inviteCode).toBe("ABCDEF");
    });

    it("승인 뒤 재전달되면 사전 확인에서 바로 끝난다", async () => {
        await handler(event(APPLICATION));
        await handler(event(APPLICATION));

        expect(mockAnalyze).toHaveBeenCalledTimes(1);
        expect(mockSideEffects).toHaveBeenCalledTimes(1);
    });
});

describe("autoApproveOrgApplication — 실패 처리 (pending 유지 + 보고 + 실패 기록)", () => {
    it("OCR 실패를 Sentry 에 보고하고 문서에 실패 기록을 남긴다", async () => {
        const err = new Error("Gemini 503");
        mockAnalyze.mockRejectedValue(err);

        await expect(handler(event(APPLICATION))).resolves.toBeUndefined();

        expect(mockCaptureError).toHaveBeenCalledWith(err, { context: "autoApproveOrgApplication", orgId: "org-1" });
        expect(mockTxUpdate).toHaveBeenCalledTimes(1);
        const [ref, patch] = mockTxUpdate.mock.calls[0];
        expect(ref.path).toBe("organizations/org-1");
        expect(patch).toEqual({ aiVerifyError: { message: "Gemini 503", at: "SERVER_TS" } });
        expect(live.data.status).toBe("pending");
        expect(mockSideEffects).not.toHaveBeenCalled();
    });

    it("다운로드 실패도 같은 경로로 기록된다", async () => {
        mockDownload.mockRejectedValue(new Error("No such object"));

        await handler(event(APPLICATION));

        expect(mockAnalyze).not.toHaveBeenCalled();
        expect(mockCaptureError).toHaveBeenCalledTimes(1);
        expect(live.data.aiVerifyError).toEqual({ message: "No such object", at: "SERVER_TS" });
    });

    it("실패 기록에서 API 키 형태를 가리고 200자로 자른다 — 기관 구성원도 읽는 문서다", async () => {
        mockAnalyze.mockRejectedValue(new Error(`key=AIzaSyA1b2C3d4E5f6G7h8I9j0_-xyz 실패 ${"가".repeat(300)}`));

        await handler(event(APPLICATION));

        const { message } = live.data.aiVerifyError as { message: string };
        expect(message).not.toContain("AIza");
        expect(message.startsWith("key=[REDACTED] 실패")).toBe(true);
        expect(message).toHaveLength(200);
    });

    it("메시지가 빈 예외는 '알 수 없는 오류' 로 기록한다", async () => {
        mockAnalyze.mockRejectedValue(new Error(""));

        await handler(event(APPLICATION));

        expect(live.data.aiVerifyError).toEqual({ message: "알 수 없는 오류", at: "SERVER_TS" });
    });

    it("코드 할당이 실패하면 승인하지 않는다 — 승인됐는데 코드가 없는 중간 상태가 없다", async () => {
        mockAllocate.mockRejectedValue(new Error("초대코드 후보 모두 충돌"));

        await handler(event(APPLICATION));

        expect(approvalPatches()).toHaveLength(0);
        expect(live.data.status).toBe("pending");
        expect(live.data).not.toHaveProperty("inviteCode");
        expect(mockSideEffects).not.toHaveBeenCalled();
        expect(mockCaptureError).toHaveBeenCalledTimes(1);
        expect(live.data.aiVerifyError).toMatchObject({ message: "초대코드 후보 모두 충돌" });
    });

    it("승인 뒤 발송이 실패해도 승인은 유지되고 실패 흔적을 남기지 않는다", async () => {
        mockSideEffects.mockRejectedValue(new Error("발송 실패"));

        await expect(handler(event(APPLICATION))).resolves.toBeUndefined();

        expect(mockCaptureError).toHaveBeenCalledTimes(1);
        expect(live.data.status).toBe("approved");
        // 실패 기록 트랜잭션은 status 가 더 이상 pending 이 아니므로 쓰지 않는다
        expect(mockTxUpdate).toHaveBeenCalledTimes(1);
        // (승인 쓰기가 남긴 삭제 표식만 있고 실패 기록 객체는 없다)
        expect(live.data.aiVerifyError).toBe("DELETE_FIELD");
    });

    it("실패하는 사이 수동으로 결정된 건에는 실패 흔적을 남기지 않는다", async () => {
        mockAnalyze.mockImplementation(async () => {
            live.data = { ...live.data, status: "rejected" };
            throw new Error("Gemini 503");
        });

        await handler(event(APPLICATION));

        expect(mockTxUpdate).not.toHaveBeenCalled();
        expect(live.data.status).toBe("rejected");
    });

    it("실패 기록 저장마저 실패해도 트리거는 던지지 않는다 (재시도 폭주 방지)", async () => {
        mockAnalyze.mockRejectedValue(new Error("Gemini 503"));
        mockRunTransaction.mockImplementation(() => Promise.reject(new Error("Firestore down")));

        await expect(handler(event(APPLICATION))).resolves.toBeUndefined();

        expect(mockCaptureError).toHaveBeenCalledTimes(1);
    });
});
