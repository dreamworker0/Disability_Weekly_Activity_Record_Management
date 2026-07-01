import {
  collection, doc, getDocs, getDocsFromCache, addDoc, updateDoc, deleteDoc,
  query, where, orderBy, serverTimestamp,
  type DocumentReference
} from 'firebase/firestore';
import { db } from '../firebase';
import { logger } from '../logger';
import type { ActivityPlan, ActivityPlanFormData } from '../../types/activityPlan';
import { ActivityPlanSchema } from '../../types/activityPlan';
import { createDocParser } from './parseDoc';
import { syncMonth } from './monthlySync';
import { removeIds, removeIdEverywhere, dropMonths } from '../monthCache';

const COL = 'activityPlans';

// Timestamp→ISO 변환 및 필드별 폴백은 ActivityPlanSchema 가 담당한다.
const fromDoc = createDocParser(ActivityPlanSchema, 'ActivityPlan');

/**
 * 월별 활동계획 조회.
 * 서버 경로는 monthlySync.syncMonth 의 델타 동기화를 탄다 — 재진입 시
 * 「변경된 문서 + 집계 약간」만 읽는다 (실패 시 자동으로 전체 페치 폴백).
 * @param opts.fromCache true 면 서버를 거치지 않고 Firestore 로컬(IndexedDB) 캐시에서만 읽는다.
 *   (대용량 월 데이터의 첫 화면을 빠르게 그리는 용도 — 캐시에 없으면 빈 배열.
 *   델타 동기화와 별개인 콜드-페인트 경로이므로 그대로 둔다)
 */
export async function getActivityPlansByMonth(orgId: string, yearMonth: string, opts?: { fromCache?: boolean }): Promise<ActivityPlan[]> {
  if (opts?.fromCache) {
    const startDate = `${yearMonth}-01`;
    const endDate = `${yearMonth}-31`;
    const q = query(
      collection(db, COL),
      where('orgId', '==', orgId),
      where('date', '>=', startDate),
      where('date', '<=', endDate),
      orderBy('date')
    );
    const snap = await getDocsFromCache(q);
    return snap.docs.map(d => fromDoc(d.id, d.data()));
  }
  return syncMonth<ActivityPlan>({ col: COL, orgId, yearMonth, schema: ActivityPlanSchema, fromDoc });
}

/** 특정 날짜의 활동계획 조회 — mutation 직후 그 날짜만 부분 재조회하는 용도 (월 전체 재다운로드 방지) */
export async function getActivityPlansByDate(orgId: string, date: string): Promise<ActivityPlan[]> {
  const q = query(
    collection(db, COL),
    where('orgId', '==', orgId),
    where('date', '==', date)
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => fromDoc(d.id, d.data()));
}

import { ActivityPlanFormDataSchema } from '../../types/activityPlan';

export async function addActivityPlan(orgId: string, uid: string, data: ActivityPlanFormData): Promise<string> {
  const parsedData = ActivityPlanFormDataSchema.parse(data);
  const ref = await addDoc(collection(db, COL), {
    ...parsedData,
    orgId,
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

export async function updateActivityPlan(id: string, data: Partial<ActivityPlanFormData>): Promise<void> {
  const parsedData = ActivityPlanFormDataSchema.partial().parse(data);
  await updateDoc(doc(db, COL, id), {
    ...parsedData,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteActivityPlan(id: string): Promise<void> {
  await deleteDoc(doc(db, COL, id));
  // 시그니처에 orgId/date 가 없으므로 캐시된 모든 월에서 id를 제거한다
  // (캐시 월은 많아야 몇 개 — 비용 절감용 훅일 뿐, 정합성은 syncMonth 가 보장)
  await removeIdEverywhere(COL, id);
}

import { writeBatch } from 'firebase/firestore';

/** 특정 날짜 + 특정 반의 활동계획 조회 */
export async function getActivityPlansByDateAndGroup(
  orgId: string,
  date: string,
  group: string
): Promise<ActivityPlan[]> {
  const q = query(
    collection(db, COL),
    where('orgId', '==', orgId),
    where('date', '==', date),
    where('group', '==', group)
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => fromDoc(d.id, d.data()));
}

/** 특정 날짜, 특정 반의 기존 일정을 모두 삭제하고 새로운 일정들로 덮어쓰는 배치 함수 */
export async function replaceGroupActivityPlansBatch(
  orgId: string,
  date: string,
  group: string,
  plans: ActivityPlanFormData[],
  uid: string
): Promise<void> {
  const batch = writeBatch(db);
  
  // 1. 기존 삭제
  const q = query(
    collection(db, COL),
    where('orgId', '==', orgId),
    where('date', '==', date),
    where('group', '==', group)
  );
  const snap = await getDocs(q);
  const deletedIds = snap.docs.map(d => d.id);
  snap.docs.forEach(d => batch.delete(d.ref));

  // 2. 신규 추가
  plans.forEach(p => {
    const parsedData = ActivityPlanFormDataSchema.parse(p);
    const newRef = doc(collection(db, COL));
    batch.set(newRef, {
      ...parsedData,
      orgId,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  });

  await batch.commit();

  // 월 캐시에서 삭제분 제거 (신규분은 다음 syncMonth 델타가 자동으로 잡는다)
  await removeIds(COL, orgId, date.slice(0, 7), deletedIds);
}

export async function uploadExcelActivityPlansBatch(
  orgId: string,
  uid: string,
  plans: ActivityPlanFormData[]
): Promise<void> {
  const uniquePairs = new Map<string, { date: string; group: string }>();
  plans.forEach(p => {
    if (p.date && p.group) {
      uniquePairs.set(`${p.date}_${p.group}`, { date: p.date, group: p.group });
    }
  });

  const docsToDelete: DocumentReference[] = [];
  
  // 기존 문서들 찾기 (엑셀이나 모달에 포함된 날짜-반 조합 대상)
  for (const pair of uniquePairs.values()) {
    const q = query(
      collection(db, COL),
      where('orgId', '==', orgId),
      where('date', '==', pair.date),
      where('group', '==', pair.group)
    );
    const snap = await getDocs(q);
    snap.docs.forEach(d => docsToDelete.push(d.ref));
  }

  const operations: { type: 'delete' | 'set'; ref: DocumentReference; data?: ActivityPlanFormData }[] = [];
  docsToDelete.forEach(ref => {
    operations.push({ type: 'delete', ref });
  });
  plans.forEach(p => {
    if (!p.beneficiaryId) {
      logger.warn('Warning: Attempted to save activity plan without beneficiaryId. Skipped.', p);
      return;
    }
    const parsedData = ActivityPlanFormDataSchema.parse(p);
    // dailyPlanTemplateLabel은 엑셀 파싱용 필드이므로 Firestore에 저장하지 않는다
    delete (parsedData as Record<string, unknown>).dailyPlanTemplateLabel;
    operations.push({ type: 'set', ref: doc(collection(db, COL)), data: parsedData });
  });

  // Firestore 배치 제한(500)을 고려하여 450개씩 끊어서 처리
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
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      }
    });

    await batch.commit();
  }

  // 대량 교체이므로 영향받은 월의 캐시는 통째로 폐기 (다음 진입 시 전체 페치 1회)
  const affectedMonths = [...new Set(plans.map(p => (p.date || '').slice(0, 7)).filter(m => m.length === 7))];
  await dropMonths(COL, orgId, affectedMonths);
}

/**
 * 특정 날짜의 특정 시간대(timeSlot)에 공통 프로그램을 적용하는 배치 함수.
 * 대상 당사자(classMatchings)별 이용자 단위 문서로만 저장한다.
 * (반 공통(beneficiaryId 없음) 중복 문서는 만들지 않음 — 이용자 단위 모델로 통일)
 */
export async function upsertCommonSlotActivityPlansBatch(
  orgId: string,
  date: string,
  timeSlots: string[],
  program: string,
  uid: string,
  classMatchings: { group: string; beneficiaryId: string }[],
  category?: { programMainCategory?: string | null; programMidCategory?: string | null }
): Promise<void> {
  if (!timeSlots || timeSlots.length === 0) return;

  const operations: { type: 'delete' | 'set'; ref: DocumentReference; data?: Record<string, unknown> }[] = [];

  // 1. 기존의 해당 날짜 모든 일정 조회
  const q = query(
    collection(db, COL),
    where('orgId', '==', orgId),
    where('date', '==', date)
  );
  const snap = await getDocs(q);

  const targetBenIds = new Set(classMatchings.map(m => m.beneficiaryId));
  const deletedIds: string[] = [];

  // 2. 삭제 대상 필터링 (선택된 시간대 + 대상 당사자)
  snap.docs.forEach(d => {
    const data = d.data();
    const slot = data.timeSlot;
    const benId = data.beneficiaryId;

    if (timeSlots.includes(slot)) {
      const isTargetBeneficiary = benId && targetBenIds.has(benId);

      if (isTargetBeneficiary) {
        operations.push({ type: 'delete', ref: d.ref });
        deletedIds.push(d.id);
      }
    }
  });

  // 3. 신규 생성 대상 구성 (당사자별 x 선택한 슬롯별 — 이용자 단위 문서만 생성)
  classMatchings.forEach(m => {
    timeSlots.forEach(slot => {
      operations.push({
        type: 'set',
        ref: doc(collection(db, COL)),
        data: {
          orgId,
          date,
          group: m.group,
          timeSlot: slot,
          program,
          // 삭제된 프로그램 복원용 denormalize (값이 있을 때만 저장)
          ...(category?.programMainCategory ? { programMainCategory: category.programMainCategory } : {}),
          ...(category?.programMidCategory ? { programMidCategory: category.programMidCategory } : {}),
          beneficiaryId: m.beneficiaryId,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        }
      });
    });
  });

  // 4. Batch Commit (ChunkSize=450)
  const CHUNK_SIZE = 450;
  for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
    const chunk = operations.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);

    chunk.forEach(op => {
      if (op.type === 'delete') {
        batch.delete(op.ref);
      } else {
        batch.set(op.ref, op.data);
      }
    });

    await batch.commit();
  }

  // 월 캐시에서 삭제분 제거 (신규분은 다음 syncMonth 델타가 자동으로 잡는다)
  await removeIds(COL, orgId, date.slice(0, 7), deletedIds);
}


