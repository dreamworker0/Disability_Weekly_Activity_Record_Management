/**
 * sentry.ts — Cloud Functions Sentry 초기화
 *
 * @sentry/node로 서버사이드 에러를 수집한다.
 * 프론트엔드와 같은 Sentry 프로젝트를 사용하되,
 * environment: 'cloud-functions' 태그로 구분한다.
 *
 * 테스트 환경(NODE_ENV=test)에서는 Sentry를 초기화하지 않고
 * captureError/flushSentry는 noop으로 동작한다.
 */

import type { NodeOptions } from "@sentry/node";

const DSN = process.env.SENTRY_DSN_FUNCTIONS || "";
const IS_TEST = process.env.NODE_ENV === "test";

/**
 * Sentry 로 보내는 데이터 범위 — **비워 두면 안 된다.**
 * @sentry/node 11 부터 이 옵션을 비우면 사용자 정보(IP)·쿠키·HTTP 요청/응답 본문·DB 쿼리 데이터를
 * 기본으로 수집한다(v10 은 sendDefaultPii 를 비워 두면 수집하지 않았다). callable 요청 본문에는 이용자
 * 이름 등 개인정보가 담기므로, 공식 마이그레이션 가이드(v10-to-v11)의 "v10 기본 유지" 설정을 명시한다.
 * stackFrameVariables(지역 변수 값)는 v10 에서도 켜져 있던 값이라 그대로 둔다(2026-12-07).
 * `import type` 은 컴파일 때 지워지므로 아래 지연 require 의도(콜드스타트 절약)를 해치지 않는다.
 */
const PII_HEADER_DENY = ["forwarded", "-ip", "remote-", "via", "-user"];
export const SENTRY_DATA_COLLECTION: NonNullable<NodeOptions["dataCollection"]> = {
    userInfo: false,
    cookies: false,
    httpHeaders: { request: { deny: PII_HEADER_DENY }, response: { deny: PII_HEADER_DENY } },
    httpBodies: [],
    urlQueryParams: { deny: PII_HEADER_DENY },
    genAI: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    graphQL: { document: false, variables: false },
};

interface SentryLike {
    init(options: Pick<NodeOptions, "dsn" | "environment" | "tracesSampleRate" | "dataCollection">): void;
    captureException(error: unknown, options?: { extra?: Record<string, unknown> }): void;
    captureMessage(message: string, options?: { level?: string; extra?: Record<string, unknown> }): void;
    flush(timeoutMs?: number): Promise<boolean>;
}

let _sentry: SentryLike | null = null;
let _sentryInitialized = false;

function getSentry(): SentryLike | null {
    if (_sentryInitialized) return _sentry;
    _sentryInitialized = true;
    
    if (DSN && !IS_TEST) {
        try {
            // 지연 require 는 **의도**다 — 정적 import 로 바꾸면 모든 함수 인스턴스가
            // 콜드스타트마다 @sentry/node 를 로드한다(DSN 이 없어도). 유지할 것.
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            _sentry = require("@sentry/node");
            _sentry?.init({
                dsn: DSN,
                environment: "cloud-functions",
                tracesSampleRate: 0,
                dataCollection: SENTRY_DATA_COLLECTION,
            });
        } catch {
            // @sentry/node 로드 실패 시 무시
        }
    }
    return _sentry;
}

import { sendDiscordAlert } from "./discord";
import { scrubPiiObject, scrubPiiString } from "./scrubPii";

/**
 * Sentry 로 보낼 Error — 메시지·스택에 박힌 연락처를 지운다.
 *
 * 가릴 것이 없으면 **원본 객체를 그대로 반환**한다. 항상 사본으로 바꾸면 HttpsError 같은
 * 하위 타입과 부가 속성이 사라져 Sentry 의 그룹핑·분류가 나빠지므로, PII가 실제로
 * 발견된 경우에만 사본을 만든다.
 */
function scrubError(error: Error): Error {
    const safeMessage = scrubPiiString(error.message);
    const safeStack = error.stack ? scrubPiiString(error.stack) : undefined;
    if (safeMessage === error.message && safeStack === error.stack) return error;

    const clone = new Error(safeMessage);
    clone.name = error.name;
    if (safeStack) clone.stack = safeStack;
    return clone;
}

/**
 * Sentry에 에러를 전송한다.
 * DSN이 설정되지 않거나 테스트 환경이면 아무것도 하지 않는다.
 *
 * context 는 호출부가 자유롭게 담는 객체이고 Sentry(미국)·Discord(미국)로 나가므로,
 * 전송 직전에 개인정보를 걸러낸다([[scrubPii]]).
 */
export function captureError(
    error: unknown,
    context: Record<string, unknown> = {},
    options: { discord?: boolean } = {},
): void {
    const sentry = getSentry();
    if (!sentry) return;

    const safeContext = scrubPiiObject(context);
    let errorMessage: string;

    if (error instanceof Error) {
        errorMessage = scrubPiiString(error.message);
        sentry.captureException(scrubError(error), { extra: safeContext });
    } else {
        errorMessage = scrubPiiString(String(error));
        sentry.captureMessage(errorMessage, {
            level: "error",
            extra: safeContext,
        });
    }

    // 디스코드 웹훅 알림 병행 발송 (Fire-and-forget).
    // helpers.log("ERROR") 는 Sentry 설정 여부와 무관하게 자기가 Discord 를 보내므로 discord:false 로
    // 부른다 — 예전에는 여기서 한 번, log 에서 한 번 같은 오류가 두 번 나갔다.
    if (options.discord === false) return;
    sendDiscordAlert({
        title: "🚨 Cloud Functions Exception",
        description: `**Error:** ${errorMessage}\n\n**Context:**\n\`\`\`json\n${JSON.stringify(safeContext, null, 2)}\n\`\`\``.substring(0, 3999),
        color: 16711680, // Red
    }).catch(() => {});
}

/**
 * Sentry에 경고 메시지를 전송한다.
 */
export function captureWarning(message: string, context: Record<string, unknown> = {}): void {
    const sentry = getSentry();
    if (!sentry) return;
    // 알림톡 실패 경고처럼 외부 API 응답 문구를 그대로 담는 호출부가 있어,
    // 메시지 본문에도 번호가 박혀 오는 경우가 있다.
    sentry.captureMessage(scrubPiiString(message), {
        level: "warning",
        extra: scrubPiiObject(context),
    });
}

/**
 * 비동기 핸들러의 에러를 Sentry에 flush한다.
 * Cloud Functions의 짧은 수명주기에서 이벤트가 유실되지 않도록 보장.
 */
export async function flushSentry(timeoutMs = 2000): Promise<void> {
    if (!_sentry) return;
    await _sentry.flush(timeoutMs);
}
