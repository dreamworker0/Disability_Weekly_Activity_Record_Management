/**
 * auditBulk — 대량 쓰기 감사 요약용 "배치 마커" (ADR-0006, 평가 #7).
 *
 * 대량 생성(엑셀 업로드·반 일괄 적용·결석 일괄 등록)은 문서 단위 감사 트리거
 * (functions/src/triggers/auditDataWrite.ts)를 생성 문서 수만큼 깨워 accessLogs 를 폭증시킨다.
 * 한 달치 업로드 한 번이 수천 개의 로그 문서를 만들면 ① 비용 ② "누가·언제·어떤 대상 집합을
 * 처리했나"라는 원칙(고시 제8조) 위반 ③ 점검 화면 마비로 이어진다.
 *
 * 그래서 대량 생성되는 각 문서에 **배치 마커**(같은 작업의 모든 문서가 공유하는 id + 총 생성수)를
 * 심는다. 트리거는 이 마커를 보면 문서마다 로그를 남기는 대신, 결정적 문서 하나에
 * create-first-wins 로 수렴시켜 **배치당 1건**으로 요약한다.
 *
 * ⚠️ 필드명·형태는 functions/src/utils/auditLog.ts 의 AUDIT_BULK_FIELD 와 반드시 일치해야 한다
 *    (두 트리는 서로 import 할 수 없어 상수를 양쪽에 둔다).
 * ⚠️ 이 방식은 '생성'만 요약한다. 삭제는 문서 단위 트리거가 그대로 남긴다(삭제 이벤트에는
 *    배치 신호를 실을 수 없다는 Firestore 제약 때문 — 최초 업로드는 삭제가 0건이라 완전 해결된다).
 */

/** 대량 생성 문서에 심는 마커 필드명 */
export const AUDIT_BULK_FIELD = '_auditBulk';

export interface AuditBulkMarker {
  /** 같은 대량 작업의 모든 문서가 공유하는 식별자 */
  id: string;
  /** 이 작업이 생성하는 총 문서 수 (요약 로그의 subjectCount 로 쓰인다) */
  n: number;
}

/** 대량 작업 하나에 부여할 새 배치 id */
export function newAuditBulkId(): string {
  return crypto.randomUUID();
}

/**
 * set(생성)할 문서 데이터 목록에 배치 마커를 심는다(제자리 변형).
 * n(총 생성 수)은 목록 길이로 자동 계산한다. 같은 마커 객체를 공유해도 무방하다.
 */
export function stampAuditBulk(setDatas: Record<string, unknown>[], id: string): void {
  const marker: AuditBulkMarker = { id, n: setDatas.length };
  for (const data of setDatas) {
    data[AUDIT_BULK_FIELD] = marker;
  }
}
