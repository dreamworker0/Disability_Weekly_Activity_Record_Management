/**
 * recordAuditSession — 세션 접속기록(로그인/로그아웃) callable.
 *
 * ADR-0006 의 Phase 1 중 '세션' 절반. 접속기록 필수 항목 다섯 개 중 **접속지 정보(IP)** 는
 * 클라이언트가 알 수 없으므로, 로그인 직후 이 함수를 **세션당 1회** 호출해 서버가
 * `rawRequest` 에서 IP·User-Agent 를 뽑아 기록한다. 이후 열람 로그(Phase 2)는 여기서 발급한
 * `sessionId` 만 참조해 IP 를 조인한다 — 매 이벤트마다 callable 을 부르는 것보다 비용·지연이 훨씬 낫다.
 *
 * **로그인 실패와 접속 거부는 다르다.**
 *  - *인증 실패*(비밀번호 오류 등)는 Google 에서 끝나 우리 시스템에 도달하지 않는다. 우리
 *    개인정보처리시스템 밖의 사건이고, 기록 주체도 Google 이다. blocking function 을 붙여도
 *    잡히지 않는다 — beforeSignIn 은 자격증명 검증에 **성공한 뒤** 호출되기 때문이다.
 *  - *접속 거부*(미승인·비활성 계정, 삭제된 기관)는 **우리 시스템이 내린 판단**이라 반드시 남긴다.
 *    점검에서 의미 있는 신호(반복 거부 = 계정 도용 시도 가능성)도 이쪽이다.
 */
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { wrapHandler } from "../utils/helpers";
import { checkRateLimitByUid } from "../utils/rateLimit";
import { getRateLimits } from "../utils/constants";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import {
    expireAtFrom,
    PLATFORM_LOG_ORG,
    toYearMonthKst,
    type AuditLogEntry,
} from "../utils/auditLog";
import { z } from "zod";
import { boundedString, parseInput, docId, optionalInput } from "../utils/validateInput";

/** 프록시를 거치면 x-forwarded-for 에 콤마로 이어 붙는다 — 맨 앞이 실제 클라이언트 */
function extractIp(rawRequest: { ip?: string; headers: Record<string, unknown> }): string {
    const forwarded = rawRequest.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.trim()) {
        return forwarded.split(",")[0].trim();
    }
    return rawRequest.ip || "unknown";
}

function extractUserAgent(rawRequest: { headers: Record<string, unknown> }): string {
    const ua = rawRequest.headers["user-agent"];
    return typeof ua === "string" ? ua.slice(0, 300) : "unknown";
}

const inputSchema = z.object({
    action: z.enum(["login", "logout", "loginDenied"], {
        error: "action 은 login·logout·loginDenied 여야 합니다.",
    }),
    // 로그아웃이 참조하는 세션 ID. 없으면 서버가 새로 만든다.
    sessionId: optionalInput(docId("sessionId 가 올바르지 않습니다.")),
    // 거부 사유는 자유 텍스트라 상한만 둔다(문서에 그대로 저장된다).
    denyReason: optionalInput(boundedString("denyReason 이 올바르지 않습니다.", 500)),
});

export const recordAuditSession = onCall(
    { region: "asia-northeast3", enforceAppCheck: true },
    wrapHandler("recordAuditSession", async (request: CallableRequest) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "인증이 필요합니다.");
        }

        const { action, sessionId, denyReason } = parseInput(inputSchema, request.data);

        // 누구나 부를 수 있고 호출마다 법정 보존 대상(accessLogs)이 쌓인다 — 상한을 둔다.
        // 저장소 장애 때는 통과(기본) — 접속기록을 남기는 쪽이 막는 쪽보다 낫다.
        const rl = await getRateLimits("recordAuditSession");
        await checkRateLimitByUid("recordAuditSession", request.auth.uid, rl.max, rl.windowSec);

        // 거부 사유는 정해진 코드만 받는다 — 자유 문자열을 받으면 로그에 개인정보가 흘러들 수 있다.
        const DENY_REASONS = ["inactive", "pending", "orgDeleted", "noUserDoc"] as const;
        const reason = DENY_REASONS.includes(denyReason as typeof DENY_REASONS[number])
            ? (denyReason as string)
            : "unknown";

        const token = request.auth.token as { role?: string; orgId?: string };
        const orgId = token.orgId || PLATFORM_LOG_ORG;
        const now = new Date();

        const entry: AuditLogEntry = {
            actorUid: request.auth.uid,
            actorRole: token.role || "unknown",
            // 로그아웃은 로그인 때 발급한 세션을 가리키고, 로그인은 자기 문서 ID 가 세션이 된다.
            sessionId: action === "logout" ? (sessionId || null) : null,
            at: Timestamp.fromDate(now),
            yearMonth: toYearMonthKst(now),
            action,
            resource: "session",
            subjectIds: [],
            changedFields: [],
            source: "client",
            expireAt: expireAtFrom(now),
            ip: extractIp(request.rawRequest),
            userAgent: extractUserAgent(request.rawRequest),
            ...(action === "loginDenied" ? { denyReason: reason } : {}),
        };

        const ref = await getFirestore()
            .collection(`organizations/${orgId}/accessLogs`)
            .add(entry);

        // 로그인 로그의 문서 ID 가 곧 sessionId — 이후 로그가 이 키로 IP 를 조인한다.
        return { sessionId: action === "login" ? ref.id : (sessionId ?? null) };
    }),
);
