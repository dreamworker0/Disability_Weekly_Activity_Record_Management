/**
 * purgeOrganization — 기관 하나를 영구 파기한다. 두 경로가 같은 이 함수를 쓴다:
 *  - `autoPurgeOrgs`        — 삭제·탈퇴 30일 경과 기관 (주간 유지보수, 백업 확인 후)
 *  - `purgeOrganizationNow` — 슈퍼관리자가 "삭제된 기관" 화면에서 누르는 즉시 영구 삭제
 *
 * 예전 수동 경로는 클라이언트가 기관 문서·소속 users 만 지웠다. 기관 문서가 사라지니 자동 파기
 * 대상에서도 빠져 이용자·활동기록 등 업무 데이터와 Storage 증빙서류가 **영영** 남았고,
 * superAdmin 계정까지 지워졌으며(utils/orgMembers.ts 의 예외를 우회) 세션 토큰도 회수되지 않았다.
 *
 * 순서 (앞 단계가 실패하면 기관 문서가 남아 다시 시도할 수 있다 — 모든 단계가 멱등이다.
 * 기관 문서를 먼저 지우면 더는 purge 대상으로 잡히지 않아 나머지가 영영 남는다):
 *  1. Storage `organizations/{orgId}/` 파일 (고유번호증 원본 등)
 *  2. 기관 문서에 파기 시작 표시 — 감사 트리거가 건별 접속기록을 남기지 않게 한다
 *  3. 업무 데이터 (utils/orgDataPurge.ts 의 목록, 법정 보존 대상 제외)
 *  4. 파기 요약 접속기록 1건 (`organizations/{orgId}/accessLogs` — 접속기록은 남긴다)
 *  5. 소속 users 정리 + 기관 문서 삭제 (한 배치), 그 뒤 세션 토큰 회수
 */
import { FieldValue, getFirestore, Timestamp, type DocumentReference } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { revokeManyUserAccess } from "./authRevocation";
import { detachOrgMembers } from "./orgMembers";
import { ORG_PURGE_STARTED_FIELD, purgeOrgData, summarizePurgeCounts } from "./orgDataPurge";
import { AUDIT_RETENTION_DAYS, expireAtFrom, toYearMonthKst, type AuditLogEntry } from "./auditLog";

export interface PurgeActor {
    /** 접속기록에 남길 행위자 — 사람이면 uid, 스케줄러면 `system:autoPurgeOrgs` */
    actorUid: string;
    actorRole: string;
}

export interface PurgeResult {
    /** 파기한 업무 데이터 총 건수 */
    total: number;
    /** 컬렉션별 건수 한 줄 요약 */
    text: string;
    /** 계정을 지우고 세션을 회수한 사용자 수 (superAdmin 제외) */
    revokedUsers: number;
}

export async function purgeOrganization(orgRef: DocumentReference, actor: PurgeActor): Promise<PurgeResult> {
    const db = getFirestore();
    const orgId = orgRef.id;

    // 1. Storage 의 기관 파일. 예전에는 문서만 지워서 승인 후 30일 정리(cleanupCertificateImages) 전에
    // 탈퇴·삭제된 기관의 증빙서류가 영구히 남았다 — 대표자 성명·주소가 담긴 개인정보다.
    await getStorage().bucket().deleteFiles({ prefix: `organizations/${orgId}/` });

    // 2. 파기 시작 표시 — 이후 Admin SDK 삭제는 감사 트리거가 건별로 기록하지 않는다.
    await orgRef.update({ [ORG_PURGE_STARTED_FIELD]: FieldValue.serverTimestamp() });

    // 3. 업무 데이터. 이 단계가 없던 때는 기관 문서만 사라지고 이용자·활동기록이 고아로 남았다.
    const summary = summarizePurgeCounts(await purgeOrgData(db, orgId));

    // 4. 파기 기록 — 접속기록은 법정 보존 대상이라 기관이 사라져도 TTL 까지 남는다.
    await writePurgeAuditLog(orgId, summary, actor);

    // 5. superAdmin 은 지우지·회수하지 않고 소속만 끊는다(utils/orgMembers.ts) —
    // 기관 영구삭제가 플랫폼 운영자 계정까지 지우면 안 된다.
    const usersSnap = await db.collection("users").where("organizationId", "==", orgId).get();
    const batch = db.batch();
    const { revokeUids } = detachOrgMembers(batch, usersSnap.docs);
    batch.delete(orgRef);
    await batch.commit();

    // 영구삭제 확정 후 잔존 세션 토큰까지 폐기 (탈퇴 시 미회수됐을 경우 대비)
    await revokeManyUserAccess(revokeUids);

    return { ...summary, revokedUsers: revokeUids.length };
}

/**
 * 파기 요약 접속기록 1건. 건별 삭제 로그를 남기지 않는 대신(auditDataWrite 참고) 누가 무엇을
 * 몇 건 파기했는지를 남긴다 — 개인정보 값은 없이 컬렉션명·건수만.
 */
async function writePurgeAuditLog(
    orgId: string,
    summary: { total: number; text: string },
    actor: PurgeActor,
): Promise<void> {
    const now = new Date();
    const entry: AuditLogEntry = {
        actorUid: actor.actorUid,
        actorRole: actor.actorRole,
        sessionId: null,
        at: Timestamp.fromDate(now),
        yearMonth: toYearMonthKst(now),
        action: "delete",
        resource: "organizations",
        subjectIds: [],
        subjectCount: summary.total,
        queryCond: `기관 영구 파기 — ${summary.text}`,
        changedFields: [],
        source: "trigger",
        isBulk: true,
        expireAt: expireAtFrom(now, AUDIT_RETENTION_DAYS),
    };
    await getFirestore().collection(`organizations/${orgId}/accessLogs`).add(entry);
}
