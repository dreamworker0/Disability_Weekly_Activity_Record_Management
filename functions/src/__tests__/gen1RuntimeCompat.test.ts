/**
 * 1세대(Gen1) 함수가 있는 동안 Functions 런타임을 Gen1 이 지원하는 버전으로 묶어 둔다.
 *
 * 2026-12-07 Node 24 전환(#449)이 `firebase.json` 의 런타임까지 `nodejs24` 로 올렸는데,
 * `onUserDelete`(`firebase-functions/v1` auth onDelete)는 1세대라
 * `Runtime "nodejs24" is not supported on GCF Gen1` 로 배포가 멈췄다. 2세대 함수만 갱신되고
 * Hosting 단계는 건너뛰어져, 이후 master 머지마다 같은 자리에서 배포가 실패한다.
 * 단위 테스트·빌드는 모두 통과하므로 배포 전까지 아무도 모른다 — 그래서 설정을 직접 읽어 고정한다.
 *
 * 2세대에는 계정 삭제 트리거가 없어 `onUserDelete` 는 1세대로 남는다. 런타임을 올리려면 먼저
 * 1세대 함수를 별도 codebase(런타임 nodejs22)로 떼어 낸 뒤 이 상한을 고친다.
 */
import { readdirSync, readFileSync, statSync } from "fs";
import { join, resolve } from "path";

/** Cloud Functions 1세대가 지원하는 가장 높은 Node 메이저. */
const GEN1_MAX_NODE = 22;

const FUNCTIONS_DIR = resolve(__dirname, "..", "..");
const SRC = join(FUNCTIONS_DIR, "src");
const REPO_ROOT = resolve(FUNCTIONS_DIR, "..");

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

const gen1Files = sourceFiles(SRC)
    .filter((f) => /["']firebase-functions\/v1["']/.test(readFileSync(f, "utf8")))
    .map((f) => f.slice(SRC.length + 1).replace(/\\/g, "/"));

const firebaseJson = JSON.parse(readFileSync(join(REPO_ROOT, "firebase.json"), "utf8")) as {
    functions: { runtime?: string } | Array<{ runtime?: string }>;
};
const functionsConfigs = Array.isArray(firebaseJson.functions) ? firebaseJson.functions : [firebaseJson.functions];
const pkg = JSON.parse(readFileSync(join(FUNCTIONS_DIR, "package.json"), "utf8")) as { engines?: { node?: string } };

function runtimeMajor(runtime: string | undefined): number {
    const m = /^nodejs(\d+)$/.exec(runtime ?? "");
    if (!m) throw new Error(`firebase.json functions.runtime 을 읽지 못했다: ${runtime}`);
    return Number(m[1]);
}

describe("1세대 함수와 Functions 런타임 호환", () => {
    it("1세대 함수 목록을 찾는다 (onUserDelete 가 아직 있다)", () => {
        expect(gen1Files).toContain("triggers/onUserDelete.ts");
    });

    it("1세대 함수가 있으면 firebase.json 런타임은 nodejs" + GEN1_MAX_NODE + " 이하다", () => {
        if (gen1Files.length === 0) return;
        for (const cfg of functionsConfigs) {
            expect(runtimeMajor(cfg.runtime)).toBeLessThanOrEqual(GEN1_MAX_NODE);
        }
    });

    it("functions/package.json engines.node 가 firebase.json 런타임과 같은 메이저다", () => {
        const engines = Number(/^\d+/.exec(pkg.engines?.node ?? "")?.[0]);
        expect(engines).toBe(runtimeMajor(functionsConfigs[0].runtime));
    });
});
