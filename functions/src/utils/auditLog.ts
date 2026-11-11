/**
 * auditLog — 접속기록(accessLogs) 공통 로직.
 *
 * 법정 요건: 「개인정보의 안전성 확보조치 기준」 제8조. 이 서비스는 장애유형(민감정보)을
 * 처리하므로 **2년 이상 보관**이 확정된다. 설계 배경은 docs/decisions/0006-personal-data-audit-logging.md,
 * 운영 기준(점검 주기·담당)은 docs/internal-management-plan.md.
 *
 * ⚠️ **로그 본문에 개인정보 값을 넣지 않는다.** 변경 내역은 `changedFields`(필드명)까지만 남긴다.
 *    값을 복사하면 로그가 또 하나의 민감정보 저장소가 되고 파기 대상이 두 배가 된다.
 */
import { Timestamp } from "firebase-admin/firestore";

/** 접속기록 보관 기간 — 민감정보 처리 시스템이라 2년(고시 제8조 1항) */
export const AUDIT_RETENTION_DAYS = 730;

/**
 * 접근권한 부여·변경·말소 기록의 보관 기간 — **3년**(고시 제5조).
 * 접속기록(2년)과 트랙이 다르다. 같은 컬렉션에 섞여 있으므로 문서마다 expireAt 을 달리 잡는다.
 */
export const PERMISSION_RETENTION_DAYS = 1095;

/**
 * 이 필드가 바뀌면 '접근권한 변경'으로 보고 3년 트랙을 적용한다.
 * - users: role(역할) · status/isActive(계정 상태 = 접근권한 말소·복원)
 * - organizations: employeeMenuPermissions(직원 메뉴별 read/write 위임)
 */
const PERMISSION_FIELDS = new Set([
    "role",
    "status",
    "isActive",
    "employeeMenuPermissions",
]);

/**
 * 권한 필드를 가진 컬렉션. `status` 는 활동계획·활동기록에도 있는 흔한 이름이라,
 * 컬렉션을 가리지 않으면 계획 일괄 삭제 한 번에 수천 건이 '권한 변경'(3년 보관)으로 오분류된다.
 */
const PERMISSION_RESOURCES = new Set(["users", "organizations"]);

/** resource 를 주면 권한 필드를 가진 컬렉션(users·organizations)일 때만 권한 변경으로 본다 */
export function isPermissionChange(changedFields: string[], resource?: string): boolean {
    if (resource !== undefined && !PERMISSION_RESOURCES.has(resource)) return false;
    return changedFields.some(field => PERMISSION_FIELDS.has(field));
}

/** 이 기록을 며칠 보관할지 — 권한 변경이 섞여 있으면 긴 쪽(3년)을 따른다 */
export function retentionDaysFor(changedFields: string[], resource?: string): number {
    return isPermissionChange(changedFields, resource) ? PERMISSION_RETENTION_DAYS : AUDIT_RETENTION_DAYS;
}

/**
 * 기관에 속하지 않는 행위자(superAdmin 등)의 기록을 모으는 가상 기관 ID.
 * 실제 organizations 문서가 없어도 서브컬렉션 경로는 유효하다.
 */
export const PLATFORM_LOG_ORG = "_platform";

export type AuditAction =
    | "login"
    | "logout"
    /** 인증은 됐지만 서비스가 접속을 거부함(미승인·비활성 계정, 삭제된 기관) */
    | "loginDenied"
    | "create"
    | "update"
    | "delete";

export interface AuditLogEntry {
    actorUid: string;
    actorRole: string;
    /** 세션 로그의 문서 ID — 이후 로그가 IP·UA 를 조인하는 키 */
    sessionId: string | null;
    at: Timestamp;
    /** 'YYYY-MM' — 복합색인 회피용 (programChangeLogs 와 같은 패턴) */
    yearMonth: string;
    action: AuditAction;
    /** 'activityRecords' | 'beneficiaries' | 'session' … */
    resource: string;
    /** 처리한 정보주체 식별자 (고시 필수 항목) */
    subjectIds: string[];
    /** 변경된 필드 '이름'만 — 값은 절대 넣지 않는다 */
    changedFields: string[];
    /** 'trigger'(서버 기록·위조 불가) | 'client'(계측) */
    source: "trigger" | "client";
    /** TTL 정책용 파기 예정 시각 */
    expireAt: Timestamp;
    /** 대량 작업 요약에서 처리 건수 (개별 subjectIds 를 나열하지 않는 대신) */
    subjectCount?: number;
    /** 대량 작업의 대상 집합 설명 (예: '대량 생성 120건') */
    queryCond?: string;
    /** 대량 작업 요약 로그 표시 — 점검 화면에서 개별 건과 구분한다 */
    isBulk?: boolean;
    /** 세션 로그에만 채운다 */
    ip?: string;
    userAgent?: string;
    /**
     * 접근권한 부여·변경·말소 기록 표시. 보관 트랙이 3년으로 달라지고,
     * 점검 화면에서 별도로 뽑아 볼 수 있어야 한다(고시 제5조).
     */
    isPermissionChange?: boolean;
    /** 접속 거부 사유 코드 — 'inactive' | 'pending' | 'orgDeleted' | 'noUserDoc' */
    denyReason?: string;
}

/** 'YYYY-MM' (KST 기준 — 점검은 한국 시간 월 단위로 한다) */
export function toYearMonthKst(date: Date): string {
    const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
    return `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * 보관 기간이 지난 시각 (TTL 정책이 이 필드를 보고 자동 파기한다).
 * 기본은 접속기록 2년이고, 접근권한 변경 기록은 3년을 넘겨 받는다.
 */
export function expireAtFrom(date: Date, retentionDays: number = AUDIT_RETENTION_DAYS): Timestamp {
    return Timestamp.fromMillis(date.getTime() + retentionDays * 24 * 60 * 60 * 1000);
}

type DocData = Record<string, unknown> | undefined;

/**
 * 로그를 어느 기관 아래에 남길지 결정한다.
 * 컬렉션마다 조직 격리 필드 이름이 다르다(`orgId` vs `organizationId`) — 둘 다 본다.
 * 삭제된 문서는 after 가 없으므로 before 도 함께 확인한다.
 */
export function resolveLogOrgId(before: DocData, after: DocData): string {
    const pick = (d: DocData): string | undefined => {
        if (!d) return undefined;
        const orgId = d.orgId;
        if (typeof orgId === "string" && orgId) return orgId;
        const organizationId = d.organizationId;
        if (typeof organizationId === "string" && organizationId) return organizationId;
        return undefined;
    };
    return pick(after) ?? pick(before) ?? PLATFORM_LOG_ORG;
}

/** 값 비교 — Timestamp·객체까지 안전하게 비교하기 위해 JSON 직렬화로 갈음한다 */
function isSameValue(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    try {
        return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    } catch {
        // 순환 참조 등 직렬화 불가 → 다르다고 보고 필드명을 남긴다(누락보다 낫다)
        return false;
    }
}

/**
 * 변경된 **필드명만** 뽑는다. 값은 반환하지 않는다.
 * 생성/삭제는 문서 전체가 대상이므로 그 시점의 키 목록을 낸다.
 */
export function diffChangedFields(before: DocData, after: DocData): string[] {
    const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
    const changed: string[] = [];
    for (const key of keys) {
        if (!isSameValue(before?.[key], after?.[key])) changed.push(key);
    }
    return changed.sort();
}

/**
 * 이 변경이 '기록할 가치가 있는가'.
 * updatedAt 같은 메타 필드만 바뀐 재저장은 로그를 부풀리기만 한다.
 */
const META_ONLY_FIELDS = new Set([
    "updatedAt", "syncSource", "lastSyncedAt",
    // 화면 설정·알림 토큰 — 개인정보 처리가 아니다. 테마 동기화 버그 한 번에 계정 하나가
    // 한 달 8만 건의 '직원 계정 변경' 로그를 만들어 점검 화면을 마비시켰다(2026-09).
    "theme", "lastSeenReleaseDate", "fcmToken",
]);

export function isMeaningfulChange(changedFields: string[]): boolean {
    return changedFields.some(field => !META_ONLY_FIELDS.has(field));
}

/** 문서가 가리키는 정보주체 식별자 — 이용자 문서는 자기 ID, 기록/계획은 beneficiaryId */
export function resolveSubjectIds(
    resource: string,
    docId: string,
    before: DocData,
    after: DocData,
): string[] {
    if (resource === "beneficiaries" || resource === "users") return [docId];
    const data = after ?? before;
    const beneficiaryId = data?.beneficiaryId ?? data?.clientId;
    return typeof beneficiaryId === "string" && beneficiaryId ? [beneficiaryId] : [];
}

/** 생성/수정/삭제 판정 */
export function resolveWriteAction(before: DocData, after: DocData): AuditAction | null {
    if (!before && after) return "create";
    if (before && !after) return "delete";
    if (before && after) return "update";
    return null;
}

/**
 * 대량 생성 배치 마커 필드명 — 클라이언트 `src/lib/auditBulk.ts` 의 AUDIT_BULK_FIELD 와 반드시 일치.
 * 대량 생성 시 각 문서에 이 필드가 심겨 오면, 트리거는 문서마다 로그를 남기지 않고 배치당 1건으로 접는다.
 */
export const AUDIT_BULK_FIELD = "_auditBulk";

export interface AuditBulkMarker {
    /** 같은 대량 작업의 모든 문서가 공유하는 식별자 */
    id: string;
    /** 그 작업이 생성한 총 문서 수 */
    n: number;
}

/**
 * 일괄 삭제 요약 신청 서브컬렉션 — 클라이언트 `src/lib/auditBulkDelete.ts` 의 AUDIT_BULK_DELETES_SUB 와 반드시 일치.
 * 삭제 이벤트에는 마커를 실을 수 없어, 클라이언트가 삭제와 같은 배치에
 * `organizations/{orgId}/auditBulkDeletes/{id}` = { bulkId, actorUid, resource, docIds, n } 를 남긴다.
 */
export const AUDIT_BULK_DELETES_SUB = "auditBulkDeletes";

export interface BulkDeleteIntent {
    bulkId: string;
    n: number;
}

/**
 * 배치 id 형식 — 클라이언트는 항상 `crypto.randomUUID()` 로 만든다(src/lib/auditBulk.ts).
 *
 * 예전에는 "비어 있지 않은 문자열"만 봤다. id 는 요약 로그의 **문서 경로**(`accessLogs/bulk_<id>`)에
 * 그대로 들어가므로, `"a/b"` 를 심으면 `doc()` 이 잘못된 경로로 예외를 던져 감사 로그가 0건이
 * 됐다(대량 생성을 기록 없이 하는 우회). 형식이 틀리면 마커가 없는 것으로 보고 건별로 남긴다.
 * firestore.rules 의 auditBulkDeletes 규칙도 같은 정규식을 쓴다.
 */
export const AUDIT_BULK_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export function isValidBulkId(id: unknown): id is string {
    return typeof id === "string" && AUDIT_BULK_ID_PATTERN.test(id);
}

/**
 * 요약 문서가 이미 있을 때(ALREADY_EXISTS) 같은 작업으로 인정하는 시간 폭.
 *
 * create-first-wins 라 같은 배치의 나머지 트리거는 ALREADY_EXISTS 를 받는 게 정상이다. 그런데
 * 예전에는 그것을 **무조건** 정상으로 봤다 — 남이 남긴(또는 내가 예전에 남긴) 요약의 id 를 다시
 * 쓰면, 새 작업은 요약도 건별 로그도 없이 사라졌다. 그래서 기존 요약이 **같은 행위자**가 **이 폭
 * 안에** 남긴 것일 때만 같은 작업으로 본다. 대량 작업의 트리거는 수 분 안에 모두 도착한다.
 */
export const BULK_SUMMARY_REUSE_WINDOW_MS = 30 * 60 * 1000;

/**
 * 이미 있는 요약 문서가 지금 이 이벤트와 같은 작업의 것인가 (순수 함수).
 * 아니면 호출자는 건별 로그로 폴백해야 한다 — 기록 누락보다 중복이 낫다.
 */
export function isSameBulkOperation(
    existing: Record<string, unknown> | undefined,
    actorUid: string,
    nowMs: number,
): boolean {
    if (!existing || existing.actorUid !== actorUid) return false;
    const at = existing.at as { toMillis?: () => number } | undefined;
    const atMs = typeof at?.toMillis === "function" ? at.toMillis() : NaN;
    return Number.isFinite(atMs) && Math.abs(nowMs - atMs) <= BULK_SUMMARY_REUSE_WINDOW_MS;
}

/**
 * 신청 문서들 중 이 삭제에 해당하는 것을 고른다 (순수 함수).
 * **신청자 == 실제 삭제자(authId)** 이고 자료 종류가 같을 때만 인정한다 — 그래야 남의 삭제를
 * 요약으로 숨길 수 없다. 형식이 틀린 신청은 무시한다(→ 문서별 로그로 남는다).
 */
export function pickBulkDeleteIntent(
    candidates: Record<string, unknown>[],
    actorUid: string,
    resource: string,
): BulkDeleteIntent | null {
    for (const c of candidates) {
        if (c.actorUid !== actorUid || c.resource !== resource) continue;
        if (!isValidBulkId(c.bulkId)) continue;
        const n = typeof c.n === "number" && c.n > 0 ? c.n : Array.isArray(c.docIds) ? c.docIds.length : 0;
        return { bulkId: c.bulkId, n };
    }
    return null;
}

/** after-문서에서 배치 마커를 읽고 형태를 검증한다. 없거나 형식이 틀리면 null. */
export function readBulkMarker(after: DocData): AuditBulkMarker | null {
    const raw = after?.[AUDIT_BULK_FIELD];
    if (!raw || typeof raw !== "object") return null;
    const rec = raw as Record<string, unknown>;
    if (!isValidBulkId(rec.id)) return null;
    return { id: rec.id, n: typeof rec.n === "number" && rec.n >= 0 ? rec.n : 0 };
}
