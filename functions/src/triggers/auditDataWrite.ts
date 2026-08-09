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
    AUDIT_RETENTION_DAYS,
    diffChangedFields,
    expireAtFrom,
    isMeaningfulChange,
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

/** 감사 대상 — 개인정보(민감정보 포함)를 담는 컬렉션 */
const AUDITED_COLLECTIONS = [
    "beneficiaries",
    "activityRecords",
    "activityPlans",
    "users",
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

    // 대량 생성 요약 — 배치 마커가 있는 create 는 문서마다 로그를 남기지 않고 배치당 1건으로 접는다.
    // 같은 배치의 N개 create 트리거가 결정적 문서 하나에 create-first-wins 로 수렴하므로 정확히 1건만 남는다.
    // (삭제는 이벤트에 배치 신호를 실을 수 없어 문서 단위로 남는다 — 최초 업로드는 삭제가 0건이라 완전 요약된다.)
    if (action === "create") {
        const bulk = readBulkMarker(after);
        if (bulk) {
            await writeBulkCreateSummary(resource, before, after, event, bulk);
            return;
        }
    }

    const changedFields = diffChangedFields(before, after);
    if (action === "update" && !isMeaningfulChange(changedFields)) return;

    const permissionChange = isPermissionChange(changedFields);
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
        subjectIds: resolveSubjectIds(resource, docId, before, after),
        changedFields,
        source: "trigger",
        // 접근권한 변경은 3년 트랙(고시 제5조) — 접속기록 2년보다 길다.
        expireAt: expireAtFrom(now, retentionDaysFor(changedFields)),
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
 * 대량 생성을 배치당 1건으로 요약해 남긴다.
 *
 * 같은 배치의 모든 create 트리거가 결정적 문서(`accessLogs/bulk_<batchId>`)를 노리고,
 * `create()`(문서가 이미 있으면 실패)로 **첫 트리거만 성공**한다. 나머지는 ALREADY_EXISTS 로
 * 조용히 no-op 된다 — 카운터 증분 방식과 달리 한 문서에 몰리는 경합이 없다.
 *
 * 행위자(actorUid)·시각은 서버가 authId·서버시간으로 남기므로 위조 불가다. 다만 총건수(n)는
 * 클라이언트가 마커에 심어 보낸 값이라, 개수 정밀도만 클라이언트 신뢰에 기댄다(읽기 감사의
 * subjectCount 와 같은 수준). 개별 subjectIds 는 나열하지 않는다(대량이라 무의미·비대).
 */
async function writeBulkCreateSummary(
    resource: AuditedCollection,
    before: Record<string, unknown> | undefined,
    after: Record<string, unknown> | undefined,
    event: WrittenEvent,
    bulk: AuditBulkMarker,
): Promise<void> {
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

    const ref = getFirestore().doc(`organizations/${orgId}/accessLogs/bulk_${bulk.id}`);
    try {
        // create 는 문서가 이미 있으면 실패 → 배치의 첫 트리거만 요약을 남긴다.
        await ref.create(entry);
    } catch (err) {
        // code 6 = ALREADY_EXISTS: 같은 배치의 다른 트리거가 이미 요약을 남김(정상 no-op).
        if ((err as { code?: number }).code !== 6) {
            console.error(`[auditDataWrite] 대량 생성 요약 실패 (${resource} batch ${bulk.id}):`, err);
        }
    }
}

function createTrigger(resource: AuditedCollection) {
    return onDocumentWrittenWithAuthContext(
        { document: `${resource}/{docId}`, region: "asia-northeast3" },
        async (event) => {
            await handleAuditWrite(resource, event as unknown as WrittenEvent);
        },
    );
}

export const auditBeneficiaryWrite = createTrigger("beneficiaries");
export const auditActivityRecordWrite = createTrigger("activityRecords");
export const auditActivityPlanWrite = createTrigger("activityPlans");
export const auditUserWrite = createTrigger("users");
export const auditOrgPermissionWrite = createTrigger("organizations");
