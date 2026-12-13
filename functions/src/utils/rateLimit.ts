/**
 * rateLimit — Firestore 기반 Rate Limiting 유틸리티
 * 사용자(uid) 또는 IP별로 요청 횟수를 제한한다.
 *
 * ## fail-open 이 기본이고, 비용이 드는 곳만 fail-closed
 *
 * Firestore 접근이 실패했을 때 기본 동작은 **통과**(fail-open)다 — 레이트리밋 저장소 장애가
 * 곧 기능 전면 중단이 되지 않게 하는 의도된 선택이다. 다만 그 트레이드오프가 성립하지 않는
 * 엔드포인트가 있다: **호출 한 번이 곧 돈**인 곳(Gemini OCR·AI, 비인증 기관 신청)에서는
 * 리밋이 꺼진 창이 곧 비용 남용 창이다. 그런 호출부는 `{ failClosed: true }` 로 거부를 택한다.
 */
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { log } from "./helpers";

const RATE_LIMIT_COLLECTION = "_rateLimits";

/** 전역(호출자 무관) 상한의 주체 키. `_rateLimits/{fn}:__global__:{window}` 한 문서로 센다. */
const GLOBAL_SUBJECT = "__global__";

export interface RateLimitOptions {
    /**
     * Firestore 접근 실패 시 요청을 **거부**한다(기본값 false = 통과).
     *
     * 호출 한 번이 외부 API 비용으로 이어지는 엔드포인트에만 쓴다. 켜면 Firestore 장애가
     * 그 기능의 가용성 장애로 전이되는 대신, 리밋이 꺼진 채 열려 있는 창이 없어진다.
     */
    failClosed?: boolean;
}

/**
 * 시간 윈도우 키 생성 (분 단위 또는 시간 단위)
 */
function getWindowKey(windowSeconds: number): string {
    const now = Date.now();
    const windowMs = windowSeconds * 1000;
    const windowStart = Math.floor(now / windowMs) * windowMs;
    return String(windowStart);
}

/** 윈도우 길이를 사람이 읽는 문구로. */
function windowLabel(windowSeconds: number): string {
    if (windowSeconds >= 86400) return `${Math.floor(windowSeconds / 86400)}일`;
    if (windowSeconds >= 3600) return `${Math.floor(windowSeconds / 3600)}시간`;
    return `${Math.floor(windowSeconds / 60)}분`;
}

/**
 * 카운터 1건을 트랜잭션으로 소비한다.
 *
 * @returns 초과했으면 `{ exceeded: true }`. Firestore 접근이 실패하면 예외를 그대로 던진다 —
 *          fail-open/closed 판단은 호출한 공개 함수가 한다.
 */
async function consume(
    docId: string,
    fields: Record<string, unknown>,
    maxRequests: number,
    windowSeconds: number,
): Promise<{ exceeded: boolean; count: number }> {
    const db = getFirestore();
    const ref = db.collection(RATE_LIMIT_COLLECTION).doc(docId);

    return await db.runTransaction(async (tx) => {
        const doc = await tx.get(ref);
        const currentCount = doc.exists ? (doc.data()?.count || 0) : 0;

        if (currentCount >= maxRequests) {
            return { exceeded: true, count: currentCount };
        }

        tx.set(ref, {
            ...fields,
            count: FieldValue.increment(1),
            expiresAt: new Date(Date.now() + windowSeconds * 1000),
            updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });

        return { exceeded: false, count: currentCount + 1 };
    });
}

/**
 * Rate Limit 검사 (onCall 함수용 — uid 기반)
 *
 * @param functionName 함수 이름 (예: "ocrDocument")
 * @param uid 사용자 UID (비인증 엔드포인트는 이메일 등 식별자를 대신 넣는다)
 * @param maxRequests 윈도우 내 최대 요청 수
 * @param windowSeconds 시간 윈도우 (초)
 * @param options `failClosed` — Firestore 장애 시 통과(기본) 대신 거부
 * @throws HttpsError("resource-exhausted") 초과 시
 * @throws HttpsError("unavailable") failClosed 이고 Firestore 접근이 실패했을 때
 */
export async function checkRateLimitByUid(
    functionName: string,
    uid: string,
    maxRequests: number,
    windowSeconds: number,
    options: RateLimitOptions = {},
): Promise<void> {
    const docId = `${functionName}:${uid}:${getWindowKey(windowSeconds)}`;

    let result: { exceeded: boolean; count: number };
    try {
        result = await consume(docId, { functionName, uid }, maxRequests, windowSeconds);
    } catch (err) {
        return handleStoreFailure(functionName, { uid }, err, options);
    }

    if (result.exceeded) {
        log("WARNING", functionName, "Rate limit exceeded", { uid, count: result.count, maxRequests, windowSeconds });
        throw new HttpsError(
            "resource-exhausted",
            `요청이 너무 많습니다. ${windowLabel(windowSeconds)} 후 다시 시도해주세요.`
        );
    }
}

/**
 * 전역 상한 검사 — 호출자와 무관하게 이 함수의 총 호출 수를 센다.
 *
 * 호출자별 키만 있으면 **키를 갈아 끼울 수 있는 비인증 엔드포인트**에서는 상한이 없는 것과
 * 같다(예: `submitOrgApplication` 은 이메일을 키로 쓰는데 이메일은 공격자가 정한다).
 * 전역 상한은 그 경우의 최종 방어선이므로 정상 사용량보다 넉넉히 두고, 넘으면 거부한다.
 *
 * @throws HttpsError("resource-exhausted") 초과 시
 */
export async function checkGlobalRateLimit(
    functionName: string,
    maxRequests: number,
    windowSeconds: number,
    options: RateLimitOptions = {},
): Promise<void> {
    const docId = `${functionName}:${GLOBAL_SUBJECT}:${getWindowKey(windowSeconds)}`;

    let result: { exceeded: boolean; count: number };
    try {
        result = await consume(docId, { functionName, uid: GLOBAL_SUBJECT }, maxRequests, windowSeconds);
    } catch (err) {
        return handleStoreFailure(functionName, { scope: "global" }, err, options);
    }

    if (result.exceeded) {
        // 전역 상한에 닿는 것은 정상 트래픽이 아니다 — 운영자가 봐야 하므로 count 를 남긴다.
        log("WARNING", functionName, "Global rate limit exceeded", { count: result.count, maxRequests, windowSeconds });
        throw new HttpsError(
            "resource-exhausted",
            "현재 요청이 몰려 접수를 잠시 제한하고 있습니다. 잠시 후 다시 시도해주세요."
        );
    }
}

/** Firestore 접근 실패 처리 — fail-open(로그만) 또는 fail-closed(거부). */
function handleStoreFailure(
    functionName: string,
    context: Record<string, unknown>,
    err: unknown,
    options: RateLimitOptions,
): void {
    // HttpsError 는 그대로 재전파 (consume 안에서는 던지지 않지만 방어적으로)
    if (err instanceof HttpsError) throw err;

    const error = (err as Error).message;
    if (options.failClosed) {
        log("ERROR", functionName, "Rate limit check failed, rejecting request (fail-closed)", { ...context, error });
        throw new HttpsError(
            "unavailable",
            "일시적인 오류로 요청을 처리할 수 없습니다. 잠시 후 다시 시도해주세요."
        );
    }
    log("WARNING", functionName, "Rate limit check failed, allowing request", { ...context, error });
}

/**
 * Rate Limit 검사 (onRequest 함수용 — IP 기반)
 *
 * 현재 onRequest 함수가 없어 호출부는 없다 — 새 HTTP 함수를 만들 때 쓰는 기본 도구로 둔다
 * (.agent/skills/add-rate-limiting). 2026-11 유일한 호출부였던 holidayProxy 를 지웠다.
 *
 * @param functionName 함수 이름
 * @param ip 클라이언트 IP
 * @param maxRequests 윈도우 내 최대 요청 수
 * @param windowSeconds 시간 윈도우 (초)
 * @returns true면 초과, false면 통과. Firestore 장애 시 fail-open 으로 false.
 */
export async function checkRateLimitByIp(
    functionName: string,
    ip: string,
    maxRequests: number,
    windowSeconds: number
): Promise<boolean> {
    // IP에 포함된 특수문자(콜론, 점)를 안전한 문자로 치환
    const safeIp = ip.replace(/[.:]/g, "_");
    const docId = `${functionName}:${safeIp}:${getWindowKey(windowSeconds)}`;

    try {
        const { exceeded } = await consume(docId, { functionName, ip: safeIp }, maxRequests, windowSeconds);
        if (exceeded) {
            log("WARNING", functionName, "Rate limit exceeded (IP)", { ip: safeIp, maxRequests, windowSeconds });
        }
        return exceeded;
    } catch (err) {
        // Firestore 에러 시 Rate Limit을 무시하고 통과
        log("WARNING", functionName, "Rate limit check failed (IP), allowing request", { ip: safeIp, error: (err as Error).message });
        return false;
    }
}

/** Google 프론트엔드·부하분산기와 사설망 주소 — 클라이언트 주소가 아니다 */
function isInfraIp(ip: string): boolean {
    return /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|35\.191\.|130\.211\.)/.test(ip);
}

function normalizeIp(raw: string): string | null {
    const ip = raw.trim().slice(0, 45);
    // IP 모양이 아니면 버린다 — 걸러낸 잔재를 문서 ID 로 쓰면 서로 다른 입력이 같은 키로
    // 뭉쳐 카운트가 뒤섞인다. (IPv4 = 점 4묶음, IPv6 = 16진수와 콜론만.)
    const isIpv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(ip);
    const isIpv6 = ip.includes(":") && /^[0-9a-fA-F:]+$/.test(ip);
    return isIpv4 || isIpv6 ? ip : null;
}

/**
 * 콜러블 요청에서 클라이언트 IP 를 뽑는다.
 *
 * `x-forwarded-for` 는 보내는 사람이 채워 보낼 수 있고, Google 프론트엔드는 실제 접속 주소를
 * **맨 뒤에 덧붙인다**. 예전에는 첫 항목을 믿어서 요청마다 가짜 주소를 넣으면 IP 상한을 끝없이
 * 피할 수 있었다 — 그렇게 전역 하루 상한(200회)을 다 써 버리면 진짜 기관의 신청·문의가 24시간
 * 막혔다(보안 점검 10번). 그래서 **뒤에서부터** 읽는다. 부하분산기를 거치면 그 주소가 맨 뒤에
 * 붙으므로 Google 인프라·사설망 주소는 건너뛴다.
 *
 * @returns Firestore 문서 ID 로 쓸 수 있게 정규화한 IP. 알 수 없으면 `"unknown"`.
 */
export function clientIpOf(rawRequest: { headers?: Record<string, unknown>; ip?: string } | undefined): string {
    const forwarded = rawRequest?.headers?.["x-forwarded-for"];
    const chain = Array.isArray(forwarded) ? forwarded.join(",") : forwarded;
    const hops = typeof chain === "string" ? chain.split(",") : [];
    for (let i = hops.length - 1; i >= 0; i--) {
        const ip = normalizeIp(hops[i]);
        if (ip && !isInfraIp(ip)) return ip;
    }
    const direct = typeof rawRequest?.ip === "string" ? normalizeIp(rawRequest.ip) : null;
    return direct ?? "unknown";
}

/**
 * 만료된 Rate Limit 문서 정리
 * (주의: 현재 시스템 스케줄러에서 해제되었습니다. 비용 최적화를 위해
 * `expiresAt` 필드 TTL 정책으로 수명주기를 관리한다 — firestore.indexes.json fieldOverrides 에 코드로 둔다.
 * 2026-11 이전에는 "콘솔에서 설정해야 한다" 는 주석만 있고 실제로는 어디에도 걸려 있지 않았다.)
 */
export async function cleanupExpiredRateLimits(): Promise<number> {
    const db = getFirestore();
    const now = new Date();

    const expired = await db.collection(RATE_LIMIT_COLLECTION)
        .where("expiresAt", "<", now)
        .limit(500)
        .get();

    if (expired.empty) return 0;

    const batch = db.batch();
    expired.docs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();

    log("INFO", "cleanupRateLimits", `Cleaned up ${expired.size} expired rate limit entries`);
    return expired.size;
}
