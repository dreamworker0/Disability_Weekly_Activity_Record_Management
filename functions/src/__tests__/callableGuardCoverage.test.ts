/**
 * 콜러블 보안 통제 정적 회귀 — 새 onCall 이 App Check·레이트리밋을 조용히 빠뜨리지 않게 한다.
 *
 * 2026-11 점검에서 onCall 23개 중 4개(sendApprovalEmail·수동 알림톡 2종·refreshDashboardStats)에
 * `enforceAppCheck` 가 빠져 있었다. 관례는 "전부 켠다, SDK 제약이 있는 결제 2종만 예외" 인데
 * 그 관례를 지키는 장치가 없었다. 레이트리밋도 아무나 부를 수 있는 recordAuditSession, 무거운
 * 집계(refreshDashboardStats), 유료·비멱등 발송(수동 알림톡)에 빠져 있었다.
 *
 * 빌드·타입체크·단위 테스트는 이 누락을 잡지 못한다(목으로 대체된다). 그래서 소스를 읽어 본다.
 */
import { readFileSync, readdirSync, statSync } from "fs";
import { join, relative } from "path";

const SRC = join(__dirname, "..");

/** App Check 를 일부러 끈 콜러블과 그 이유 — 새 예외는 여기에 사유와 함께 적는다 */
const APP_CHECK_EXEMPT: Record<string, string> = {
    // utils/constants.ts DEFAULT_RATE_LIMITS 의 결제 주석: "App Check를 끈 함수(SDK 제약)라 레이트리밋이 유일한 방어선"
    "api/createOrder.ts": "결제 흐름의 SDK 제약으로 App Check 를 끈다 — 레이트리밋이 방어선",
    "api/confirmPayment.ts": "위와 같음",
};

/**
 * 레이트리밋이 반드시 있어야 하는 콜러블 — 누가 부를 수 있고 무엇이 비싼지로 고른다.
 * 그 밖의 콜러블은 superAdmin 전용이면서 반복이 막혀 있거나(sendFeedbackReply: resolved 재발송 차단,
 * withdrawOrganization: approved 기관 1회) 비용이 작다.
 */
const RATE_LIMIT_REQUIRED = [
    "api/recordAuditSession.ts",          // 로그인 사용자 누구나, 호출마다 법정 보존 로그
    "caching/refreshDashboardStats.ts",   // 전 데이터 집계
    "utils/sendManualApprovalAlimtalk.ts", // 유료·비멱등 발송
    "utils/sendManualRejectionAlimtalk.ts",
    "api/askAI.ts",
    "api/ocrDocument.ts",
    "api/joinOrganization.ts",
    "api/regenerateInviteCode.ts",
    "api/approveOrganization.ts",
    "api/purgeOrganizationNow.ts",
    "api/getOrgDocument.ts",             // superAdmin 전용이지만 전 기관 증빙서류를 내준다
    "api/submitOrgApplication.ts",
    "api/submitPublicFeedback.ts",
    "utils/sendAdminNotice.ts",
    "utils/sendApprovalEmail.ts",
];

function walk(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const p = join(dir, name);
        if (name === "__tests__" || name === "node_modules") return [];
        return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : [];
    });
}

const callableFiles = walk(SRC)
    .filter((p) => /\bonCall\s*\(/.test(readFileSync(p, "utf-8")))
    .map((p) => relative(SRC, p).split("\\").join("/"));

describe("콜러블 보안 통제 커버리지", () => {
    it("onCall 파일을 찾았다 (탐색이 깨지지 않았는지)", () => {
        expect(callableFiles.length).toBeGreaterThan(20);
    });

    it.each(callableFiles)("%s 는 enforceAppCheck: true 이거나 사유 있는 예외다", (file) => {
        const src = readFileSync(join(SRC, file), "utf-8");
        if (file in APP_CHECK_EXEMPT) {
            expect(src).toMatch(/enforceAppCheck:\s*false/);
        } else {
            expect(src).toMatch(/enforceAppCheck:\s*true/);
        }
    });

    it.each(RATE_LIMIT_REQUIRED)("%s 는 레이트리밋을 건다", (file) => {
        expect(callableFiles).toContain(file);
        expect(readFileSync(join(SRC, file), "utf-8")).toMatch(/check(RateLimitByUid|RateLimitByIp|GlobalRateLimit)\s*\(/);
    });

    // 예상치 못한 오류가 Sentry·Discord 에 닿으려면 wrapHandler 를 거쳐야 한다. 예전에는 23개 중 1개만
    // 감싸져 있어 나머지는 console.error 로만 남았다(utils/helpers.ts wrapHandler 주석).
    it.each(callableFiles)("%s 의 핸들러는 wrapHandler 로 감싸져 있다", (file) => {
        expect(readFileSync(join(SRC, file), "utf-8")).toMatch(/onCall\s*\([\s\S]*?wrapHandler\s*\(/);
    });

    it("예외 목록에 사라진 파일이 남지 않는다", () => {
        for (const file of Object.keys(APP_CHECK_EXEMPT)) expect(callableFiles).toContain(file);
    });
});
