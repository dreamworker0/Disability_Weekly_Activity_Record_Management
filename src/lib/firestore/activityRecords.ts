import {
  collection, doc, getDoc, getDocs, getDocsFromCache, addDoc, updateDoc, deleteDoc,
  query, where, orderBy, serverTimestamp, getCountFromServer, limit, onSnapshot, startAfter, QueryDocumentSnapshot,
  writeBatch, runTransaction, DocumentReference
} from 'firebase/firestore';
import { db } from '../firebase';
import type { ActivityRecord, ActivityRecordFormData } from '../../types/activityRecord';
import { ActivityRecordSchema } from '../../types/activityRecord';
import { createDocParser } from './parseDoc';
import { logger } from '../logger';
import { localCache } from '../localCache';

const COL = 'activityRecords';

// Timestamp→ISO 변환 및 필드별 폴백은 ActivityRecordSchema 가 담당한다.
const fromDoc = createDocParser(ActivityRecordSchema, 'ActivityRecord');

/**
 * 월별 이용자 활동기록 조회 (기관 전체).
 * @param opts.fromCache true 면 서버를 거치지 않고 Firestore 로컬(IndexedDB) 캐시에서만 읽는다.
 *   (대용량 월 데이터의 첫 화면을 빠르게 그리는 용도 — 캐시에 없으면 빈 배열)
 */
export async function getActivityRecordsByMonth(orgId: string, yearMonth: string, opts?: { fromCache?: boolean }): Promise<ActivityRecord[]> {
  if (opts?.fromCache) {
    const startDate = `${yearMonth}-01`;
    const endDate = `${yearMonth}-31`;
    const q = query(
      collection(db, COL),
      where('orgId', '==', orgId),
      where('date', '>=', startDate),
      where('date', '<=', endDate),
      orderBy('date'),
      orderBy('beneficiaryName')
    );
    const snap = await getDocsFromCache(q);
    return snap.docs.map(d => fromDoc(d.id, d.data()));
  }

  const cacheKey = `activityRecords_${orgId}_${yearMonth}`;
  return localCache.getOrFetch(cacheKey, async () => {
    const startDate = `${yearMonth}-01`;
    const endDate = `${yearMonth}-31`;
    const q = query(
      collection(db, COL),
      where('orgId', '==', orgId),
      where('date', '>=', startDate),
      where('date', '<=', endDate),
      orderBy('date'),
      orderBy('beneficiaryName')
    );
    const snap = await getDocs(q);
    return snap.docs.map(d => fromDoc(d.id, d.data()));
  }, 60000);
}

/** 월별 활동기록 실시간 리스너 — 직원 기록이 올라오면 즉시 관리자 화면에 반영 */
export function subscribeActivityRecordsByMonth(
  orgId: string,
  yearMonth: string,
  onUpdate: (records: ActivityRecord[]) => void
): () => void {
  const startDate = `${yearMonth}-01`;
  const endDate = `${yearMonth}-31`;
  const q = query(
    collection(db, COL),
    where('orgId', '==', orgId),
    where('date', '>=', startDate),
    where('date', '<=', endDate),
    orderBy('date'),
    orderBy('beneficiaryName')
  );
  
  const cacheKey = `activityRecords_${orgId}_${yearMonth}`;
  const unsubscribe = onSnapshot(q, snap => {
    const records = snap.docs.map(d => fromDoc(d.id, d.data()));
    localCache.invalidate(cacheKey);
    onUpdate(records);
  }, error => {
    console.error('[ActivityRecords] Snapshot error:', error);
  });
  return unsubscribe;
}

/** 특정 직원의 월별 활동기록 조회 (내 일지) */
export async function getMonthlyMyActivityRecords(orgId: string, uid: string, yearMonth: string): Promise<ActivityRecord[]> {
  const startDate = `${yearMonth}-01`;
  const endDate = `${yearMonth}-31`;
  const q = query(
    collection(db, COL),
    where('orgId', '==', orgId),
    where('createdBy', '==', uid),
    where('date', '>=', startDate),
    where('date', '<=', endDate),
    orderBy('date', 'desc')
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => fromDoc(d.id, d.data()));
}

/** 특정 이용자 활동기록 조회 */
export async function getActivityRecordsByBeneficiary(
  orgId: string, beneficiaryId: string, yearMonth: string
): Promise<ActivityRecord[]> {
  const startDate = `${yearMonth}-01`;
  const endDate = `${yearMonth}-31`;
  const q = query(
    collection(db, COL),
    where('orgId', '==', orgId),
    where('beneficiaryId', '==', beneficiaryId),
    where('date', '>=', startDate),
    where('date', '<=', endDate),
    orderBy('date')
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => fromDoc(d.id, d.data()));
}

import { ActivityRecordFormDataSchema } from '../../types/activityRecord';

export async function addActivityRecord(
  orgId: string, uid: string, data: ActivityRecordFormData
): Promise<string> {
  const parsedData = ActivityRecordFormDataSchema.parse(data);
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
 */
export class ActivityRecordConflictError extends Error {
  constructor(public readonly serverUpdatedAt: string) {
    super('ACTIVITY_RECORD_CONFLICT');
    this.name = 'ActivityRecordConflictError';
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

/** 단건 활동기록 조회 (충돌 발생 시 최신본 재로드 등에 사용) */
export async function getActivityRecordById(orgId: string, id: string): Promise<ActivityRecord | null> {
  const snap = await getDoc(doc(db, COL, id));
  if (!snap.exists()) return null;
  const record = fromDoc(snap.id, snap.data());
  // 방어적 조직 격리: firestore.rules 가 1차로 교차조직 읽기를 차단하지만,
  // 규칙이 변경/회귀하더라도 코드 레벨에서 다른 기관 문서가 새어 나가지 않도록 재확인한다.
  if (record.orgId !== orgId) {
    logger.warn(`[org-isolation] getActivityRecordById: orgId 불일치 (요청=${orgId}, 문서=${record.orgId}, id=${id})`);
    return null;
  }
  return record;
}

export async function deleteActivityRecord(id: string): Promise<void> {
  await deleteDoc(doc(db, COL, id));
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


/** 오늘 등록된 활동기록 건수 조회 (쿼리 최적화) */
export async function getTodayActivityCount(orgId: string): Promise<number> {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const date = String(today.getDate()).padStart(2, '0');
  const todayStr = `${year}-${month}-${date}`;

  const q = query(
    collection(db, COL),
    where('orgId', '==', orgId),
    where('date', '==', todayStr)
  );
  
  const snap = await getCountFromServer(q);
  return snap.data().count;
}

/** 최근 활동기록 조회 (대시보드 위젯용) */
export async function getRecentActivityRecords(orgId: string, limitCount = 5): Promise<ActivityRecord[]> {
  const q = query(
    collection(db, COL),
    where('orgId', '==', orgId),
    orderBy('createdAt', 'desc'),
    limit(limitCount)
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => fromDoc(d.id, d.data()));
}

/**
 * 특정 날짜에 대한 이용자 목록의 활동기록 전체 조회 (반 공유용)
 * Firestore 'in' 쿼리는 최대 10개 제한이므로 청크 분할 처리
 */
export async function getActivityRecordsByBeneficiariesAndDate(
  orgId: string,
  beneficiaryIds: string[],
  dateStr: string
): Promise<ActivityRecord[]> {
  if (beneficiaryIds.length === 0) return [];

  const CHUNK_SIZE = 10;
  const chunks: string[][] = [];
  for (let i = 0; i < beneficiaryIds.length; i += CHUNK_SIZE) {
    chunks.push(beneficiaryIds.slice(i, i + CHUNK_SIZE));
  }

  const results = await Promise.all(
    chunks.map(chunk => {
      const q = query(
        collection(db, COL),
        where('orgId', '==', orgId),
        where('beneficiaryId', 'in', chunk),
        where('date', '==', dateStr),
        orderBy('createdAt', 'asc')
      );
      return getDocs(q).then(snap => snap.docs.map(d => fromDoc(d.id, d.data())));
    })
  );

  return results.flat();
}

/** 대시보드 액션 아이템용: 관리자 확인 대기 중인(pending_review) 기록 조회 */
export async function getPendingReviewRecords(orgId: string): Promise<ActivityRecord[]> {
  const q = query(
    collection(db, COL),
    where('orgId', '==', orgId),
    where('status', '==', 'pending_review'),
    orderBy('createdAt', 'desc'),
    limit(50) // 너무 많으면 화면이 길어지므로 50개 제한
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => fromDoc(d.id, d.data()));
}

/** 대시보드 모니터링용: 오늘 생성된/해당되는 활동 기록 전체 조회 */
export async function getTodayActivities(orgId: string): Promise<ActivityRecord[]> {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const date = String(today.getDate()).padStart(2, '0');
  const todayStr = `${year}-${month}-${date}`;

  const q = query(
    collection(db, COL),
    where('orgId', '==', orgId),
    where('date', '==', todayStr),
    orderBy('createdAt', 'desc')
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => fromDoc(d.id, d.data()));
}

/**
 * 대형 기관 목록 조회용 커서 기반 페이지네이션 함수
 * 월간 달력이 아닌 순수 목록형 뷰(예: 월간 활동 기록 목록)에서 사용
 */
export async function getActivityRecordsPaginated(
  orgId: string,
  yearMonth: string,
  pageSize: number,
  lastDoc: QueryDocumentSnapshot | null
): Promise<{ records: ActivityRecord[], lastVisible: QueryDocumentSnapshot | null }> {
  let q;
  if (lastDoc) {
    q = query(
      collection(db, COL),
      where('orgId', '==', orgId),
      where('yearMonth', '==', yearMonth),
      orderBy('createdAt', 'desc'),
      startAfter(lastDoc),
      limit(pageSize)
    );
  } else {
    q = query(
      collection(db, COL),
      where('orgId', '==', orgId),
      where('yearMonth', '==', yearMonth),
      orderBy('createdAt', 'desc'),
      limit(pageSize)
    );
  }

  const snap = await getDocs(q);
  const records = snap.docs.map(d => fromDoc(d.id, d.data()));
  const lastVisible = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;

  return { records, lastVisible };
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
 * @returns 삽입된 기록 수
 */
export async function uploadActivityRecordsBatch(
  orgId: string,
  uid: string,
  records: ActivityRecordFormData[]
): Promise<number> {
  // 1. 삭제 대상 키(날짜 + 이용자) 수집
  const uniquePairs = new Map<string, { date: string; beneficiaryId: string }>();
  records.forEach(r => {
    if (r.date && r.beneficiaryId) {
      uniquePairs.set(`${r.date}_${r.beneficiaryId}`, { date: r.date, beneficiaryId: r.beneficiaryId });
    }
  });

  const docsToDelete: DocumentReference[] = [];
  for (const pair of uniquePairs.values()) {
    const q = query(
      collection(db, COL),
      where('orgId', '==', orgId),
      where('date', '==', pair.date),
      where('beneficiaryId', '==', pair.beneficiaryId)
    );
    const snap = await getDocs(q);
    snap.docs.forEach(d => docsToDelete.push(d.ref));
  }

  // 2. 삭제 + 삽입 작업 목록 구성
  const operations: { type: 'delete' | 'set'; ref: DocumentReference; data?: ActivityRecordFormData }[] = [];
  docsToDelete.forEach(ref => operations.push({ type: 'delete', ref }));
  records.forEach(r => {
    const parsedData = ActivityRecordFormDataSchema.parse(r);
    operations.push({ type: 'set', ref: doc(collection(db, COL)), data: parsedData });
  });

  // 3. Firestore 배치 제한(500)을 고려하여 450개씩 처리
  const CHUNK_SIZE = 450;
  for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
    const chunk = operations.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach(op => {
      if (op.type === 'delete') {
        batch.delete(op.ref);
      } else {
        batch.set(op.ref, {
          ...op.data,
          orgId,
          // yearMonth: 목록형 뷰(getActivityRecordsPaginated)의 쿼리 키로도 사용된다
          yearMonth: op.data?.date ? op.data.date.substring(0, 7) : '',
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
    await batch.commit();
  }

  return records.length;
}
