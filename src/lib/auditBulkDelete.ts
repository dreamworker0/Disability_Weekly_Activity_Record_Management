/**
 * auditBulkDelete — 일괄 **삭제** 감사 요약용 "요약 신청" (auditBulk 의 삭제판).
 *
 * 생성은 문서에 배치 마커를 심어 트리거가 1건으로 접는다(auditBulk.ts). 삭제는 이벤트에
 * 표시를 실을 수 없어 문서마다 로그가 남았다 — 2026-09 한 기관에서 활동계획 일괄 삭제만
 * 17,158건의 접속기록이 쌓여 점검 화면을 무겁게 했다.
 *
 * 그래서 삭제와 **같은 배치**에 `organizations/{orgId}/auditBulkDeletes/{id}` 문서를 함께 쓴다:
 * "이 문서들(docIds)을 내가(actorUid) 한 작업(bulkId)으로 지운다". 배치가 원자적이라 삭제가
 * 반영됐다면 신청도 반드시 있다. 감사 트리거(functions/src/triggers/auditDataWrite.ts)는
 * 삭제 이벤트마다 이 신청을 찾아 **신청자 == 실제 삭제자(서버가 아는 authId)** 일 때만
 * 작업당 1건으로 요약한다. 신청이 없거나 어긋나면 지금처럼 문서별로 남는다 — 누락이 아니라 원상태.
 *
 * ⚠️ 컬렉션명·필드는 functions/src/utils/auditLog.ts 의 AUDIT_BULK_DELETES_SUB 와 반드시 일치.
 */
import { collection, doc, serverTimestamp, Timestamp, type DocumentReference, type WriteBatch } from 'firebase/firestore';
import { db } from './firebase';

export const AUDIT_BULK_DELETES_SUB = 'auditBulkDeletes';

/** 신청 문서 보관 기간 — 요약 로그(접속기록 2년)의 근거이므로 같이 간다 */
const RETENTION_DAYS = 730;

/** 신청 하나에 담을 수 있는 최대 문서 수 (규칙과 같은 값) */
export const MAX_INTENT_DOC_IDS = 500;

/**
 * 삭제 배치에 요약 신청을 함께 담는다. 지울 문서가 2건 미만이면 아무것도 하지 않는다
 * (1건은 요약할 이유가 없다). actorUid 가 비면 건너뛴다 — 트리거가 문서별로 남긴다.
 * actorUid 는 반드시 **지금 로그인한 본인**이어야 한다(규칙이 토큰과 대조한다).
 *
 * @param totalDeletes 이 작업 전체(여러 배치에 걸칠 수 있다)의 삭제 수. 요약 로그의 건수가 된다.
 */
export function addBulkDeleteIntent(
  batch: WriteBatch,
  orgId: string,
  bulkId: string,
  actorUid: string | null | undefined,
  resource: string,
  deletes: DocumentReference[],
  totalDeletes: number = deletes.length,
): void {
  const uid = actorUid;
  if (!uid || deletes.length < 2 || deletes.length > MAX_INTENT_DOC_IDS) return;
  batch.set(doc(collection(db, 'organizations', orgId, AUDIT_BULK_DELETES_SUB)), {
    bulkId,
    actorUid: uid,
    resource,
    docIds: deletes.map(r => r.id),
    n: totalDeletes,
    createdAt: serverTimestamp(),
    expireAt: Timestamp.fromDate(new Date(Date.now() + RETENTION_DAYS * 24 * 60 * 60 * 1000)),
  });
}
