/**
 * 작은 트리거 2종 — trackFirstEmployee · notifyRoleChange.
 *
 * 각각 짧지만 조용히 틀리기 쉬운 조건을 갖고 있다.
 *  - trackFirstEmployee: 기관당 **한 번만** 기록하고, superAdmin·기관 없는 사용자는 세지 않는다.
 *    소요일은 승인일(없으면 생성일) 기준이며 음수가 되지 않는다.
 *  - notifyRoleChange: superAdmin **승격**일 때만 경보를 보낸다(유지·강등·삭제는 조용히).
 *    국외 웹훅이라 이메일은 마스킹한다.
 *  (onUserDelete 는 2026-12 에 정기 작업 anonymizeDeletedAuthUsers 로 바뀌었다 — 그쪽 테스트 참고.)
 * 둘 다 실패해도 throw 하지 않는다(트리거 재시도 루프 방지).
 */
type Handler = (...args: unknown[]) => Promise<unknown>;

const mockOrgGet = jest.fn();
const mockUpdate = jest.fn();
const mockDocRef = jest.fn();
const mockDiscord = jest.fn();
const mockLog = jest.fn();

// "firebase-functions/firestore" 와 "firebase-functions/v2/firestore" 는 같은 파일로 풀린다 —
// jest 목은 해석된 경로 기준이라 나중 것이 앞의 것을 덮으므로 두 팩토리가 같은 모양이어야 한다.
jest.mock("firebase-functions/firestore", () => ({
    onDocumentCreated: (_opts: unknown, handler: Handler) => handler,
    onDocumentWritten: (_path: unknown, handler: Handler) => handler,
}));
jest.mock("firebase-functions/v2/firestore", () => ({
    onDocumentCreated: (_opts: unknown, handler: Handler) => handler,
    onDocumentWritten: (_path: unknown, handler: Handler) => handler,
}));
jest.mock("firebase-admin/firestore", () => ({
    getFirestore: () => ({
        collection: (name: string) => ({
            doc: (id: string) => {
                mockDocRef(`${name}/${id}`);
                return { get: () => mockOrgGet(), update: (...a: unknown[]) => mockUpdate(...a) };
            },
        }),
    }),
    FieldValue: { serverTimestamp: () => "SERVER_TS" },
}));
jest.mock("../utils/discord", () => ({ escapeDiscordMarkdown: (s: string) => s, sendDiscordAlert: (...a: unknown[]) => mockDiscord(...a) }));
jest.mock("../utils/helpers", () => ({ log: (...a: unknown[]) => mockLog(...a) }));

import { trackFirstEmployee } from "../triggers/trackFirstEmployee";
import { notifyRoleChange } from "../triggers/notifyRoleChange";

const trackHandler = trackFirstEmployee as unknown as Handler;
const roleHandler = notifyRoleChange as unknown as Handler;

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-11-11T03:00:00Z");

beforeEach(() => {
    jest.clearAllMocks();
    mockUpdate.mockResolvedValue(undefined);
    mockDiscord.mockResolvedValue(undefined);
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
});

// ─────────────────────────────────────────────────────────────────────────────
describe("trackFirstEmployee", () => {
    /** users/{uid} 생성 이벤트 */
    const created = (user: Record<string, unknown> | undefined) =>
        trackHandler({ params: { uid: "u-1" }, data: user === undefined ? undefined : { data: () => user } });

    const seedOrg = (org: Record<string, unknown> | null) =>
        mockOrgGet.mockResolvedValue({ exists: org !== null, data: () => org ?? undefined });

    /** Firestore Timestamp 흉내 — toDate() 만 쓴다. */
    const ts = (d: Date) => ({ toDate: () => d });

    beforeEach(() => {
        jest.useFakeTimers({ now: NOW, doNotFake: ["nextTick", "setImmediate"] });
    });

    describe("아무것도 하지 않는 경우", () => {
        it("이벤트에 문서 데이터가 없으면 기관을 조회하지 않는다", async () => {
            await created(undefined);
            expect(mockOrgGet).not.toHaveBeenCalled();
        });

        it("organizationId 가 없는 사용자(가입 직후 등)는 세지 않는다", async () => {
            await created({ role: "employee" });
            expect(mockOrgGet).not.toHaveBeenCalled();
        });

        it("superAdmin 은 기관 직원이 아니므로 세지 않는다", async () => {
            await created({ role: "superAdmin", organizationId: "org-1" });
            expect(mockOrgGet).not.toHaveBeenCalled();
        });

        it("기관 문서가 없으면 경고만 남기고 쓰지 않는다", async () => {
            seedOrg(null);
            await created({ role: "employee", organizationId: "org-x" });
            expect(mockUpdate).not.toHaveBeenCalled();
            expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("org-x"));
        });

        it("이미 첫 직원이 기록된 기관은 덮어쓰지 않는다 (기관당 한 번)", async () => {
            seedOrg({ firstEmployeeRegisteredAt: ts(new Date("2026-01-01")), approvedAt: ts(new Date("2025-12-01")) });
            await created({ role: "employee", organizationId: "org-1" });
            expect(mockUpdate).not.toHaveBeenCalled();
        });
    });

    describe("기록하는 경우", () => {
        it("organizations/{organizationId} 에 서버 시각과 승인일 기준 소요일을 쓴다", async () => {
            seedOrg({ approvedAt: ts(new Date(NOW.getTime() - 10 * DAY)) });
            await created({ role: "employee", organizationId: "org-1" });

            expect(mockDocRef).toHaveBeenCalledWith("organizations/org-1");
            expect(mockUpdate).toHaveBeenCalledWith({ firstEmployeeRegisteredAt: "SERVER_TS", timeToFirstEmployeeDays: 10 });
        });

        it("approvedAt 이 createdAt 보다 우선한다", async () => {
            seedOrg({ approvedAt: ts(new Date(NOW.getTime() - 3 * DAY)), createdAt: ts(new Date(NOW.getTime() - 30 * DAY)) });
            await created({ role: "admin", organizationId: "org-1" });
            expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ timeToFirstEmployeeDays: 3 }));
        });

        it("approvedAt 이 없으면 createdAt 을 쓴다 (문자열 날짜도 받는다)", async () => {
            seedOrg({ createdAt: new Date(NOW.getTime() - 7 * DAY).toISOString() });
            await created({ role: "employee", organizationId: "org-1" });
            expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ timeToFirstEmployeeDays: 7 }));
        });

        it("소요일은 반올림하고, 기준일이 미래여도 음수가 되지 않는다", async () => {
            seedOrg({ approvedAt: ts(new Date(NOW.getTime() - 2.6 * DAY)) });
            await created({ role: "employee", organizationId: "org-1" });
            expect(mockUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ timeToFirstEmployeeDays: 3 }));

            seedOrg({ approvedAt: ts(new Date(NOW.getTime() + 5 * DAY)) });
            await created({ role: "employee", organizationId: "org-1" });
            expect(mockUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ timeToFirstEmployeeDays: 0 }));
        });

        it.each([
            ["기준일이 전혀 없음", {}],
            ["날짜를 읽을 수 없음", { approvedAt: "not-a-date" }],
        ])("%s 이면 소요일 없이 등록 시각만 쓴다", async (_label, org) => {
            seedOrg(org);
            await created({ role: "employee", organizationId: "org-1" });
            expect(mockUpdate).toHaveBeenCalledWith({ firstEmployeeRegisteredAt: "SERVER_TS" });
        });
    });

    it("조회·쓰기가 실패해도 throw 하지 않는다", async () => {
        mockOrgGet.mockRejectedValue(new Error("UNAVAILABLE"));
        await expect(created({ role: "employee", organizationId: "org-1" })).resolves.toBeUndefined();

        seedOrg({});
        mockUpdate.mockRejectedValue(new Error("DEADLINE_EXCEEDED"));
        await expect(created({ role: "employee", organizationId: "org-1" })).resolves.toBeUndefined();
        expect(console.error).toHaveBeenCalledTimes(2);
    });
});

// ─────────────────────────────────────────────────────────────────────────────
describe("notifyRoleChange", () => {
    /** users/{uid} 쓰기 이벤트. undefined 는 문서가 없음(생성 전 / 삭제 후). */
    const written = (before: Record<string, unknown> | undefined, after: Record<string, unknown> | undefined) =>
        roleHandler({
            params: { uid: "u-1" },
            data: { before: { data: () => before }, after: { data: () => after } },
        });

    it("superAdmin 으로 새로 생성되면 경보를 보낸다", async () => {
        await written(undefined, { role: "superAdmin", name: "홍길동", email: "hong@example.com", organizationId: "org-1" });

        expect(mockDiscord).toHaveBeenCalledTimes(1);
        const alert = mockDiscord.mock.calls[0][0];
        expect(alert.description).toContain("홍길동");
        expect(alert.fields).toEqual([
            { name: "사용자명", value: "홍길동", inline: true },
            { name: "이메일", value: "ho***@example.com", inline: true },
            { name: "UID", value: "u-1", inline: false },
            { name: "추정 소속(Org ID)", value: "org-1", inline: false },
        ]);
    });

    it.each(["employee", "admin", undefined])("기존 role=%s 에서 superAdmin 으로 승격되면 경보를 보낸다", async (oldRole) => {
        await written({ role: oldRole }, { role: "superAdmin", email: "a@b.c" });
        expect(mockDiscord).toHaveBeenCalledTimes(1);
    });

    it("국외 웹훅이라 이메일 원문이 경보 어디에도 실리지 않는다", async () => {
        await written({ role: "admin" }, { role: "superAdmin", email: "someone.secret@example.com" });
        expect(JSON.stringify(mockDiscord.mock.calls[0][0])).not.toContain("someone.secret");
    });

    it("이름·기관·이메일이 없으면 자리표시 문구를 쓴다", async () => {
        await written({ role: "employee" }, { role: "superAdmin" });
        const { fields } = mockDiscord.mock.calls[0][0];
        expect(fields.map((f: { value: string }) => f.value)).toEqual(["이름 없음", "없음", "u-1", "기관 없음"]);
    });

    it.each([
        ["superAdmin 유지(다른 필드만 수정)", { role: "superAdmin" }, { role: "superAdmin", name: "새 이름" }],
        ["superAdmin 에서 강등", { role: "superAdmin" }, { role: "admin" }],
        ["일반 역할 변경", { role: "employee" }, { role: "admin" }],
        ["role 없는 문서 생성", undefined, { name: "신규" }],
    ])("%s 은 경보하지 않는다", async (_label, before, after) => {
        await written(before, after);
        expect(mockDiscord).not.toHaveBeenCalled();
    });

    it("문서 삭제는 무시한다", async () => {
        await written({ role: "superAdmin" }, undefined);
        expect(mockDiscord).not.toHaveBeenCalled();
    });

    it("Discord 전송이 실패해도 throw 하지 않는다", async () => {
        mockDiscord.mockRejectedValue(new Error("webhook 429"));
        await expect(written({ role: "admin" }, { role: "superAdmin" })).resolves.toBeUndefined();
        expect(console.error).toHaveBeenCalledWith("Discord alert error:", expect.any(Error));
    });
});

