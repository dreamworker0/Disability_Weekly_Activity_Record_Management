import {
  collection, doc, getDoc, getDocs, getDocsFromCache, addDoc, updateDoc, deleteDoc,
  query, where, orderBy, serverTimestamp,
  type DocumentReference
} from 'firebase/firestore';
import { db } from '../firebase';
import { logger } from '../logger';
import type { ActivityPlan, ActivityPlanFormData } from '../../types/activityPlan';
import { ActivityPlanSchema } from '../../types/activityPlan';
import { createDocParser } from './parseDoc';
import { syncMonth, peekMonthCache } from './monthlySync';
import { removeIds, removeIdEverywhere, dropMonths } from '../monthCache';
import { replaceByKeyPairsBatch, type ReplaceByKeyPairsResult } from './batchReplace';
import { newAuditBulkId, stampAuditBulk } from '../auditBulk';
import { addBulkDeleteIntent } from '../auditBulkDelete';
import { assertRequiredFields } from './assertWritable';
import { assertNotTerminated } from './terminationGuard';

const COL = 'activityPlans';

// Timestamp→ISO 변환 및 필드별 폴백은 ActivityPlanSchema 가 담당한다.
const fromDoc = createDocParser(ActivityPlanSchema, 'ActivityPlan');

/**
 * 월별 활동계획 조회.
 * 서버 경로는 monthlySync.syncMonth 의 델타 동기화를 탄다 — 재진입 시
 * 「변경된 문서 + 집계 약간」만 읽는다 (실패 시 자동으로 전체 페치 폴백).
 * @param opts.fromCache true 면 서버를 거치지 않고 로컬 캐시에서만 읽는다 (콜드 로딩 첫페인트용).
 *   월 델타 캐시(IndexedDB)를 우선 사용한다 — 월 단위 통째 교체라 유령 문서가 없다.
 *   미스 시 Firestore SDK 캐시(getDocsFromCache)로 폴백하고, 거기에도 없으면 빈 배열.
 */
export async function getActivityPlansByMonth(orgId: string, yearMonth: string, opts?: { fromCache?: boolean }): Promise<ActivityPlan[]> {
  if (opts?.fromCache) {
    const peeked = await peekMonthCache<ActivityPlan>({ col: COL, orgId, yearMonth, schema: ActivityPlanSchema });
    if (peeked) return peeked;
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
  // 스키마 폴백이 날짜를 빈 문자열로 바꿔 통과시키면 어느 달에도 안 잡히는 계획이 된다.
  const parsedData = assertRequiredFields('활동계획', ActivityPlanFormDataSchema.parse(data), ['date']);
  await assertNotTerminated(orgId, [{ beneficiaryId: parsedData.beneficiaryId, date: parsedData.date }]);
  const ref = await addDoc(collection(db, COL), {
    ...parsedData,
    orgId,
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

/**
 * 활동계획 수정 — 수정 **결과**의 (이용자, 날짜)로 종결일 가드를 태운다.
 * 시그니처에 orgId 가 없어 기존 문서를 한 번 읽는다. 못 읽으면 검사를 건너뛴다(fail-open).
 */
async function assertPlanEditable(id: string, patch: Partial<ActivityPlanFormData>): Promise<void> {
  let prev: Record<string, unknown> | undefined;
  try {
    const snap = await getDoc(doc(db, COL, id));
    if (!snap.exists()) return;
    prev = snap.data();
  } catch (err) {
    // fail-open 은 의도지만 **조용한** fail-open 은 아니다 — 여기서 빠져나가면 종결일
    // 가드가 통째로 건너뛰어진다. 어떤 이유로 얼마나 자주 그런지 보이지 않으면
    // "가드가 돌고 있다"는 잘못된 안심만 남는다.
    logger.warn('[activityPlans] 기존 계획을 못 읽어 종결일 가드를 건너뜁니다', { id, err });
    return;
  }
  await assertNotTerminated(String(prev.orgId ?? ''), [{
    beneficiaryId: patch.beneficiaryId ?? (prev.beneficiaryId as string | undefined),
    date: patch.date ?? (prev.date as string | undefined),
  }]);
}

export async function updateActivityPlan(id: string, data: Partial<ActivityPlanFormData>): Promise<void> {
  const parsedData = ActivityPlanFormDataSchema.partial().parse(data);
  await assertPlanEditable(id, parsedData);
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
  // 반 단위 덮어쓰기라도 종결자 문서까지 새로 만들면 안 된다. 계획에 날짜가 없으면 배치 날짜로 본다.
  await assertNotTerminated(orgId, plans.map(p => ({ beneficiaryId: p.beneficiaryId, date: p.date || date })));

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
  // 일괄 삭제 감사 요약 신청 — 같은 배치라 삭제가 반영되면 신청도 반드시 있다
  const bulkId = newAuditBulkId();
  addBulkDeleteIntent(batch, orgId, bulkId, uid, COL, snap.docs.map(d => d.ref));

  // 2. 신규 추가 — 먼저 데이터를 만들고 대량 생성 마커를 심은 뒤 set (트리거가 배치당 1건 요약)
  const insertedDatas = plans.map(p => {
    const parsedData = assertRequiredFields('활동계획', ActivityPlanFormDataSchema.parse(p), ['date']);
    return {
      ...parsedData,
      orgId,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    } as Record<string, unknown>;
  });
  stampAuditBulk(insertedDatas, bulkId);
  insertedDatas.forEach(data => batch.set(doc(collection(db, COL)), data));

  await batch.commit();

  // 월 캐시에서 삭제분 제거 (신규분은 다음 syncMonth 델타가 자동으로 잡는다)
  await removeIds(COL, orgId, date.slice(0, 7), deletedIds);
}

/**
 * 활동계획 일괄 업로드(덮어쓰기).
 *
 * (날짜 + 반) 조합이 교체 단위다. 한 단위의 삭제·삽입은 같은 커밋에 들어가므로, 실패한
 * 단위는 원래 상태 그대로 남는다.
 *
 * @returns 커밋된 단위·실패한 단위·실제 삽입 수. 예전에는 `void` 라 호출부가 "요청한 수"를
 *          그대로 토스트에 썼다.
 */
export async function uploadExcelActivityPlansBatch(
  orgId: string,
  uid: string,
  plans: ActivityPlanFormData[]
): Promise<ReplaceByKeyPairsResult> {
  // 한 건이라도 종결일자를 지났으면 배치 전체를 거부한다 (활동기록 일괄 업로드와 같은 방침).
  await assertNotTerminated(orgId, plans.map(p => ({ beneficiaryId: p.beneficiaryId, date: p.date })));

  const affectedMonths = [...new Set(plans.map(p => (p.date || '').slice(0, 7)).filter(m => m.length === 7))];

  try {
    // (날짜 + 반) 조합이 같은 기존 계획을 삭제하고 새로 삽입 — 공통 배치 헬퍼로 위임
    return await replaceByKeyPairsBatch(COL, orgId, plans, {
      keyFields: ['date', 'group'],
      auditBulkId: newAuditBulkId(), // 대량 생성·삭제 감사 요약 (작업당 1건)
      actorUid: uid,
      keyOf: p => (p.date && p.group) ? [p.date, p.group] : null,
      describeKey: ([date, group]) => `${date} ${group}`,
      buildDoc: p => {
        if (!p.beneficiaryId) {
          // 업로드 양식의 '유령 슬롯'(반만 있고 이용자가 없는 행). 저장하지 않는다.
          //
          // ⚠️ 이 null 이 그 (날짜, 반)의 **유일한** 결과이면 예전에는 기존 계획이 삭제만
          //    되고 삽입이 없었다. 지금은 헬퍼가 삽입 0건인 단위를 통째로 건너뛴다
          //    (결과의 `skipped`).
          logger.warn('Warning: Attempted to save activity plan without beneficiaryId. Skipped.', p);
          return null;
        }
        const parsedData = assertRequiredFields('활동계획', ActivityPlanFormDataSchema.parse(p), ['date']);
        // dailyPlanTemplateLabel은 엑셀 파싱용 필드이므로 Firestore에 저장하지 않는다
        delete (parsedData as Record<string, unknown>).dailyPlanTemplateLabel;
        return {
          ...parsedData,
          orgId,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
      },
    });
  } finally {
    // 대량 교체이므로 영향받은 월의 캐시는 통째로 폐기 (다음 진입 시 전체 페치 1회).
    // **부분 실패·예외에도 돈다** — 이미 교체된 단위의 옛 문서가 캐시에 남으면 화면이
    // 삭제된 계획을 계속 보여준다(ADR-0005 의 하이브리드 리스너는 삭제를 즉시 잡지 못한다).
    await dropMonths(COL, orgId, affectedMonths);
  }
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

  // 공통 프로그램 적용도 대상 당사자별 문서를 만드므로 종결자가 섞이면 막는다.
  await assertNotTerminated(orgId, classMatchings.map(m => ({ beneficiaryId: m.beneficiaryId, date })));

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

  // 대량 생성 감사 요약 — set(생성) 문서에 배치 마커를 심어 트리거가 배치당 1건으로 접게 한다.
  const insertedDatas = operations.filter(op => op.type === 'set' && op.data).map(op => op.data!);
  const bulkId = newAuditBulkId();
  stampAuditBulk(insertedDatas, bulkId);

  // 4. Batch Commit (ChunkSize=450 — 일괄 삭제 요약 신청 1건이 더 들어가도 500 한도 안)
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
    // 이 커밋의 삭제분을 같은 작업(bulkId)으로 신청 — 여러 커밋이어도 요약은 작업당 1건
    addBulkDeleteIntent(batch, orgId, bulkId, uid, COL, chunk.filter(op => op.type === 'delete').map(op => op.ref), deletedIds.length);

    await batch.commit();
  }

  // 월 캐시에서 삭제분 제거 (신규분은 다음 syncMonth 델타가 자동으로 잡는다)
  await removeIds(COL, orgId, date.slice(0, 7), deletedIds);
}


