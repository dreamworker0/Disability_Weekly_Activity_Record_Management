import {
  collection, doc, getDoc, addDoc, updateDoc, deleteDoc,
  serverTimestamp, writeBatch, runTransaction,
} from 'firebase/firestore';
import { db } from '../firebase';
import type { ActivityRecordFormData } from '../../types/activityRecord';
import { ActivityRecordFormDataSchema } from '../../types/activityRecord';
import { localCache } from '../localCache';
import { replaceByKeyPairsBatch, type ReplaceByKeyPairsResult } from './batchReplace';
import { newAuditBulkId } from '../auditBulk';
import { removeIdEverywhere, dropMonths } from '../monthCache';
import { COL } from './activityRecordsShared';
import { assertNotTerminated } from './terminationGuard';
import { ExpectedUserError } from '../expectedUserError';
import { assertRequiredFields } from './assertWritable';

export async function addActivityRecord(
  orgId: string, uid: string, data: ActivityRecordFormData
): Promise<string> {
  // 스키마 .catch() 폴백이 잘못된 값을 빈 문자열로 바꿔 통과시키므로, parse 직후에
  // 식별 필드를 다시 확인한다 (사유: ./assertWritable.ts)
  const parsedData = assertRequiredFields('활동기록', ActivityRecordFormDataSchema.parse(data), ['beneficiaryId', 'date']);
  await assertNotTerminated(orgId, [{ beneficiaryId: parsedData.beneficiaryId, date: parsedData.date }]);
  const ref = await addDoc(collection(db, COL), {
    ...parsedData,
    orgId,
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  localCache.invalidatePrefix('activityRecords_');
  return ref.id;
}

/**
 * 동시 편집 충돌. 다른 사용자가 먼저 수정해 서버 updatedAt 이 기대값과 달라졌을 때 던진다.
 * 호출 측은 이를 잡아 사용자에게 알리고 최신본으로 갱신해야 한다(무음 덮어쓰기 금지).
 *
 * {@link ExpectedUserError} 를 상속한다 — 두 사람이 같은 기록을 동시에 고쳤다는 정상적인
 * 결과이지 앱 버그가 아니므로 Sentry 에 error 로 올리지 않는다.
 */
export class ActivityRecordConflictError extends ExpectedUserError {
  constructor(public readonly serverUpdatedAt: string) {
    super('ActivityRecordConflictError', 'ACTIVITY_RECORD_CONFLICT');
  }
}

/** Firestore Timestamp / 문자열 / Date 를 ISO 문자열로 정규화(읽기 스키마와 동일 규칙). */
function toIsoOrEmpty(v: unknown): string {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if (typeof (v as { toDate?: unknown }).toDate === 'function') return (v as { toDate(): Date }).toDate().toISOString();
  if (v instanceof Date) return v.toISOString();
  return '';
}

/**
 * 수정 **결과**의 (이용자, 날짜)가 종결일자를 지났으면 막는다.
 *
 * `updateActivityRecord` 는 시그니처에 orgId 가 없고 부분 데이터만 받으므로, 기존 문서를 한 번
 * 읽어 빠진 값을 채운 뒤 판정한다. 날짜나 이용자를 **바꾸는** 수정도 걸러야 하므로 판정 대상은
 * 수정 전이 아니라 수정 후 상태다.
 *
 * 기존 문서를 못 읽으면(오프라인 캐시 미스 등) 검사를 건너뛴다 — 가드 전반의 fail-open 원칙.
 */
async function assertRecordEditable(id: string, patch: Partial<ActivityRecordFormData>): Promise<void> {
  let prev: Record<string, unknown> | undefined;
  try {
    const snap = await getDoc(doc(db, COL, id));
    if (!snap.exists()) return;
    prev = snap.data();
  } catch {
    return; // 근거를 못 읽었으므로 막지 않는다
  }
  await assertNotTerminated(String(prev.orgId ?? ''), [{
    beneficiaryId: patch.beneficiaryId ?? (prev.beneficiaryId as string | undefined),
    date: patch.date ?? (prev.date as string | undefined),
  }]);
}

/**
 * 활동기록 수정.
 *
 * `expectedUpdatedAt` 를 넘기고 **온라인**이면, 트랜잭션으로 서버 문서를 재읽기해 updatedAt 이
 * 기대값과 같을 때만 수정한다(낙관적 동시성). 다르면 {@link ActivityRecordConflictError} 를 던져
 * 다른 사용자의 변경을 무음으로 덮어쓰지 않는다. 성공 시 새 updatedAt(ISO)을 반환한다
 * (같은 사용자의 연속 편집에서 false-conflict 방지용 토큰 갱신).
 *
 * `expectedUpdatedAt` 가 없거나 **오프라인**이면 기존 동작(단순 updateDoc, 네이티브 큐)으로 폴백한다.
 * 트랜잭션은 오프라인에서 동작하지 않으므로 오프라인 우선 원칙을 유지하기 위함이다.
 */
export async function updateActivityRecord(
  id: string, data: Partial<ActivityRecordFormData>, expectedUpdatedAt?: string
): Promise<string | void> {
  const parsedData = ActivityRecordFormDataSchema.partial().parse(data);
  await assertRecordEditable(id, parsedData);
  const online = typeof navigator === 'undefined' || navigator.onLine;

  if (expectedUpdatedAt === undefined || !online) {
    await updateDoc(doc(db, COL, id), { ...parsedData, updatedAt: serverTimestamp() });
    localCache.invalidatePrefix('activityRecords_');
    return;
  }

  const ref = doc(db, COL, id);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) {
      throw new Error('수정하려는 기록을 찾을 수 없습니다. 새로고침 후 다시 시도해 주세요.');
    }
    const serverUpdatedAt = toIsoOrEmpty(snap.data()?.updatedAt);
    // 서버에 updatedAt 이 있고 기대값과 다르면 충돌 (값이 없는 구버전 문서는 검증 생략)
    if (serverUpdatedAt && serverUpdatedAt !== expectedUpdatedAt) {
      throw new ActivityRecordConflictError(serverUpdatedAt);
    }
    tx.update(ref, { ...parsedData, updatedAt: serverTimestamp() });
  });

  localCache.invalidatePrefix('activityRecords_');
  // 저장 성공 후 갱신된 updatedAt 토큰 반환 (연속 편집 false-conflict 방지)
  const after = await getDoc(ref);
  return toIsoOrEmpty(after.data()?.updatedAt);
}

export async function deleteActivityRecord(id: string): Promise<void> {
  await deleteDoc(doc(db, COL, id));
  // 월 델타 캐시에서도 제거 — 안 하면 다음 syncMonth 의 개수 대조가 어긋나
  // 월 전체 재페치(수천 read)로 회귀한다. localCache 무효화(→하이브리드 리스너의
  // 재동기화 트리거)보다 먼저 수행해야 재동기화가 갱신된 캐시를 읽는다.
  await removeIdEverywhere(COL, id);
  localCache.invalidatePrefix('activityRecords_');
}

/** 관리자가 직원 등록 기록을 확인 완료 처리 (pending_review → completed) */
export async function confirmActivityRecord(id: string): Promise<void> {
  await updateDoc(doc(db, COL, id), {
    status: 'completed',
    updatedAt: serverTimestamp(),
  });
  localCache.invalidatePrefix('activityRecords_');
}

/** 관리자가 직원 등록 기록의 확인을 취소 처리 (completed → pending_review) */
export async function unconfirmActivityRecord(id: string): Promise<void> {
  await updateDoc(doc(db, COL, id), {
    status: 'pending_review',
    updatedAt: serverTimestamp(),
  });
  localCache.invalidatePrefix('activityRecords_');
}

/**
 * 지정한 활동기록 ID 목록의 programCategory를 일괄 변경하는 배치 함수.
 * 변경 대상 기록은 호출 측에서 (반 구성원 + 활동 시간대 겹침)으로 미리 선별한다.
 * 기존 기록만 수정하며, 새로 생성하지 않는다.
 * @param timeOverride 지정 시 활동 시간(startTime/endTime)도 동일 값으로 일괄 변경. 'HH:mm'
 * @returns 업데이트된 기록 수
 */
export async function batchUpdateProgramByRecordIds(
  recordIds: string[],
  newProgram: string,
  timeOverride?: { startTime: string; endTime: string }
): Promise<number> {
  if (!recordIds || recordIds.length === 0) return 0;

  // 450개씩 배치 처리
  const CHUNK_SIZE = 450;
  for (let i = 0; i < recordIds.length; i += CHUNK_SIZE) {
    const chunk = recordIds.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach(id => {
      batch.update(doc(db, COL, id), {
        programCategory: newProgram,
        ...(timeOverride
          ? { startTime: timeOverride.startTime, endTime: timeOverride.endTime }
          : {}),
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  }

  return recordIds.length;
}

/**
 * 과거 실제 활동기록을 엑셀로 일괄 업로드(덮어쓰기)하는 배치 함수.
 *
 * 멱등성: 업로드에 포함된 (날짜 + 이용자) 조합의 **기존 기록을 모두 삭제한 뒤** 새로 삽입한다.
 * 즉 어떤 이용자의 특정 날짜 기록을 다시 올리면 그 날짜의 기존 기록(다른 시간대 포함)은 교체된다.
 * 1~5월 과거 데이터 이관 용도이며, 재업로드 시 중복이 쌓이지 않도록 하기 위함이다.
 *
 * `uploadExcelActivityPlansBatch`(activityPlans.ts)와 동일한 패턴을 따른다.
 *
 * @returns 커밋된 단위·실패한 단위·**실제 삽입 수**. 예전에는 `records.length`(요청 수)를
 *          돌려줘서, 일부만 저장돼도 화면이 "N건 업로드"라고 말했다.
 */
export async function uploadActivityRecordsBatch(
  orgId: string,
  uid: string,
  records: ActivityRecordFormData[]
): Promise<ReplaceByKeyPairsResult> {
  // 한 건이라도 종결일자를 지났으면 배치 전체를 거부한다 — 일부만 반영되면 어디까지 들어갔는지
  // 사용자가 알 수 없고, 엑셀을 고쳐 다시 올리는 편이 언제나 안전하다.
  await assertNotTerminated(orgId, records.map(r => ({ beneficiaryId: r.beneficiaryId, date: r.date })));

  // 오류 문구에 이용자 id 대신 이름을 쓴다 (업로드한 사람이 알아볼 수 있어야 고칠 수 있다).
  const nameById = new Map(records.filter(r => r.beneficiaryId).map(r => [r.beneficiaryId, r.beneficiaryName]));
  const affectedMonths = [...new Set(records.map(r => (r.date || '').slice(0, 7)).filter(m => m.length === 7))];

  try {
    // (날짜 + 이용자) 조합이 같은 기존 기록을 삭제하고 새로 삽입 — 공통 배치 헬퍼로 위임.
    // 한 조합의 삭제·삽입은 같은 커밋에 들어가므로, 실패해도 그 조합은 원래대로 남는다.
    return await replaceByKeyPairsBatch(COL, orgId, records, {
      keyFields: ['date', 'beneficiaryId'],
      auditBulkId: newAuditBulkId(), // 대량 생성·삭제 감사 요약 (작업당 1건)
      actorUid: uid,
      keyOf: r => (r.date && r.beneficiaryId) ? [r.date, r.beneficiaryId] : null,
      describeKey: ([date, benId]) => `${date} ${nameById.get(benId) || benId}`,
      buildDoc: r => {
        const parsedData = assertRequiredFields('활동기록', ActivityRecordFormDataSchema.parse(r), ['beneficiaryId', 'date']);
        return {
          ...parsedData,
          orgId,
          // yearMonth: 'YYYY-MM' 파생 필드. 이 값을 쓰던 목록형 페이지네이션 쿼리
          // (getActivityRecordsPaginated)는 호출부가 없어 2026-09-05 제거했다. 필드는 남긴다 —
          // 이미 저장된 문서에 들어 있고, 월 단위 조회를 다시 만들 때 쓸 수 있다.
          // ⚠️ 다시 쿼리로 쓰려면 firestore.indexes.json 에 복합 색인부터 넣을 것(그때도 없었다).
          yearMonth: parsedData.date ? parsedData.date.substring(0, 7) : '',
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
      },
    });
  } finally {
    // 대량 교체이므로 영향받은 월의 델타 캐시는 통째로 폐기 (다음 진입 시 전체 페치 1회)
    // — uploadExcelActivityPlansBatch(activityPlans.ts)와 동일 패턴
    //
    // ⚠️ **부분 실패·예외에도 반드시 돈다(finally).** 예전에는 성공 경로에만 있어서, 중간에
    // 실패하면 이미 교체된 단위의 옛 문서가 IndexedDB 월 캐시에 남았다. 하이브리드 리스너는
    // 삭제를 즉시 잡지 못하므로(ADR-0005) 그 유령 기록이 최대 5분간 화면에 남는다.
    await dropMonths(COL, orgId, affectedMonths);
    // 메모리 TTL 캐시도 함께 무효화 — 60초 stale 방지 + 하이브리드 리스너의 재동기화 트리거
    // (이 호출이 없으면 교체-삭제된 옛 기록이 주기 재대조까지 화면에 남는다). dropMonths 이후에
    // 호출해야 무효화 구독으로 깨어난 재동기화가 폐기된 캐시를 읽고 전체 페치로 수렴한다.
    localCache.invalidatePrefix('activityRecords_');
  }
}
