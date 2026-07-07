import {
  collection, doc, getDoc, getDocs, getDocsFromCache, addDoc, updateDoc, deleteDoc,
  query, where, orderBy, serverTimestamp, getCountFromServer, limit, onSnapshot, startAfter, QueryDocumentSnapshot,
  writeBatch, runTransaction, DocumentReference, Timestamp
} from 'firebase/firestore';
import { db } from '../firebase';
import type { ActivityRecord, ActivityRecordFormData } from '../../types/activityRecord';
import { ActivityRecordSchema } from '../../types/activityRecord';
import { createDocParser } from './parseDoc';
import { logger } from '../logger';
import { localCache } from '../localCache';
import { replaceByKeyPairsBatch } from './batchReplace';
import { syncMonth, syncMonthWithMeta, peekMonthCache, isMonthDeltaSyncEnabled, type SyncMonthResult } from './monthlySync';
import { removeIdEverywhere, dropMonths } from '../monthCache';

const COL = 'activityRecords';

// Timestamp→ISO 변환 및 필드별 폴백은 ActivityRecordSchema 가 담당한다.
const fromDoc = createDocParser(ActivityRecordSchema, 'ActivityRecord');

/** 기존 orderBy(date, beneficiaryName) 표시 순서 — 델타 캐시 경로들이 공유한다 */
function sortForDisplay(records: ActivityRecord[]): ActivityRecord[] {
  return records.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return (a.beneficiaryName || '').localeCompare(b.beneficiaryName || '');
  });
}

/**
 * 월별 이용자 활동기록 조회 (기관 전체).
 * @param opts.fromCache true 면 서버를 거치지 않고 로컬 캐시에서만 읽는다 (콜드 로딩 첫페인트용).
 *   월 델타 캐시(IndexedDB)를 우선 사용한다 — 월 단위 통째 교체라 유령 문서가 없다.
 *   미스 시 Firestore SDK 캐시(getDocsFromCache)로 폴백하고, 거기에도 없으면 빈 배열.
 */
export async function getActivityRecordsByMonth(orgId: string, yearMonth: string, opts?: { fromCache?: boolean }): Promise<ActivityRecord[]> {
  if (opts?.fromCache) {
    const peeked = await peekMonthCache<ActivityRecord>({ col: COL, orgId, yearMonth, schema: ActivityRecordSchema });
    if (peeked) return sortForDisplay(peeked);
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
    // 서버 경로는 monthlySync.syncMonth 델타 동기화를 탄다 — 재진입 시 「변경분 + 집계 약간」만 읽고,
    // 인덱스 누락 등 실패 시 전체 페치로 자동 폴백한다(= 기존 동작). activityPlans 와 동일 패턴.
    // syncMonth 는 (date, id) 순으로 반환하므로, 기존 (date, beneficiaryName) 표시 순서를 유지하기 위해 재정렬한다.
    const records = await syncMonth<ActivityRecord>({ col: COL, orgId, yearMonth, schema: ActivityRecordSchema, fromDoc });
    return sortForDisplay(records);
  }, 60000);
}

/** 레거시 풀 리스너 — 월 전체를 구독한다 (하이브리드 실패 시 폴백 / 킬 스위치 꺼짐용) */
function subscribeFullMonthSnapshot(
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

/** 워터마크 이후만 구독하는 좁은 리스너의 시계 오차 흡수 중첩 (monthlySync 와 동일 취지) */
const LISTENER_WATERMARK_OVERLAP_MS = 5 * 60 * 1000;
/** 타기기 「삭제」 반영용 주기 재대조 간격 — 추가·수정은 좁은 리스너가 실시간으로 잡는다 */
const RECONCILE_INTERVAL_MS = 5 * 60 * 1000;
/** 탭 복귀(visibilitychange) 재대조의 최소 간격 (연타 방지) */
const MIN_RECONCILE_GAP_MS = 30 * 1000;
/** 같은 기기 mutation(localCache 무효화) 후 재동기화 디바운스 — 일괄 쓰기를 1회로 합친다 */
const MUTATION_RESYNC_DEBOUNCE_MS = 400;

/**
 * 월별 활동기록 실시간 리스너 (하이브리드 델타 구독).
 *
 * 기존: 월 전체 onSnapshot — 화면 진입(콜드)마다 그 달 문서 수만큼 과금 read.
 * 변경: ① syncMonth 델타 동기화로 첫 화면을 그리고(변경분 + 집계 약간만 읽음),
 *       ② 「updatedAt > 워터마크」 좁은 onSnapshot 을 붙인다 — 직원 기록 제출 등
 *          추가·수정은 기존과 동일하게 즉시 반영된다.
 *       ③ 삭제 반영: 같은 기기 mutation 은 localCache 무효화 구독으로 ~0.4초 내
 *          재동기화하고, 다른 기기의 삭제는 주기 재대조(5분)·탭 복귀 시 잡는다.
 *          (좁은 리스너 밖의 옛 문서 삭제는 이벤트가 오지 않는다 — 유일한 트레이드오프)
 * 어떤 단계든 실패하면 레거시 풀 리스너로 폴백한다 (= 기존 동작, 비용만 회귀).
 */
export function subscribeActivityRecordsByMonth(
  orgId: string,
  yearMonth: string,
  onUpdate: (records: ActivityRecord[]) => void
): () => void {
  if (!isMonthDeltaSyncEnabled()) {
    return subscribeFullMonthSnapshot(orgId, yearMonth, onUpdate);
  }

  const startDate = `${yearMonth}-01`;
  const endDate = `${yearMonth}-31`;
  const syncOpts = { col: COL, orgId, yearMonth, schema: ActivityRecordSchema, fromDoc };

  let disposed = false;
  let fallbackUnsub: (() => void) | null = null;
  let snapshotUnsub: (() => void) | null = null;
  let cacheUnsub: (() => void) | null = null;
  let intervalId: ReturnType<typeof setInterval> | null = null;
  let debounceId: ReturnType<typeof setTimeout> | null = null;
  let visHandler: (() => void) | null = null;

  const byId = new Map<string, ActivityRecord>();
  let lastSyncAt = 0;
  let syncing = false;
  let resyncQueued = false;

  const emit = () => onUpdate(sortForDisplay([...byId.values()]));

  const teardownHybrid = () => {
    if (snapshotUnsub) { snapshotUnsub(); snapshotUnsub = null; }
    if (cacheUnsub) { cacheUnsub(); cacheUnsub = null; }
    if (intervalId !== null) { clearInterval(intervalId); intervalId = null; }
    if (debounceId !== null) { clearTimeout(debounceId); debounceId = null; }
    if (visHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', visHandler);
      visHandler = null;
    }
  };

  const fallbackToFullListener = () => {
    if (disposed || fallbackUnsub) return;
    teardownHybrid();
    fallbackUnsub = subscribeFullMonthSnapshot(orgId, yearMonth, onUpdate);
  };

  /**
   * 동기화 결과로 로컬 맵을 교체하되, 동기화가 서버를 읽는 사이 좁은 리스너로 먼저
   * 도착한 「워터마크보다 새로운」 문서는 보존한다. (동기화 직후 삭제된 신규 문서가
   * 결과에 남는 극단 레이스는 다음 재동기화가 자연 치유한다)
   */
  const applySyncResult = (result: SyncMonthResult<ActivityRecord>) => {
    const newer = [...byId.values()].filter(r => {
      const ms = Date.parse(r.updatedAt || '');
      return Number.isFinite(ms) && ms > result.watermark;
    });
    byId.clear();
    result.docs.forEach(r => byId.set(r.id, r));
    newer.forEach(r => byId.set(r.id, r));
  };

  const resync = async () => {
    if (disposed || fallbackUnsub) return;
    // 오프라인 중에는 재동기화하지 않는다 — 캐시(서버 기준)로 상태를 덮으면
    // 큐잉된 로컬 변경의 낙관적 UI 반영(useActivityRecordModal 의 setRecords)이
    // 사라진다. 재접속 후의 주기/탭복귀 재동기화가 정합성을 회복한다.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (syncing) { resyncQueued = true; return; }
    syncing = true;
    try {
      const result = await syncMonthWithMeta<ActivityRecord>(syncOpts);
      if (disposed || fallbackUnsub) return;
      lastSyncAt = Date.now();
      applySyncResult(result);
      emit();
    } catch (error) {
      logger.error('[ActivityRecords] 하이브리드 재동기화 실패 — 풀 리스너로 폴백:', error);
      fallbackToFullListener();
    } finally {
      syncing = false;
      if (resyncQueued && !disposed && !fallbackUnsub) {
        resyncQueued = false;
        void resync();
      }
    }
  };

  const attachNarrowListener = (watermark: number) => {
    const q = query(
      collection(db, COL),
      where('orgId', '==', orgId),
      where('date', '>=', startDate),
      where('date', '<=', endDate),
      where('updatedAt', '>', Timestamp.fromMillis(Math.max(0, watermark - LISTENER_WATERMARK_OVERLAP_MS)))
    );
    snapshotUnsub = onSnapshot(q, snap => {
      if (disposed) return;
      let changed = false;
      snap.docChanges().forEach(ch => {
        if (ch.type === 'removed') {
          // 좁은 집합 안의 문서가 삭제되거나 월 밖으로 날짜가 이동한 경우
          if (byId.delete(ch.doc.id)) changed = true;
          return;
        }
        byId.set(ch.doc.id, fromDoc(ch.doc.id, ch.doc.data()));
        changed = true;
      });
      if (changed) emit();
    }, error => {
      logger.error('[ActivityRecords] 좁은 리스너 오류 — 풀 리스너로 폴백:', error);
      fallbackToFullListener();
    });
  };

  const scheduleMutationResync = () => {
    if (disposed || fallbackUnsub) return;
    if (debounceId !== null) clearTimeout(debounceId);
    debounceId = setTimeout(() => {
      debounceId = null;
      void resync();
    }, MUTATION_RESYNC_DEBOUNCE_MS);
  };

  void (async () => {
    try {
      const result = await syncMonthWithMeta<ActivityRecord>(syncOpts);
      if (disposed) return;
      lastSyncAt = Date.now();
      applySyncResult(result);
      emit();

      attachNarrowListener(result.watermark);
      // 같은 기기(탭)의 CRUD 는 localCache.invalidatePrefix('activityRecords_') 를 부르므로
      // 이를 구독해 삭제까지 즉시(디바운스 후) 반영한다. 재동기화는 localCache 를 건드리지
      // 않으므로 루프가 생기지 않는다.
      cacheUnsub = localCache.subscribe(`activityRecords_${orgId}_${yearMonth}`, scheduleMutationResync);
      intervalId = setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        void resync();
      }, RECONCILE_INTERVAL_MS);
      if (typeof document !== 'undefined') {
        visHandler = () => {
          if (document.visibilityState === 'visible' && Date.now() - lastSyncAt > MIN_RECONCILE_GAP_MS) {
            void resync();
          }
        };
        document.addEventListener('visibilitychange', visHandler);
      }
    } catch (error) {
      logger.error('[ActivityRecords] 하이브리드 구독 초기화 실패 — 풀 리스너로 폴백:', error);
      fallbackToFullListener();
    }
  })();

  return () => {
    disposed = true;
    teardownHybrid();
    if (fallbackUnsub) { fallbackUnsub(); fallbackUnsub = null; }
  };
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
  // (날짜 + 이용자) 조합이 같은 기존 기록을 삭제하고 새로 삽입 — 공통 배치 헬퍼로 위임
  await replaceByKeyPairsBatch(COL, orgId, records, {
    keyFields: ['date', 'beneficiaryId'],
    keyOf: r => (r.date && r.beneficiaryId) ? [r.date, r.beneficiaryId] : null,
    buildDoc: r => {
      const parsedData = ActivityRecordFormDataSchema.parse(r);
      return {
        ...parsedData,
        orgId,
        // yearMonth: 목록형 뷰(getActivityRecordsPaginated)의 쿼리 키로도 사용된다
        yearMonth: parsedData.date ? parsedData.date.substring(0, 7) : '',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
    },
  });

  // 대량 교체이므로 영향받은 월의 델타 캐시는 통째로 폐기 (다음 진입 시 전체 페치 1회)
  // — uploadExcelActivityPlansBatch(activityPlans.ts)와 동일 패턴
  const affectedMonths = [...new Set(records.map(r => (r.date || '').slice(0, 7)).filter(m => m.length === 7))];
  await dropMonths(COL, orgId, affectedMonths);
  // 메모리 TTL 캐시도 함께 무효화 — 60초 stale 방지 + 하이브리드 리스너의 재동기화 트리거
  // (이 호출이 없으면 교체-삭제된 옛 기록이 주기 재대조까지 화면에 남는다). dropMonths 이후에
  // 호출해야 무효화 구독으로 깨어난 재동기화가 폐기된 캐시를 읽고 전체 페치로 수렴한다.
  localCache.invalidatePrefix('activityRecords_');

  return records.length;
}
