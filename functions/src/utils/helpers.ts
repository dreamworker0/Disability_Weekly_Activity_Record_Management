/**
 * helpers — Cloud Functions 공통 유틸리티
 * 구조화 로깅, HTTP 에러 래퍼, Callable 에러 래퍼
 */
// Request 는 express 가 아니라 **firebase-functions 가 내보내는 타입**을 쓴다.
// onRequest 핸들러의 실제 인자 타입이 이것이고, express 쪽 Request 로 적으면
// firebase-functions 가 express 타입을 올릴 때마다(7.3 에서 실제로 발생) 시그니처가 어긋난다.
import type { Response } from "express";
import { getAuth } from "firebase-admin/auth";
import { HttpsError, type Request } from "firebase-functions/v2/https";
import { captureError, flushSentry } from "./sentry";
import { sendDiscordAlert } from "./discord";
import { scrubPiiObject } from "./scrubPii";

type Severity = "DEBUG" | "INFO" | "WARNING" | "ERROR";

/**
 * HTTP 요청에서 Firebase Auth ID 토큰을 검증
 * Authorization: Bearer <idToken> 헤더에서 토큰을 추출하여 검증한다.
 * @returns 검증된 사용자 UID, 실패 시 null
 */
export async function verifyAuthToken(req: Request): Promise<string | null> {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) return null;
    const idToken = authHeader.slice(7);
    try {
        const decoded = await getAuth().verifyIdToken(idToken);
        return decoded.uid;
    } catch {
        return null;
    }
}

/**
 * 구조화 로깅 — Cloud Logging에서 severity 기반 필터링 가능
 */
export function log(severity: Severity, functionName: string, message: string, extra: Record<string, unknown> = {}): void {
    const entry = {
        severity,
        function: functionName,
        message,
        timestamp: new Date().toISOString(),
        ...extra,
    };

    if (severity === "ERROR") {
        // Cloud Logging 에는 원본을 남긴다 — 장애 대응에 필요하고, 구글은 처리방침에 공개된 수탁자다.
        console.error(JSON.stringify(entry));

        // 국외 채널(Sentry·Discord)로는 걸러낸 사본만 보낸다. 이름처럼 값 패턴이 없는 PII는
        // 키 이름으로만 판별되므로, Discord 필드를 만들기 **전에** 걸러야 한다.
        const safeExtra = scrubPiiObject(extra);

        // Discord 는 바로 아래에서 한 번만 보낸다 — captureError 의 병행 발송은 끈다(중복 알림 방지).
        // (captureError 쪽 발송은 Sentry 가 없으면 아예 나가지 않으므로, 여기 발송을 남겨야 항상 알림이 간다.)
        captureError(new Error(message), { function: functionName, ...safeExtra }, { discord: false });

        // Discord Webhook으로 심각한 에러 즉시 알림
        sendDiscordAlert({
            title: `🚨 Cloud Function Error: ${functionName}`,
            description: message,
            fields: Object.entries(safeExtra)
                .map(([name, value]) => ({
                    name,
                    value: String(value).substring(0, 1024),
                }))
                .slice(0, 25), // Discord Embed 길이/필드 제한 방어
        }).catch((e) => console.error("[Discord] 발송 실패", e));
    } else if (severity === "WARNING") {
        console.warn(JSON.stringify(entry));
    } else if (severity === "DEBUG") {
        console.debug(JSON.stringify(entry));
    } else {
        console.log(JSON.stringify(entry));
    }
}

/**
 * onRequest 핸들러용 에러 래퍼
 * try-catch를 감싸서 일관된 에러 응답과 구조화 로깅 제공
 */
export function wrapHttps(functionName: string, handler: (req: Request, res: Response) => Promise<void>): (req: Request, res: Response) => Promise<void> {
    return async (req: Request, res: Response) => {
        try {
            await handler(req, res);
        } catch (err: unknown) {
            const error = err as Error;
            log("ERROR", functionName, error.message, {
                stack: error.stack,
                method: req.method,
                path: req.path,
            });
            await flushSentry();
            if (!res.headersSent) {
                res.status(500).json({ error: `${functionName} 처리 중 오류가 발생했습니다.` });
            }
        }
    };
}

/**
 * 핸들러가 이미 `log("ERROR")` 로 보고한 뒤 던지는 internal 오류에 붙인다 — wrapHandler 가 다시
 * 보고하지 않게 한다(같은 장애가 Sentry·Discord 에 두 번 가지 않도록).
 *   `throw new HttpsError("internal", "…", ALREADY_REPORTED);`
 */
export const ALREADY_REPORTED = { reported: true } as const;

/**
 * onCall / onDocumentCreated 등 비-HTTP 핸들러용 에러 래퍼
 *
 * - HttpsError 중 `internal`: 핸들러가 예상치 못한 오류를 클라이언트용으로 감싼 것이다(이 저장소의
 *   콜러블 대부분이 그렇게 한다). ERROR 로 보고 → Sentry·Discord. 이미 보고했으면(ALREADY_REPORTED)
 *   다시 보고하지 않고, 서버리스 동결 전에 Sentry 전송만 마저 끝낸다.
 * - 그 밖의 HttpsError (invalid-argument, resource-exhausted 등 클라이언트 원인):
 *   WARNING 레벨로만 로깅 → Discord 알림 없음
 * - HttpsError 가 아닌 예외: ERROR 레벨로 로깅 → Discord 알림 발송
 *
 * 예전에는 onCall 23개 중 submitOrgApplication 하나만 이 래퍼를 썼고, 나머지는 예상치 못한 오류를
 * console.error 로만 남겨 Sentry·Discord 에 닿지 않았다(callableGuardCoverage.test 가 이제 고정한다).
 */
export function wrapHandler<T extends unknown[], R>(functionName: string, handler: (...args: T) => Promise<R>): (...args: T) => Promise<R> {
    return async (...args: T) => {
        try {
            return await handler(...args);
        } catch (err: unknown) {
            const error = err as Error;
            if (err instanceof HttpsError && err.code === "internal") {
                const details = err.details as { reported?: boolean } | undefined;
                if (!details?.reported) {
                    log("ERROR", functionName, `[internal] ${error.message}`, { stack: error.stack });
                }
                await flushSentry();
            } else if (err instanceof HttpsError) {
                // 클라이언트 에러 — Discord 알림 없이 WARNING만 기록
                log("WARNING", functionName, `[${err.code}] ${error.message}`);
            } else {
                // 예상치 못한 시스템 오류 — ERROR + Discord 알림
                log("ERROR", functionName, error.message, { stack: error.stack });
                await flushSentry();
            }
            throw err; // 호출자에게 에러 전파
        }
    };
}
