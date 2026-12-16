/**
 * lazyDeps — **콜드스타트에 무거운 의존성을 로드하지 않기 위한** 지연 로더.
 *
 * ## 왜 필요한가
 *
 * `functions/src/index.ts` 는 ~35개 함수를 정적으로 재수출한다. Cloud Functions 는 배포 단위가
 * 함수별이지만 **번들은 하나**이고, 각 인스턴스는 자기 함수를 찾기 위해 그 `index.js` 를
 * 평가한다. 즉 어떤 함수가 최상위에서 `import` 한 것은 **모든 함수의 콜드스타트 비용**이 된다.
 *
 * 그래서 이 둘이 문제였다:
 *
 * | 패키지 | 디스크 | 최상위 import 하던 곳 |
 * |---|---|---|
 * | `@google/genai` | **11 MB** | `askAI` · `generateFeedbackDraft` · `regenerateFeedbackDraft` · `orgDocumentOcr` |
 * | `@anthropic-ai/sdk` | **28 MB** | (2026-12 추가) 같은 네 곳 — `utils/aiGenerate.ts` 를 거친다 |
 * | `nodemailer` | 694 KB | `notifyNewApplication` · `sendApprovalEmail` |
 *
 * `auditBeneficiaryWrite` 같은 **고빈도 트리거**가 쓰지도 않는 11 MB 를 콜드스타트마다
 * 파싱하고 있었다. Gemini·메일은 실제로 그 코드 경로에 들어갔을 때만 필요하다.
 *
 * 같은 패턴이 이미 `utils/sentry.ts`(지연 require)와 `api/joinOrganization.ts` 에 있다.
 *
 * ⚠️ 이 저장소의 functions 는 **CommonJS 로 컴파일된다**(`tsconfig.json` 의 `module: "commonjs"`).
 *    아래 `await import(...)` 는 tsc 가 `require` 로 바꾸므로 동기 로드다 — 첫 호출에서 한 번만
 *    비용을 치르고 이후에는 모듈 캐시가 받는다. ESM 으로 바꾸면 동작이 달라지니 주의.
 *
 * ⚠️ 새 무거운 의존성을 추가할 때 최상위 import 하지 말 것 —
 *    `functions/src/__tests__/lazyDeps.test.ts` 가 위 두 패키지에 대해 그것을 고정한다.
 */
import { cleanSecret } from "./cleanSecret";

/**
 * Gemini Developer API 버전.
 *
 * `@google/genai` 3.0 부터 SDK 기본값이 `v1beta` → `v1` 로 바뀌었다. `v1` 에는 일부 모델·별칭과
 * 기능이 없어서, 기본값을 따라가면 SDK 업그레이드만으로 운영 호출이 조용히 달라질 수 있다.
 * 단위 테스트는 SDK 를 모킹하므로 그 차이를 잡지 못한다. 2.x 시절과 같은 `v1beta` 를 명시해 둔다.
 * `v1` 로 옮길 때는 쓰는 모델(`gemini-3.1-flash-lite`)과 `responseMimeType` 이 `v1` 에서 되는지
 * 실제 호출로 확인한 뒤 바꾼다.
 */
export const GEMINI_API_VERSION = "v1beta";

/** `@google/genai` 클라이언트를 필요한 시점에 만든다. */
export async function createGenAI(apiKey: string) {
    const { GoogleGenAI } = await import("@google/genai");
    // cleanSecret: Secret Manager 값 앞에 BOM(U+FEFF)이 섞이면 인증이 조용히 실패한다
    // (2026-07-29 에 Gemini 전 기능이 무음 장애였다).
    return new GoogleGenAI({ apiKey: cleanSecret(apiKey), apiVersion: GEMINI_API_VERSION });
}

/**
 * `@anthropic-ai/sdk` 클라이언트를 필요한 시점에 만든다 (디스크 28 MB — 최상위 import 금지).
 *
 * `maxRetries` 는 호출자가 정한다. AI 호출은 Claude 가 실패하면 Gemini 로 넘기므로
 * (utils/aiGenerate.ts) SDK 기본값(2회)만큼 재시도하면 함수 제한 시간을 그 재시도에 다 쓴다.
 */
export async function createAnthropic(apiKey: string, options: { timeoutMs: number; maxRetries: number }) {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    return new Anthropic({
        // cleanSecret: Gemini 키 BOM 사고(2026-07)와 같은 이유.
        apiKey: cleanSecret(apiKey),
        timeout: options.timeoutMs,
        maxRetries: options.maxRetries,
    });
}

/** Gmail SMTP 전송기를 필요한 시점에 만든다. 두 발송 경로가 같은 설정을 쓴다. */
export async function createMailTransporter() {
    const nodemailer = await import("nodemailer");
    return nodemailer.createTransport({
        service: "gmail",
        auth: {
            user: process.env.GMAIL_USER,
            // cleanSecret: 앱 비밀번호에 BOM·개행이 섞이면 SMTP 인증이 실패한다.
            pass: cleanSecret(process.env.GMAIL_APP_PASSWORD),
        },
    });
}
