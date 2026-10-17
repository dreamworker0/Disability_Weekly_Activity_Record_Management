/**
 * auditLog — 접속기록 중 **열람·다운로드·인쇄** 계측 (ADR-0006 Phase 2).
 *
 * 쓰기(생성·수정·삭제)는 서버 트리거가 남긴다(functions/src/triggers/auditDataWrite.ts).
 * 반면 **읽기는 서버가 볼 수 없다** — 클라이언트 SDK 가 Firestore 를 직접 읽기 때문이다.
 * 민감 읽기를 전부 callable 로 돌리는 안은 실시간 구독·오프라인 퍼시스턴스·월 델타 캐시를
 * 무너뜨리므로 채택하지 않았다(ADR-0006 §2, R4). 그래서 열람 기록만 클라이언트가 남긴다.
 *
 * 신뢰 경계 — 클라이언트가 남기는 기록이므로 **행위자·시각·보관기간은 규칙이 강제**한다
 * (firestore.rules 의 accessLogs: actorUid == auth.uid, at == request.time, expireAt 범위).
 * 남는 구멍은 "무엇을 봤는지"를 속이거나 아예 기록하지 않는 것 — 클라이언트 SDK 구조의
 * 한계이고 App Check·최소권한 규칙으로 완화하며 내부관리계획에 명시한다.
 *
 * ⚠️ 원칙 세 가지
 *  1. **조회 1건 = 로그 1건이 아니다.** "누가·언제·어디서·어떤 대상 집합을 열었나"만 남긴다.
 *     화면 재렌더·리스너 재구독마다 남기면 로그가 부풀어 오히려 점검이 불가능해진다(고시 제8조 2항).
 *  2. **로그 본문에 개인정보 값을 넣지 않는다.** 식별자(subjectIds)까지만 — 이름·장애유형 금지.
 *  3. **기록 실패가 기능을 막지 않는다.** 전부 fire-and-forget. 자체 오프라인 큐도 만들지 않는다(R9)
 *     — Firestore 네이티브 오프라인 퍼시스턴스에 맡기고 강제종료 시 소량 유실은 허용한다.
 */
import { collection, doc, serverTimestamp, Timestamp, writeBatch } from 'firebase/firestore';
import { auth, db } from './firebase';
import { currentAuditSessionId } from './auditSession';
import { logger } from './logger';

/** 보관 기간 — 민감정보(장애유형)를 처리하므로 2년(고시 제8조 1항) */
export const AUDIT_RETENTION_DAYS = 730;

/** 기관에 속하지 않는 행위자(superAdmin)의 기록을 모으는 가상 기관 ID */
export const PLATFORM_LOG_ORG = '_platform';

/**
 * 문서 하나에 담는 정보주체 ID 상한. 초과하면 ID 를 버리고 **조회 조건**으로 갈음한다 —
 * 고시 안내서가 대량조회에 대해 인정하는 방식이고, 로그 문서가 비대해지는 것도 막는다.
 */
export const MAX_SUBJECT_IDS = 20;

const FLUSH_SIZE = 20;
const FLUSH_DELAY_MS = 10_000;
/** 같은 열람을 다시 남기지 않는 창 — 탭 전환·재렌더 폭주를 흡수한다 */
const DEDUPE_WINDOW_MS = 10 * 60 * 1000;
/** 큐가 무한히 자라지 않게 하는 상한 (네트워크 단절 중 계속 쌓이는 경우) */
const MAX_QUEUE = 200;
const MAX_DEDUPE_KEYS = 500;

export type ClientAuditAction = 'read' | 'export' | 'print';

export interface AuditEventInput {
    /** 열람 대상 기관. 일반 사용자는 토큰 값으로 고정되므로 superAdmin 경로에서만 의미가 있다. */
    orgId?: string | null;
    resource: string;
    /** 점검 시 맥락이 되는 화면 이름 (예: 'BeneficiaryManager') */
    screen: string;
    /** 처리한 정보주체 식별자. 상한을 넘으면 저장하지 않고 개수·조건만 남긴다. */
    subjectIds?: string[];
    /** subjectIds 를 넘기기 어려운 대량조회용 — 실제 대상 수 */
    subjectCount?: number;
    /** 조회 조건 (예: '2026-08 / A반') — 대량조회의 대상 집합을 설명한다 */
    queryCond?: string;
}

interface QueuedEvent extends AuditEventInput {
    action: ClientAuditAction;
}

const queue: QueuedEvent[] = [];
const lastLoggedAt = new Map<string, number>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let listenersBound = false;

/** 'YYYY-MM' (KST) — 점검은 한국 시간 월 단위로 한다. 복합색인 회피용 필드. */
export function toYearMonthKst(date: Date): string {
    const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
    return `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * 같은 열람인지 판정하는 키. 대상 집합이 달라지면 다른 열람으로 본다.
 * subjectIds 는 순서가 흔들려도 같은 집합이면 같은 키가 되도록 정렬한다.
 */
export function buildDedupeKey(event: QueuedEvent): string {
    const subjects = [...(event.subjectIds ?? [])].sort().join(',');
    // 대상 기관도 키에 넣는다 — superAdmin 이 여러 기관을 차례로 열 때 대상 집합이 같아도
    // (예: 정보주체 없이 조회 조건만 남기는 열람) 기관마다 따로 남아야 한다.
    return [event.action, event.orgId ?? '', event.resource, event.screen, event.queryCond ?? '', subjects].join('|');
}

/**
 * 정보주체 정보를 로그에 담을 형태로 줄인다.
 * 상한을 넘으면 ID 를 버리되 **개수는 남긴다** — 대상 규모는 점검의 핵심 단서다.
 */
export function capSubjects(
    subjectIds: string[] | undefined,
    subjectCount: number | undefined,
): { subjectIds: string[]; subjectCount: number } {
    const ids = subjectIds ?? [];
    const count = subjectCount ?? ids.length;
    return ids.length > MAX_SUBJECT_IDS ? { subjectIds: [], subjectCount: count } : { subjectIds: ids, subjectCount: count };
}

function bindFlushListeners(): void {
    if (listenersBound || typeof window === 'undefined') return;
    listenersBound = true;
    // pagehide 시점의 commit 은 응답을 기다릴 수 없지만, Firestore 는 쓰기를 로컬에 적재하고
    // 다음 실행 때 전송한다 — 그래서 자체 재시도 큐가 필요 없다.
    window.addEventListener('pagehide', () => void flushAuditLog());
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') void flushAuditLog();
    });
}

function scheduleFlush(): void {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
        flushTimer = null;
        void flushAuditLog();
    }, FLUSH_DELAY_MS);
}

function enqueue(event: QueuedEvent): void {
    if (!event.resource || !event.screen) return;

    const key = buildDedupeKey(event);
    const now = Date.now();
    const last = lastLoggedAt.get(key);
    if (last !== undefined && now - last < DEDUPE_WINDOW_MS) return;

    if (lastLoggedAt.size >= MAX_DEDUPE_KEYS) lastLoggedAt.clear();
    lastLoggedAt.set(key, now);

    if (queue.length >= MAX_QUEUE) {
        // 가장 오래된 것을 버린다 — 최근 행위를 남기는 쪽이 점검에 유용하다
        queue.shift();
    }
    queue.push(event);

    bindFlushListeners();
    if (queue.length >= FLUSH_SIZE) void flushAuditLog();
    else scheduleFlush();
}

interface Identity {
    uid: string;
    role: string;
    orgId: string | null;
}

/**
 * 행위자 정보는 **토큰 클레임**에서 읽는다 — 규칙이 `request.auth.token` 과 대조하므로
 * 다른 출처(userData 문서)를 쓰면 클레임 갱신 지연 시 쓰기가 조용히 실패한다.
 */
async function resolveIdentity(): Promise<Identity | null> {
    const user = auth.currentUser;
    if (!user) return null;
    try {
        const token = await user.getIdTokenResult();
        const role = typeof token.claims.role === 'string' ? token.claims.role : '';
        const orgId = typeof token.claims.orgId === 'string' ? token.claims.orgId : null;
        if (!role) return null; // 클레임이 아직 없으면 어차피 규칙을 통과하지 못한다
        return { uid: user.uid, role, orgId };
    } catch {
        return null;
    }
}

/**
 * 로그를 어느 기관 아래에 남길지. superAdmin 이 타 기관 데이터를 열면 **그 기관 아래**에 남긴다 —
 * 기관이 자기 데이터에 누가 접근했는지 점검할 수 있어야 한다.
 *
 * ⚠️ superAdmin 이 **자기도 어느 기관에 속해 있는 경우**(1인 운영 구조에서 흔하다)를 빠뜨리면
 *    안 된다. 열람 대상 기관이 지정되지 않았다고 곧바로 플랫폼 로그로 보내면, 세션 기록은
 *    기관 아래(서버가 `token.orgId` 를 쓴다)에 남는데 열람 기록만 다른 곳으로 가서
 *    **기관 점검 화면에 조회 기록이 아예 안 보인다.** 서버 쪽 배치 규칙과 같은 순서로 맞춘다.
 */
function resolveOrgId(identity: Identity, event: QueuedEvent): string | null {
    if (identity.role !== 'superAdmin') return identity.orgId;
    return event.orgId || identity.orgId || PLATFORM_LOG_ORG;
}

/**
 * 큐를 비우고 한 번의 배치로 기록한다. 실패해도 재시도하지 않는다(R9).
 * 화면 전환·탭 숨김·10초 경과·20건 누적 중 먼저 오는 것에 반응한다.
 */
export async function flushAuditLog(): Promise<void> {
    if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
    }
    if (queue.length === 0) return;

    const events = queue.splice(0, queue.length);
    try {
        const identity = await resolveIdentity();
        if (!identity) return; // 비로그인·클레임 없음 — 남길 수 없다

        const sessionId = currentAuditSessionId();
        const now = new Date();
        const yearMonth = toYearMonthKst(now);
        const expireAt = Timestamp.fromMillis(now.getTime() + AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000);

        const batch = writeBatch(db);
        let written = 0;

        for (const event of events) {
            const orgId = resolveOrgId(identity, event);
            if (!orgId) continue;
            const { subjectIds, subjectCount } = capSubjects(event.subjectIds, event.subjectCount);
            batch.set(doc(collection(db, 'organizations', orgId, 'accessLogs')), {
                actorUid: identity.uid,
                actorRole: identity.role,
                sessionId,
                at: serverTimestamp(),
                yearMonth,
                action: event.action,
                resource: event.resource,
                screen: event.screen,
                subjectIds,
                subjectCount,
                queryCond: event.queryCond ?? '',
                source: 'client',
                expireAt,
            });
            written += 1;
        }

        if (written > 0) await batch.commit();
    } catch (err) {
        // **error 가 아니라 warning 이다.** 이 경로는 fire-and-forget 이고, 오프라인이면
        // Firestore 가 알아서 다음 실행 때 전송한다 — 일시적 실패에 error 알람을 울리면
        // 정작 "규칙 불일치로 전부 거부되고 있다" 같은 진짜 신호가 노이즈에 묻힌다.
        // 그렇다고 삼키지는 않는다: 지속적 실패는 법정 기록의 공백을 뜻한다.
        const code = (err as { code?: string })?.code ?? 'unknown';
        logger.warn(`[auditLog] 접속기록 기록 실패 (code=${code})`);
    }
}

/** 민감 화면 **열람**. 화면 진입 시 1회 — onSnapshot 콜백마다 부르지 않는다. */
export function logAuditView(input: AuditEventInput): void {
    enqueue({ ...input, action: 'read' });
}

/** Firestore 문서 ID 로 쓸 수 있는 기관 ID 인가 — 경로 구분자·예약 이름을 거른다 */
const SAFE_ORG_ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * 로그를 남길 기관 ID 로 정규화한다. 출처가 사용자 입력일 수 있는 값(예: `feedbacks.organizationId`
 * — 규칙이 검증하지 않는다)을 그대로 경로에 넣으면, `/` 가 섞인 값 하나가 `collection()` 을 throw 시켜
 * **같은 배치의 다른 기관 기록까지** 통째로 잃는다. 비었거나 문서 ID 로 못 쓰는 값은 플랫폼 로그로 보낸다.
 */
export function toAuditOrgId(raw: unknown): string {
    return typeof raw === 'string' && SAFE_ORG_ID.test(raw) && raw !== '.' && raw !== '..' && !raw.startsWith('__')
        ? raw
        : PLATFORM_LOG_ORG;
}

/**
 * 여러 기관의 데이터를 한 화면에서 여는 **superAdmin 열람**을 기관별로 나눠 남긴다 (ADR-0006 T2).
 *
 * 한 건으로 뭉쳐 플랫폼 로그에만 남기면 각 기관은 자기 데이터가 열렸다는 것을 점검 화면에서 볼 수
 * 없다 — 기관이 점검 주체라는 설계(ADR-0006 미결정 1)와 어긋난다. 그래서 대상 기관마다 1건씩,
 * 그 기관의 정보주체만 담아 남긴다. 기관을 알 수 없는 항목은 플랫폼 로그(`_platform`)로 모은다.
 *
 * 일반 사용자 세션에서 불려도 해가 없다 — `resolveOrgId` 가 토큰 기관으로 고정한다.
 */
export function logAuditViewByOrg<T>(
    items: readonly T[],
    pick: (item: T) => { orgId: unknown; subjectId?: string | null },
    base: Omit<AuditEventInput, 'orgId' | 'subjectIds' | 'subjectCount'>,
): void {
    const byOrg = new Map<string, Set<string>>();
    for (const item of items) {
        const { orgId, subjectId } = pick(item);
        const key = toAuditOrgId(orgId);
        const subjects = byOrg.get(key) ?? new Set<string>();
        if (subjectId) subjects.add(subjectId);
        byOrg.set(key, subjects);
    }
    for (const [orgId, subjects] of byOrg) {
        logAuditView({ ...base, orgId, subjectIds: [...subjects] });
    }
}

/** 엑셀 등 **다운로드**. 파일이 실제로 만들어진 뒤에 부른다. */
export function logAuditExport(input: AuditEventInput): void {
    enqueue({ ...input, action: 'export' });
}

/** **인쇄/PDF 저장**. 브라우저 인쇄 대화상자를 여는 시점에 부른다. */
export function logAuditPrint(input: AuditEventInput): void {
    enqueue({ ...input, action: 'print' });
}

/** 테스트 전용 — 모듈 전역 상태(큐·중복 억제 창)를 초기화한다. */
export function __resetAuditLogForTests(): void {
    queue.length = 0;
    lastLoggedAt.clear();
    if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
    }
}
