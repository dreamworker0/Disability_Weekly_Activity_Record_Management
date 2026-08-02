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
    diffChangedFields,
    expireAtFrom,
    isMeaningfulChange,
    isPermissionChange,
    resolveLogOrgId,
    resolveSubjectIds,
    resolveWriteAction,
    retentionDaysFor,
    toYearMonthKst,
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
