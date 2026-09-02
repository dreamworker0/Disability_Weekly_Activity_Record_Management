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
 * ⚠️ 만료 토큰 거부(`unauthenticated`)는 callWithTokenRefresh 가 갱신 후 한 번 복구한다 —
 *    시계가 밀린 기기에서 로그인 기록이 통째로 빠지는 것을 막는다(2026-09-02 listOrgMembers 실사례).
 */
import { logger } from './logger';
import { callWithTokenRefresh } from './callable';

const SESSION_KEY = 'auditSessionId';

/**
 * 첫 호출이 서버에 닿지 못했을 때 다시 시도하기 전 대기 시간.
 * 더 길게 잡으면 로그인 직후 흐름이 눈에 띄게 느려진다.
 */
const RETRY_DELAY_MS = 1500;

/** 같은 탭에서 중복 호출되는 것을 막는다 (onAuthStateChanged 는 여러 번 불릴 수 있다) */
let inFlight = false;

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * 다시 시도해 볼 가치가 있는 실패인가.
 *
 * 콜러블 SDK 는 **서버에 닿지도 못한 네트워크 단계 실패를 `internal` 로 보고**한다
 * (2026-08-02 사례: 콜드 스타트 중 첫 호출이 internal → 두 번째 호출은 200).
 * 권한·인수 오류는 다시 시도해도 같은 결과라 구분한다.
 */
function isTransientFailure(err: unknown): boolean {
    const code = (err as { code?: string })?.code ?? '';
    return code.endsWith('internal')
        || code.endsWith('unavailable')
        || code.endsWith('deadline-exceeded')
        || code.endsWith('aborted');
}

/**
 * 접속기록 실패 보고 — **error 가 아니라 warning 이다.**
 *
 * 이 경로는 fire-and-forget 이라 실패해도 사용자 작업은 그대로 진행된다. 일시적 실패에
 * error 알람을 울리면(실제로 성공한 기록에 알람이 울린 사례가 있다) 정작
 * "기록이 계속 실패한다"는 진짜 신호가 노이즈에 묻힌다.
 *
 * 그렇다고 조용히 삼키지도 않는다 — 세션 기록이 지속적으로 실패하면 **법정 기록을 잃는다.**
 * Sentry 에 warning 으로 남겨 추이는 보이게 한다.
 */
function reportFailure(what: string, err: unknown): void {
    const code = (err as { code?: string })?.code ?? 'unknown';
    logger.warn(`[auditSession] ${what} 접속기록 실패 (code=${code})`);
}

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
    const res = await callWithTokenRefresh<
        { action: 'login' | 'logout' | 'loginDenied'; sessionId?: string; denyReason?: AccessDenyReason },
        { sessionId?: string | null }
    >('recordAuditSession', { action, sessionId: sessionId ?? undefined, denyReason });
    return res.data?.sessionId ?? null;
}

/**
 * 로그인 접속기록. 이미 이 탭에서 기록했으면 아무 것도 하지 않는다.
 *
 * 일시적 실패면 **한 번만** 다시 시도한다. 첫 호출이 서버에 닿았는데 응답만 유실된 경우
 * 로그인 기록이 2건 남을 수 있는데, 그 편이 **법정 기록을 아예 잃는 것보다 낫다**
 * (점검 화면에서는 몇 초 차 로그인 2건으로 보일 뿐이다).
 *
 * ⚠️ 이 재시도는 알림톡 재발송 금지 원칙과 상충하지 않는다 — 저쪽은 외부로 나가는
 *    비멱등 발송이고, 이쪽은 내부 로그 적재다.
 */
export async function startAuditSession(): Promise<void> {
    if (inFlight || readSessionId()) return;
    inFlight = true;
    try {
        let sessionId: string | null;
        try {
            sessionId = await callRecordSession('login');
        } catch (err) {
            if (!isTransientFailure(err)) throw err;
            await delay(RETRY_DELAY_MS);
            sessionId = await callRecordSession('login');
        }
        writeSessionId(sessionId);
    } catch (err) {
        reportFailure('로그인', err);
    } finally {
        inFlight = false;
    }
}

/**
 * 로그아웃 접속기록. 실제 signOut 직전에 부른다 —
 * signOut 이 끝나면 callable 인증이 사라져 기록할 수 없다.
 *
 * **여기서는 재시도하지 않는다.** 로그아웃 직전이라 재시도 대기가 곧 사용자가 체감하는
 * 지연이 된다. 로그아웃 기록은 로그인 기록과 세션 ID 로 이어져 있어 누락되더라도
 * "접속했다"는 사실 자체는 남는다.
 */
export async function endAuditSession(): Promise<void> {
    const sessionId = readSessionId();
    try {
        await callRecordSession('logout', sessionId);
    } catch (err) {
        reportFailure('로그아웃', err);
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
        reportFailure('접속 거부', err);
    }
}

/** 테스트 전용 — 모듈 전역 상태(진행 플래그·거부 사유 중복 억제)를 초기화한다. */
export function __resetAuditSessionForTests(): void {
    inFlight = false;
    deniedReported.clear();
    writeSessionId(null);
}
