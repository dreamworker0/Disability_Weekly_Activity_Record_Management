/**
 * callable 입력 검증 헬퍼(`utils/validateInput.ts`) 단위 테스트.
 *
 * 여기서 지키는 것은 전환 전 검증이 **통과시켰던** 입력들이다:
 *  - 문자열이 아닌 값 (`orgId: 123` 은 falsy 가 아니라 존재 확인을 통과했다)
 *  - 슬래시가 섞인 문서 ID (`db.doc(\`organizations/${orgId}\`)` 가 다른 문서를 가리켰다)
 *  - 상한 없는 길이
 * 그리고 **기존 오류 문구가 그대로 나오는지** — 프런트가 메시지로 분기하는 곳이 있다.
 */
import { HttpsError } from "firebase-functions/v2/https";
import { z } from "zod";
import { boundedString, docId, optionalInput, parseInput, trimmed } from "../utils/validateInput";

/** parseInput 이 던진 HttpsError 의 code·message 를 뽑는다 */
function caught(fn: () => unknown): { code: string; message: string } {
    try {
        fn();
    } catch (err) {
        if (err instanceof HttpsError) return { code: err.code, message: err.message };
        throw err;
    }
    throw new Error("오류가 던져지지 않았다");
}

describe("parseInput", () => {
    const schema = z.object({ a: z.string({ error: "A 오류" }) });

    it("통과한 입력을 파싱된 값으로 돌려준다", () => {
        expect(parseInput(schema, { a: "x" })).toEqual({ a: "x" });
    });

    it("실패하면 invalid-argument 로 던진다", () => {
        expect(caught(() => parseInput(schema, {})).code).toBe("invalid-argument");
    });

    it("첫 위반의 커스텀 문구를 그대로 쓴다 — 프런트가 메시지로 분기한다", () => {
        expect(caught(() => parseInput(schema, {})).message).toBe("A 오류");
    });

    it("여러 필드가 어긋나면 스키마 선언 순서의 첫 필드 문구가 나온다", () => {
        const two = z.object({
            first: z.string({ error: "첫째 오류" }),
            second: z.string({ error: "둘째 오류" }),
        });
        expect(caught(() => parseInput(two, {})).message).toBe("첫째 오류");
    });

    it("스키마에 없는 키는 조용히 버린다 — 클라이언트가 보낸 여분 필드가 문서로 새지 않는다", () => {
        expect(parseInput(schema, { a: "x", sneaky: "y" })).toEqual({ a: "x" });
    });

    it("data 자체가 객체가 아니어도 문구를 내고 거부한다", () => {
        expect(caught(() => parseInput(schema, null)).code).toBe("invalid-argument");
        expect(caught(() => parseInput(schema, "문자열")).code).toBe("invalid-argument");
    });

    it("문구를 빼먹으면 zod 기본 영문이 그대로 사용자에게 나간다 — 그래서 모든 검사에 문구를 단다", () => {
        // 이 프로젝트의 UI 문구는 한국어다. 스키마에 message 를 안 주면 아래처럼
        // 영문 + 스키마 내부가 토스트로 새므로, 상한만 두는 필드는 boundedString 을 쓴다.
        const bare = z.object({ n: z.number() });
        expect(caught(() => parseInput(bare, { n: "x" })).message).toMatch(/expected number/);
    });
});

describe("docId", () => {
    const schema = z.object({ orgId: docId("orgId가 필요합니다.") });
    const reject = (value: unknown) =>
        caught(() => parseInput(schema, { orgId: value })).message;

    it("정상 ID 는 통과한다", () => {
        expect(parseInput(schema, { orgId: "org_abc-123" })).toEqual({ orgId: "org_abc-123" });
    });

    it("슬래시가 섞인 값을 막는다 — 문서 경로 주입", () => {
        // 전환 전: 문자열이라 통과했고 `organizations/a/b/c` (전혀 다른 문서)를 가리켰다.
        expect(reject("a/b/c")).toBe("orgId가 필요합니다.");
        expect(reject("../users/victim")).toBe("orgId가 필요합니다.");
    });

    it("문자열이 아닌 값을 막는다 — 전환 전에는 falsy 가 아니어서 통과했다", () => {
        expect(reject(123)).toBe("orgId가 필요합니다.");
        expect(reject({})).toBe("orgId가 필요합니다.");
        expect(reject(true)).toBe("orgId가 필요합니다.");
        expect(reject([])).toBe("orgId가 필요합니다.");
    });

    it("빈 문자열과 누락을 막는다", () => {
        expect(reject("")).toBe("orgId가 필요합니다.");
        expect(caught(() => parseInput(schema, {})).message).toBe("orgId가 필요합니다.");
    });

    it("Firestore 가 금지하는 `.`·`..` 단독 ID 를 막는다", () => {
        expect(reject(".")).toBe("orgId가 필요합니다.");
        expect(reject("..")).toBe("orgId가 필요합니다.");
    });

    it("1500자를 넘는 ID 를 막는다 (Firestore 상한)", () => {
        expect(reject("a".repeat(1501))).toBe("orgId가 필요합니다.");
        expect(parseInput(schema, { orgId: "a".repeat(1500) }).orgId).toHaveLength(1500);
    });

    it("optionalInput 으로 선택 입력이 되고, 그때도 잘못된 값은 막는다", () => {
        const opt = z.object({ orgId: optionalInput(docId("orgId 가 올바르지 않습니다.")) });
        expect(parseInput(opt, {})).toEqual({ orgId: undefined });
        expect(caught(() => parseInput(opt, { orgId: 1 })).message)
            .toBe("orgId 가 올바르지 않습니다.");
    });
});

describe("trimmed", () => {
    const schema = z.object({ title: trimmed("제목이 필요합니다.", 10) });

    it("앞뒤 공백을 떼고 돌려준다", () => {
        expect(parseInput(schema, { title: "  제목  " })).toEqual({ title: "제목" });
    });

    it("공백만 있는 값을 막는다 — 예전 `!x?.trim()` 과 같은 판정", () => {
        expect(caught(() => parseInput(schema, { title: "   " })).message)
            .toBe("제목이 필요합니다.");
    });

    it("상한은 트림 후 길이로 잰다", () => {
        expect(parseInput(schema, { title: `  ${"가".repeat(10)}  ` }).title).toHaveLength(10);
        expect(caught(() => parseInput(schema, { title: "가".repeat(11) })).message)
            .toBe("제목이 필요합니다.");
    });

    it("문자열이 아닌 값을 막는다", () => {
        expect(caught(() => parseInput(schema, { title: 5 })).message).toBe("제목이 필요합니다.");
    });
});

describe("optionalInput", () => {
    /**
     * 이 헬퍼가 있는 이유는 **콜러블 SDK 의 직렬화** 때문이다 — `{ a: undefined }` 가
     * 서버에는 `{ a: null }` 로 도착한다. `.optional()` 만 쓰면 그 null 이 거절돼
     * 2026-09-03 에 로그인 접속기록이 전건 실패했다.
     */
    const schema = z.object({ sessionId: optionalInput(docId("sessionId 가 올바르지 않습니다.")) });

    it("null 을 '없음'으로 받는다 — 콜러블 SDK 가 undefined 를 null 로 직렬화한다", () => {
        expect(parseInput(schema, { sessionId: null })).toEqual({ sessionId: undefined });
    });

    it("키가 아예 없어도 통과한다", () => {
        expect(parseInput(schema, {})).toEqual({ sessionId: undefined });
    });

    it("값이 있으면 원래 검사를 그대로 받는다 — null 허용이 검증을 푼 것은 아니다", () => {
        expect(parseInput(schema, { sessionId: "log-1" })).toEqual({ sessionId: "log-1" });
        expect(caught(() => parseInput(schema, { sessionId: "a/b" })).message)
            .toBe("sessionId 가 올바르지 않습니다.");
        expect(caught(() => parseInput(schema, { sessionId: 1 })).message)
            .toBe("sessionId 가 올바르지 않습니다.");
    });

    it("빈 문자열은 null 과 다르다 — 값을 보낸 것이므로 원래 규칙대로 막는다", () => {
        expect(caught(() => parseInput(schema, { sessionId: "" })).message)
            .toBe("sessionId 가 올바르지 않습니다.");
    });
});

describe("boundedString", () => {
    const schema = z.object({ note: optionalInput(boundedString("비고가 올바르지 않습니다.", 5)) });

    it("선택 입력이라 없어도 통과한다", () => {
        expect(parseInput(schema, {})).toEqual({ note: undefined });
    });

    it("상한을 넘으면 **한국어** 문구로 거부한다 — 기본 영문이 새지 않는다", () => {
        const message = caught(() => parseInput(schema, { note: "123456" })).message;
        expect(message).toBe("비고가 올바르지 않습니다.");
        expect(message).not.toMatch(/[A-Za-z]{4}/);
    });

    it("문자열이 아닌 값도 같은 문구로 거부한다", () => {
        expect(caught(() => parseInput(schema, { note: 1 })).message)
            .toBe("비고가 올바르지 않습니다.");
    });

    it("trimmed 와 달리 공백을 떼지 않는다 — 상한만 두는 자리다", () => {
        expect(parseInput(schema, { note: " a " })).toEqual({ note: " a " });
    });
});
