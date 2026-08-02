/**
 * recordAuditSession — 세션 접속기록(로그인/로그아웃) callable.
 *
 * ADR-0006 의 Phase 1 중 '세션' 절반. 접속기록 필수 항목 다섯 개 중 **접속지 정보(IP)** 는
 * 클라이언트가 알 수 없으므로, 로그인 직후 이 함수를 **세션당 1회** 호출해 서버가
 * `rawRequest` 에서 IP·User-Agent 를 뽑아 기록한다. 이후 열람 로그(Phase 2)는 여기서 발급한
 * `sessionId` 만 참조해 IP 를 조인한다 — 매 이벤트마다 callable 을 부르는 것보다 비용·지연이 훨씬 낫다.
 *
 * ⚠️ 로그인 **실패** 는 여기서 남길 수 없다. Google 팝업 인증이 클라이언트에서 끝나 서버가
 *    관측하지 못하고, 미인증 호출을 열면 그 자체가 남용 통로가 된다. Identity Platform 의
 *    blocking function 이 필요하며 별도 과제로 둔다(내부관리계획 제7.3조의 미충족 항목).
 */
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import {
    expireAtFrom,
    PLATFORM_LOG_ORG,
    toYearMonthKst,
    type AuditLogEntry,
} from "../utils/auditLog";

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

export const recordAuditSession = onCall(
    { region: "asia-northeast3", enforceAppCheck: true },
    async (request) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "인증이 필요합니다.");
        }

        const { action, sessionId } = request.data as {
            action?: "login" | "logout";
            sessionId?: string;
        };
        if (action !== "login" && action !== "logout") {
            throw new HttpsError("invalid-argument", "action 은 login 또는 logout 이어야 합니다.");
        }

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
        };

        const ref = await getFirestore()
            .collection(`organizations/${orgId}/accessLogs`)
            .add(entry);

        // 로그인 로그의 문서 ID 가 곧 sessionId — 이후 로그가 이 키로 IP 를 조인한다.
        return { sessionId: action === "login" ? ref.id : (sessionId ?? null) };
    },
);
