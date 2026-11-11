/**
 * auditDataWrite — 개인정보 쓰기(생성·수정·삭제) 감사 로그 트리거.
 *
 * ADR-0006 의 Phase 1 중 '쓰기' 절반. **행위자를 서버가 직접 안다** —
 * `onDocumentWrittenWithAuthContext` 가 이벤트에 `authId`(쓰기를 수행한 계정 UID)를 실어 주므로
 * 클라이언트가 위조하거나 누락시킬 수 없다. 클라이언트 계측 코드는 0줄이다.
 *
 * ⚠️ 로그 본문에 개인정보 값을 넣지 않는다 — `changedFields`(필드명)까지만.
 * ⚠️ accessLogs 자체는 감사 대상이 아니므로 트리거가 자기 자신을 다시 부르는 루프는 없다.
 */
import { onDocumentWrittenWithAuthContext } from "firebase-functions/v2/firestore";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import {
    AUDIT_BULK_DELETES_SUB,
    AUDIT_RETENTION_DAYS,
    PLATFORM_LOG_ORG,
    pickBulkDeleteIntent,
    type BulkDeleteIntent,
    diffChangedFields,
    expireAtFrom,
    isMeaningfulChange,
    isSameBulkOperation,
    isPermissionChange,
    readBulkMarker,
    resolveLogOrgId,
    resolveSubjectIds,
    resolveWriteAction,
    retentionDaysFor,
    toYearMonthKst,
    type AuditBulkMarker,
    type AuditLogEntry,
} from "../utils/auditLog";
import { ORG_PURGE_STARTED_FIELD } from "../utils/orgDataPurge";

/**
 * 감사 대상 — 개인정보(민감정보 포함)를 담는 컬렉션.
 *
 * ADR-0006 T1 은 "모든 쓰기" 다. 2026-09 점검에서 아래 넷이 빠져 있는 것을 확인해 채웠다:
 *  - `beneficiaryMonthlyActivities` — 특이사항(`note`)·축소사유(`reducedHoursReason`)가 있다
 *  - `voucherPayments`              — 이용자 성명·결제 이력(엑셀 원본)
 *  - `hourHistories`                — 이용자별 급여량 변경 이력(서브컬렉션)
 *  - `classMatchings`               — 이용자↔담당인력 배정
 */
export const AUDITED_COLLECTIONS = [
    "beneficiaries",
    "activityRecords",
    "activityPlans",
    "users",
    "beneficiaryMonthlyActivities",
    "voucherPayments",
    "classMatchings",
    // 서브컬렉션 `beneficiaries/{beneficiaryId}/hourHistories/{docId}`.
    // 정보주체는 문서 id 가 아니라 **부모 이용자**라, 트리거가 params 로 넘겨 준다.
    "hourHistories",
    // 기관 문서 자체는 개인정보가 아니지만 **직원 메뉴 권한 위임**이 여기 있어
    // 접근권한 변경(고시 제5조, 3년 보관) 대상이다. 권한 필드가 바뀔 때만 기록한다.
    "organizations",
] as const;

type AuditedCollection = typeof AUDITED_COLLECTIONS[number];

/**
 * 기관 문서는 설정·계획틀 등 무관한 필드가 수시로 바뀐다.
 * 전부 남기면 로그가 운영 소음으로 뒤덮여 점검이 불가능해지므로 권한 변경만 남긴다.
 */
const PERMISSION_ONLY_COLLECTIONS = new Set<AuditedCollection>(["organizations"]);

interface WrittenEvent {
    data?: {
        before?: { exists: boolean; data(): Record<string, unknown> | undefined };
        after?: { exists: boolean; data(): Record<string, unknown> | undefined };
    };
    params: Record<string, string>;
    authId?: string;
    authType?: string;
}

/**
 * 트리거 본체 (테스트에서 직접 부를 수 있도록 분리).
 * 로그 기록 실패가 원래 쓰기를 되돌리지는 않는다 — 예외를 삼키고 에러 로그만 남긴다.
 */
export async function handleAuditWrite(resource: AuditedCollection, event: WrittenEvent): Promise<void> {
    const before = event.data?.before?.exists ? event.data.before.data() : undefined;
    const after = event.data?.after?.exists ? event.data.after.data() : undefined;

    const action = resolveWriteAction(before, after);
    if (!action) return;

    // 기관 영구 파기 — autoPurgeOrgs 가 Admin SDK 로 수천 건을 지우며 요약 1건을 직접 남긴다.
    // 사람(authId)의 삭제와 권한 기록(users·organizations)은 이 분기를 타지 않는다.
    if (action === "delete" && !event.authId && resource !== "users" && resource !== "organizations") {
        if (await isOrgBeingPurged(resolveLogOrgId(before, undefined))) return;
    }

    // 대량 생성 요약 — 배치 마커가 있는 create 는 문서마다 로그를 남기지 않고 배치당 1건으로 접는다.
    // 같은 배치의 N개 create 트리거가 결정적 문서 하나에 create-first-wins 로 수렴하므로 정확히 1건만 남는다.
    // (삭제는 이벤트에 배치 신호를 실을 수 없어 문서 단위로 남는다 — 최초 업로드는 삭제가 0건이라 완전 요약된다.)
    // 권한 기록(users·organizations)은 3년 트랙이라 생성도 접지 않고 건별로 남긴다(삭제와 같은 기준).
    if (action === "create" && !PERMISSION_ONLY_COLLECTIONS.has(resource) && resource !== "users") {
        const bulk = readBulkMarker(after);
        // 요약하지 못하면(재사용된 id 등) 아래 건별 로그로 내려간다 — 기록이 사라지면 안 된다.
        if (bulk && await writeBulkCreateSummary(resource, before, after, event, bulk)) return;
    }

    // 일괄 삭제 요약 — 삭제와 같은 배치로 남긴 신청(auditBulkDeletes)이 있고 신청자가 실제 삭제자면
    // 작업당 1건으로 접는다. 권한 기록(users·organizations)은 3년 트랙이라 접지 않고 건별로 남긴다.
    if (action === "delete" && event.authId && !PERMISSION_ONLY_COLLECTIONS.has(resource) && resource !== "users") {
        const intent = await findBulkDeleteIntent(resource, before, event);
        if (intent && await writeBulkDeleteSummary(resource, before, event, intent)) return;
    }

    const changedFields = diffChangedFields(before, after);
    if (action === "update" && !isMeaningfulChange(changedFields)) return;

    const permissionChange = isPermissionChange(changedFields, resource);
    if (PERMISSION_ONLY_COLLECTIONS.has(resource) && !permissionChange) return;

    const docId = event.params.docId ?? Object.values(event.params)[0] ?? "";
    const now = new Date();

    const entry: AuditLogEntry = {
        // 서비스 계정·Admin SDK 쓰기(백업 스크립트, 다른 트리거)는 authId 가 없다.
        actorUid: event.authId ?? `system:${event.authType ?? "unknown"}`,
        actorRole: event.authId ? "unknown" : "system",
        sessionId: null,
        at: Timestamp.fromDate(now),
        yearMonth: toYearMonthKst(now),
        action,
        resource,
        subjectIds: subjectIdsFor(resource, docId, before, after, event.params),
        changedFields,
        source: "trigger",
        // 접근권한 변경은 3년 트랙(고시 제5조) — 접속기록 2년보다 길다.
        expireAt: expireAtFrom(now, retentionDaysFor(changedFields, resource)),
        ...(permissionChange ? { isPermissionChange: true } : {}),
    };

    // 기관 문서는 자기 자신이 기관이다 — 격리 필드(orgId)를 갖고 있지 않다.
    const orgId = resource === "organizations" ? docId : resolveLogOrgId(before, after);
    try {
        await getFirestore().collection(`organizations/${orgId}/accessLogs`).add(entry);
    } catch (err) {
        // 감사 로그 실패가 업무 기능을 막지 않게 한다. 대신 반드시 눈에 띄게 남긴다.
        console.error(`[auditDataWrite] 로그 기록 실패 (${resource}/${docId}):`, err);
    }
}

/**
 * 정보주체 식별자.
 *
 * 서브컬렉션 `hourHistories` 는 문서 id 가 적용 연월(`2026-04`)이고 정보주체는 **부모 이용자**라,
 * 트리거 경로의 `{beneficiaryId}` 를 쓴다. 나머지는 공용 규칙(`resolveSubjectIds`)이 처리한다.
 */
function subjectIdsFor(
    resource: AuditedCollection,
    docId: string,
    before: Record<string, unknown> | undefined,
    after: Record<string, unknown> | undefined,
    params: Record<string, string>,
): string[] {
    if (resource === "hourHistories") {
        const parent = params.beneficiaryId;
        return typeof parent === "string" && parent ? [parent] : [];
    }
    return resolveSubjectIds(resource, docId, before, after);
}

/** 파기가 확인된 기관 — 한번 시작된 파기는 되돌아가지 않으므로 인스턴스 수명 동안 캐시한다 */
const purgingOrgs = new Set<string>();

/**
 * 이 기관이 영구 파기 중(또는 이미 파기됨)인가. 기관 문서에 파기 시작 표시가 있거나 문서가 없으면 참.
 * 조회가 실패하면 거짓 — 확신이 없으면 건별 로그를 남기는 쪽으로 기운다(기록 누락보다 중복이 낫다).
 */
async function isOrgBeingPurged(orgId: string): Promise<boolean> {
    if (orgId === PLATFORM_LOG_ORG) return false;
    if (purgingOrgs.has(orgId)) return true;
    try {
        const snap = await getFirestore().doc(`organizations/${orgId}`).get();
        const purging = !snap.exists || snap.get(ORG_PURGE_STARTED_FIELD) != null;
        if (purging) purgingOrgs.add(orgId);
        return purging;
    } catch (err) {
        console.error(`[auditDataWrite] 기관 파기 여부 조회 실패 (${orgId}) — 건별 기록:`, err);
        return false;
    }
}

/**
 * 대량 생성을 배치당 1건으로 요약해 남긴다.
 *
 * 같은 배치의 모든 create 트리거가 결정적 문서(`accessLogs/bulk_<batchId>`)를 노리고,
 * `create()`(문서가 이미 있으면 실패)로 **첫 트리거만 성공**한다. 나머지는 ALREADY_EXISTS 로
 * 조용히 no-op 된다 — 카운터 증분 방식과 달리 한 문서에 몰리는 경합이 없다.
 *
 * 행위자(actorUid)·시각은 서버가 authId·서버시간으로 남기므로 위조 불가다. 다만 총건수(n)는
 * 클라이언트가 마커에 심어 보낸 값이라, 개수 정밀도만 클라이언트 신뢰에 기댄다(읽기 감사의
 * subjectCount 와 같은 수준). 개별 subjectIds 는 나열하지 않는다(대량이라 무의미·비대).
 *
 * @returns 요약으로 처리했으면 true. false 면 호출자가 건별 로그를 남긴다.
 */
async function writeBulkCreateSummary(
    resource: AuditedCollection,
    before: Record<string, unknown> | undefined,
    after: Record<string, unknown> | undefined,
    event: WrittenEvent,
    bulk: AuditBulkMarker,
): Promise<boolean> {
    const docId = event.params.docId ?? Object.values(event.params)[0] ?? "";
    const orgId = resource === "organizations" ? docId : resolveLogOrgId(before, after);
    const now = new Date();

    const entry: AuditLogEntry = {
        actorUid: event.authId ?? `system:${event.authType ?? "unknown"}`,
        actorRole: event.authId ? "unknown" : "system",
        sessionId: null,
        at: Timestamp.fromDate(now),
        yearMonth: toYearMonthKst(now),
        action: "create",
        resource,
        subjectIds: [],
        subjectCount: bulk.n,
        queryCond: `대량 생성 ${bulk.n}건`,
        changedFields: [],
        source: "trigger",
        isBulk: true,
        expireAt: expireAtFrom(now, AUDIT_RETENTION_DAYS),
    };

    return createSummaryOnce(`organizations/${orgId}/accessLogs/bulk_${bulk.id}`, entry, `대량 생성 요약 (${resource})`);
}

/** 같은 작업으로 확인된 요약 문서 — 대량 작업의 나머지 트리거가 매번 다시 읽지 않게 한다 */
const confirmedSummaries = new Set<string>();

/**
 * 요약 문서를 create-first-wins 로 남긴다. 배치의 첫 트리거만 create 에 성공하고, 나머지는
 * ALREADY_EXISTS(code 6)를 받는다. 그때 기존 요약이 **같은 행위자·같은 시간대**의 것이면 같은
 * 작업으로 보고 넘어가고, 아니면(남의·예전 배치 id 를 재사용) false — 호출자가 건별로 남긴다.
 * 그 밖의 실패도 false 다. 예전에는 둘 다 조용히 삼켜 그 작업의 기록이 통째로 사라졌다.
 */
async function createSummaryOnce(path: string, entry: AuditLogEntry, label: string): Promise<boolean> {
    const cacheKey = `${path}|${entry.actorUid}`;
    if (confirmedSummaries.has(cacheKey)) return true;
    try {
        const ref = getFirestore().doc(path);
        try {
            await ref.create(entry);
            confirmedSummaries.add(cacheKey);
            return true;
        } catch (err) {
            if ((err as { code?: number }).code !== 6) throw err;
            const existing = (await ref.get()).data();
            if (isSameBulkOperation(existing, entry.actorUid, entry.at.toMillis())) {
                confirmedSummaries.add(cacheKey);
                return true;
            }
            console.warn(`[auditDataWrite] ${label}: 기존 요약(${path})과 행위자·시각이 달라 재사용된 배치 id 로 본다 — 건별 기록`);
            return false;
        }
    } catch (err) {
        console.error(`[auditDataWrite] ${label} 실패 (${path}) — 건별 기록:`, err);
        return false;
    }
}

/**
 * 이 삭제에 해당하는 일괄 삭제 요약 신청을 찾는다. 조회가 실패하면 null — 문서별 로그로 남긴다
 * (요약 실패가 기록 누락이 되면 안 된다).
 */
async function findBulkDeleteIntent(
    resource: AuditedCollection,
    before: Record<string, unknown> | undefined,
    event: WrittenEvent,
): Promise<BulkDeleteIntent | null> {
    const docId = event.params.docId ?? "";
    const orgId = resolveLogOrgId(before, undefined);
    if (!docId || !event.authId || orgId === PLATFORM_LOG_ORG) return null;
    try {
        const snap = await getFirestore()
            .collection(`organizations/${orgId}/${AUDIT_BULK_DELETES_SUB}`)
            .where("docIds", "array-contains", docId)
            .limit(10)
            .get();
        return pickBulkDeleteIntent(snap.docs.map(d => d.data()), event.authId, resource);
    } catch (err) {
        console.error(`[auditDataWrite] 일괄 삭제 신청 조회 실패 (${resource}/${docId}) — 건별 기록:`, err);
        return null;
    }
}

/**
 * 일괄 삭제를 작업당 1건으로 요약한다. 대량 생성 요약과 같은 create-first-wins 방식이다
 * (`accessLogs/bulkdel_<bulkId>` — 같은 작업의 나머지 트리거는 ALREADY_EXISTS 로 no-op).
 * 행위자·시각은 서버가 남기므로 위조 불가이고, 건수(n)만 클라이언트 신청 값을 따른다.
 *
 * @returns 요약으로 처리했으면 true. false 면 호출자가 건별 로그를 남긴다.
 */
async function writeBulkDeleteSummary(
    resource: AuditedCollection,
    before: Record<string, unknown> | undefined,
    event: WrittenEvent,
    intent: BulkDeleteIntent,
): Promise<boolean> {
    const orgId = resolveLogOrgId(before, undefined);
    const now = new Date();
    const entry: AuditLogEntry = {
        actorUid: event.authId as string,
        actorRole: "unknown",
        sessionId: null,
        at: Timestamp.fromDate(now),
        yearMonth: toYearMonthKst(now),
        action: "delete",
        resource,
        subjectIds: [],
        subjectCount: intent.n,
        queryCond: `일괄 삭제 ${intent.n}건`,
        changedFields: [],
        source: "trigger",
        isBulk: true,
        expireAt: expireAtFrom(now, AUDIT_RETENTION_DAYS),
    };
    return createSummaryOnce(`organizations/${orgId}/accessLogs/bulkdel_${intent.bulkId}`, entry, `일괄 삭제 요약 (${resource})`);
}

/**
 * 트리거 문서 경로. 서브컬렉션은 부모 와일드카드가 필요하므로 컬렉션명 = 경로가 아니다.
 * `{docId}` 이름은 handleAuditWrite 가 `event.params.docId` 로 읽는 것과 맞춰 둔다.
 */
const TRIGGER_DOCUMENT: Record<AuditedCollection, string> = {
    beneficiaries: "beneficiaries/{docId}",
    activityRecords: "activityRecords/{docId}",
    activityPlans: "activityPlans/{docId}",
    users: "users/{docId}",
    beneficiaryMonthlyActivities: "beneficiaryMonthlyActivities/{docId}",
    voucherPayments: "voucherPayments/{docId}",
    classMatchings: "classMatchings/{docId}",
    hourHistories: "beneficiaries/{beneficiaryId}/hourHistories/{docId}",
    organizations: "organizations/{docId}",
};

function createTrigger(resource: AuditedCollection) {
    return onDocumentWrittenWithAuthContext(
        { document: TRIGGER_DOCUMENT[resource], region: "asia-northeast3" },
        async (event) => {
            await handleAuditWrite(resource, event as unknown as WrittenEvent);
        },
    );
}

export const auditBeneficiaryWrite = createTrigger("beneficiaries");
export const auditActivityRecordWrite = createTrigger("activityRecords");
export const auditActivityPlanWrite = createTrigger("activityPlans");
export const auditUserWrite = createTrigger("users");
export const auditBeneficiaryMonthlyActivityWrite = createTrigger("beneficiaryMonthlyActivities");
export const auditVoucherPaymentWrite = createTrigger("voucherPayments");
export const auditClassMatchingWrite = createTrigger("classMatchings");
export const auditHourHistoryWrite = createTrigger("hourHistories");
export const auditOrgPermissionWrite = createTrigger("organizations");
