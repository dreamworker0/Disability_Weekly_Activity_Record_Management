/**
 * auditSession — 접속기록 세션(로그인/로그아웃) 기록 클라이언트.
 *
 * 접속기록 필수 항목의 **접속지 정보(IP)** 는 브라우저가 자기 공인 IP 를 알 수 없어
 * 서버(callable `recordAuditSession`)가 채운다. 로그인 직후 **세션당 1회** 호출하고,
 * 발급받은 sessionId 를 이후 로그(Phase 2 열람 기록)가 참조한다.
 *
 * ⚠️ 기록 실패가 로그인·로그아웃을 막지 않는다 — fire-and-forget 으로 처리하고 콘솔에만 남긴다.
 *    감사 로그 때문에 사용자가 서비스를 못 쓰는 상황이 생기면 안 된다.
 * ⚠️ 자체 오프라인 큐를 만들지 않는다(R9). 실패한 세션 기록은 재시도하지 않는다.
 */
import { logger } from './logger';

const SESSION_KEY = 'auditSessionId';

/** 같은 탭에서 중복 호출되는 것을 막는다 (onAuthStateChanged 는 여러 번 불릴 수 있다) */
let inFlight = false;

function readSessionId(): string | null {
    try {
        return sessionStorage.getItem(SESSION_KEY);
    } catch {
        // 프라이빗 모드 등에서 sessionStorage 접근 자체가 막힐 수 있다
        return null;
    }
}

function writeSessionId(sessionId: string | null): void {
    try {
        if (sessionId) sessionStorage.setItem(SESSION_KEY, sessionId);
        else sessionStorage.removeItem(SESSION_KEY);
    } catch {
        /* 저장 실패는 무시 — 세션 조인만 못 할 뿐 로그 자체는 서버에 남는다 */
    }
}

async function callRecordSession(
    action: 'login' | 'logout' | 'loginDenied',
    sessionId?: string | null,
    denyReason?: AccessDenyReason,
) {
    const { getFunctions, httpsCallable } = await import('firebase/functions');
    const functions = getFunctions(undefined, 'asia-northeast3');
    const record = httpsCallable(functions, 'recordAuditSession');
    const res = await record({ action, sessionId: sessionId ?? undefined, denyReason });
    return (res.data as { sessionId?: string | null })?.sessionId ?? null;
}

/**
 * 로그인 접속기록. 이미 이 탭에서 기록했으면 아무 것도 하지 않는다.
 */
export async function startAuditSession(): Promise<void> {
    if (inFlight || readSessionId()) return;
    inFlight = true;
    try {
        const sessionId = await callRecordSession('login');
        writeSessionId(sessionId);
    } catch (err) {
        logger.error('[auditSession] 로그인 접속기록 실패:', err);
    } finally {
        inFlight = false;
    }
}

/**
 * 로그아웃 접속기록. 실제 signOut 직전에 부른다 —
 * signOut 이 끝나면 callable 인증이 사라져 기록할 수 없다.
 */
export async function endAuditSession(): Promise<void> {
    const sessionId = readSessionId();
    try {
        await callRecordSession('logout', sessionId);
    } catch (err) {
        logger.error('[auditSession] 로그아웃 접속기록 실패:', err);
    } finally {
        writeSessionId(null);
    }
}

/** 세션 조인 키 — Phase 2 열람 로그가 사용한다 */
export function currentAuditSessionId(): string | null {
    return readSessionId();
}

/**
 * 서비스가 접속을 거부한 사유.
 * 정해진 코드만 쓴다 — 자유 문자열을 서버로 보내면 로그에 개인정보가 흘러들 수 있다.
 */
export type AccessDenyReason = 'inactive' | 'pending' | 'orgDeleted' | 'noUserDoc';

/** 같은 사유를 화면 재렌더마다 다시 남기지 않는다 */
const deniedReported = new Set<AccessDenyReason>();

/**
 * **접속 거부** 기록 — 인증(Google)은 통과했지만 서비스가 막은 경우.
 *
 * 인증 실패 자체(비밀번호 오류 등)는 Google 에서 끝나 우리 시스템에 도달하지 않는다.
 * 반면 미승인·비활성 계정, 삭제된 기관의 접속 시도는 **우리가 내린 판단**이라 남겨야 하고,
 * 반복되면 계정 도용 시도를 의심할 근거가 된다(점검 항목).
 */
export async function recordAccessDenied(reason: AccessDenyReason): Promise<void> {
    if (deniedReported.has(reason)) return;
    deniedReported.add(reason);
    try {
        await callRecordSession('loginDenied', null, reason);
    } catch (err) {
        logger.error('[auditSession] 접속 거부 기록 실패:', err);
    }
}
