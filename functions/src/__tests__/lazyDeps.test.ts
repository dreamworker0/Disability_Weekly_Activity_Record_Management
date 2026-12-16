/**
 * 무거운 의존성이 **최상위 import 로 돌아오지 않는지** 고정한다.
 *
 * `functions/src/index.ts` 는 ~35개 함수를 정적 재수출하고, 각 인스턴스는 자기 함수를 찾기
 * 위해 그 번들을 평가한다. 즉 **어느 한 함수가 최상위에서 import 한 것은 모든 함수의
 * 콜드스타트 비용**이 된다. `@google/genai` 는 디스크 11 MB 다 — `auditBeneficiaryWrite`
 * 같은 고빈도 트리거가 쓰지도 않는 그것을 콜드스타트마다 파싱하고 있었다.
 *
 * 이 회귀는 **아무 테스트도 실패시키지 않고 기능도 정상**이라 조용하다. 그래서 소스를 읽어
 * 최상위 import 자체를 금지한다. 필요한 곳은 `utils/lazyDeps.ts` 를 통해 지연 로드한다.
 */
import { readdirSync, readFileSync, statSync } from "fs";
import { join, resolve } from "path";

const SRC = resolve(__dirname, "..");

/** 최상위 import 를 금지하는 패키지와 그 이유. */
const HEAVY = [
    { name: "@google/genai", why: "디스크 11 MB — 모든 함수의 콜드스타트에 실린다" },
    { name: "nodemailer", why: "메일 발송 경로에서만 필요하다" },
    { name: "@anthropic-ai/sdk", why: "디스크 28 MB — AI 경로(utils/aiGenerate.ts)에서만 필요하다" },
];

/** 지연 로더 자신은 예외다(그 안에서 동적 import 한다). */
const ALLOWED = new Set(["utils/lazyDeps.ts"]);

function sourceFiles(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
            if (entry === "__tests__" || entry === "node_modules") continue;
            sourceFiles(full, out);
        } else if (entry.endsWith(".ts")) {
            out.push(full);
        }
    }
    return out;
}

describe("무거운 의존성 — 최상위 import 금지", () => {
    it.each(HEAVY)("$name 를 최상위 import 하는 파일이 없다 ($why)", ({ name }) => {
        // 줄 시작의 `import ... from "pkg"` 만 본다. `await import("pkg")` 는 통과한다.
        const topLevel = new RegExp(`^import[^\\n]*["']${name.replace("/", "\\/")}["']`, "m");

        const offenders = sourceFiles(SRC)
            .filter((f) => topLevel.test(readFileSync(f, "utf8")))
            .map((f) => f.slice(SRC.length + 1).replace(/\\/g, "/"))
            .filter((rel) => !ALLOWED.has(rel));

        expect(offenders).toEqual([]);
    });

    it("지연 로더가 위 패키지를 모두 동적 import 한다", () => {
        const source = readFileSync(join(SRC, "utils", "lazyDeps.ts"), "utf8");
        for (const { name } of HEAVY) {
            expect(source).toContain(`await import("${name}")`);
        }
    });
});
