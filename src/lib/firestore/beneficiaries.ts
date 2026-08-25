import {
  collection, doc, getDocs, getDoc, addDoc, updateDoc,
  query, where, orderBy, serverTimestamp, deleteField
} from 'firebase/firestore';
import { db } from '../firebase';
import type { Beneficiary, BeneficiaryFormData } from '../../types/beneficiary';
import { BeneficiarySchema, BeneficiaryFormDataSchema } from '../../types/beneficiary';
import { localCache } from '../localCache';
import { createDocParser } from './parseDoc';
import { assertBeneficiaryDeletable } from './beneficiaryDeletionGuard';
import { logger } from '../logger';
import { assertRequiredFields } from './assertWritable';

const COL = 'beneficiaries';

/**
 * 문서 `history` 필드에 담을 이력을 정렬한다 — **자르지 않는다**.
 *
 * 예전에는 최신 5건만 캐싱하고 전체는 서브컬렉션 `hourHistories` 에만 두었다. 그런데 그
 * 서브컬렉션을 읽는 코드가 어디에도 없어서(순수 보관용), 이력이 6건을 넘기면 가장 오래된
 * 달이 문서에서 밀려나고 `getBeneficiaryHoursForMonth` 가 그 달을 "이력 없음"으로 취급해
 * **문서의 현재 값으로 과거 달을 계산**했다(배정시간·시비·그룹형태 전부). 정산 근거가
 * 조용히 틀어지는 문제라 5건 상한을 없앤다.
 *
 * 항목당 100~150바이트, 같은 적용 월은 교체되므로 최대 건수는 서비스 개월 수다.
 * 10년을 써도 20KB 수준으로 Firestore 문서 1MB 한계와는 거리가 멀다. 서브컬렉션 동기화는
 * 감사 추적용으로 그대로 유지한다.
 */
function sortHistoryDesc<T extends { appliedYearMonth: string; updatedAt?: string }>(history: T[]): T[] {
  return [...history].sort((a, b) => {
    const monthCompare = b.appliedYearMonth.localeCompare(a.appliedYearMonth);
    if (monthCompare !== 0) return monthCompare;
    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });
}

// 모든 필드 변환·검증·폴백은 BeneficiarySchema 가 담당한다(Timestamp→ISO 변환,
// 필드별 .catch 폴백 포함). 여기서는 raw 데이터를 그대로 스키마에 통과시킨다.
const fromDoc = createDocParser(BeneficiarySchema, 'Beneficiary');

export async function getBeneficiaries(orgId: string): Promise<Beneficiary[]> {
  const cacheKey = `${COL}_${orgId}`;
  return localCache.getOrFetch(cacheKey, async () => {
    const q = query(
      collection(db, COL),
      where('orgId', '==', orgId),
      orderBy('name')
    );
    const snap = await getDocs(q);
    return snap.docs.map(d => fromDoc(d.id, d.data()));
  }, 60000); // 1분 캐시
}

export async function getBeneficiary(orgId: string, id: string): Promise<Beneficiary | null> {
  const snap = await getDoc(doc(db, COL, id));
  if (!snap.exists()) return null;
  const beneficiary = fromDoc(snap.id, snap.data());
  // 방어적 조직 격리: firestore.rules 가 1차로 교차조직 읽기를 차단하지만,
  // 규칙이 변경/회귀하더라도 코드 레벨에서 다른 기관 문서가 새어 나가지 않도록 재확인한다.
  if (beneficiary.orgId !== orgId) {
    logger.warn(`[org-isolation] getBeneficiary: orgId 불일치 (요청=${orgId}, 문서=${beneficiary.orgId}, id=${id})`);
    return null;
  }
  return beneficiary;
}

export async function addBeneficiary(orgId: string, data: BeneficiaryFormData): Promise<string> {
  // 이름 폴백('이름 없음')이 그대로 저장되면 누구의 기록인지 알 수 없는 당사자가 생긴다.
  const parsedData = assertRequiredFields('이용자', BeneficiaryFormDataSchema.parse(data), ['name']);
  // Firestore는 undefined 값을 허용하지 않으므로 제거
  const cleanData = Object.fromEntries(
    Object.entries(parsedData).filter(([, v]) => v !== undefined)
  );

  const sortedHistory = sortHistoryDesc(data.history || []);
  cleanData.history = sortedHistory;

  const ref = await addDoc(collection(db, COL), {
    ...cleanData,
    orgId,
    assignedStaffUids: data.assignedStaffUids || [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 서브컬렉션 hourHistories에 전체 이력 저장
  const { writeBatch } = await import('firebase/firestore');
  const batch = writeBatch(db);
  for (const h of sortedHistory) {
    const docRef = doc(db, `${COL}/${ref.id}/hourHistories`, h.appliedYearMonth);
    batch.set(docRef, { ...h, orgId });
  }
  await batch.commit();

  localCache.invalidatePrefix(`${COL}_${orgId}`);
  return ref.id;
}

export async function updateBeneficiary(id: string, data: Partial<BeneficiaryFormData>): Promise<void> {
  const parsedData = BeneficiaryFormDataSchema.partial().parse(data);
  // undefined 값 제거, 빈 문자열(미지정) 필드는 Firestore 필드 삭제
  const cleanData: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsedData)) {
    if (v === undefined) {
      // emoji가 undefined면 Firestore 필드 삭제 (초기화)
      if (k === 'emoji') cleanData[k] = deleteField();
      continue;
    }
    cleanData[k] = v;
  }

  // history 필드가 수정 사항에 있으면 정렬 저장 + 서브컬렉션 동기화
  if (data.history) {
    const sortedHistory = sortHistoryDesc(data.history);
    cleanData.history = sortedHistory;

    // 서브컬렉션용 orgId 획득
    const benDoc = await getDoc(doc(db, COL, id));
    const orgId = benDoc.exists() ? benDoc.data().orgId : '';

    if (orgId) {
      const { writeBatch } = await import('firebase/firestore');
      const batch = writeBatch(db);
      for (const h of sortedHistory) {
        const docRef = doc(db, `${COL}/${id}/hourHistories`, h.appliedYearMonth);
        batch.set(docRef, { ...h, orgId });
      }
      await batch.commit();
    }
  }

  await updateDoc(doc(db, COL, id), {
    ...cleanData,
    updatedAt: serverTimestamp(),
  });
  localCache.invalidatePrefix(`${COL}_`);
}

/**
 * 변경 이력 1건을 삭제한다 (문서 배열 + `hourHistories` 서브컬렉션 문서를 함께).
 *
 * `updateBeneficiary` 는 넘겨받은 이력을 서브컬렉션에 `set` 만 하고 삭제는 하지 않는다.
 * 그래서 배열에서 빼는 것만으로는 서브컬렉션에 원본이 남아, 나중에 그 서브컬렉션을 읽는
 * 코드가 생기면 지운 이력이 되살아난다. 두 곳을 같은 배치로 묶어 원자적으로 지운다.
 *
 * 마지막 1건은 삭제하지 않는다 — 이력이 완전히 비면 월 기준 조회가 문서의 현재 값으로
 * 폴백해 과거 달 배정시간이 통째로 바뀐다. 호출 측(UI)에서도 막지만 여기서도 막는다.
 */
export async function deleteBeneficiaryHistoryEntry(
  id: string,
  appliedYearMonth: string,
): Promise<void> {
  const benDoc = await getDoc(doc(db, COL, id));
  if (!benDoc.exists()) throw new Error('당사자 문서를 찾을 수 없습니다.');

  const parsed = BeneficiarySchema.safeParse({ id: benDoc.id, ...benDoc.data() });
  const history = parsed.success ? (parsed.data.history ?? []) : [];
  const remaining = history.filter(h => h.appliedYearMonth !== appliedYearMonth);

  if (remaining.length === history.length) {
    throw new Error('삭제할 변경 이력을 찾을 수 없습니다.');
  }
  if (remaining.length === 0) {
    throw new Error('변경 이력은 최소 1건이 남아 있어야 합니다.');
  }

  const orgId = benDoc.data().orgId ?? '';
  const { writeBatch } = await import('firebase/firestore');
  const batch = writeBatch(db);
  batch.update(doc(db, COL, id), {
    history: sortHistoryDesc(remaining),
    updatedAt: serverTimestamp(),
  });
  if (orgId) {
    batch.delete(doc(db, `${COL}/${id}/hourHistories`, appliedYearMonth));
  }
  await batch.commit();

  localCache.invalidatePrefix(`${COL}_`);
}

/**
 * 이용자 하드 삭제.
 *
 * 활동기록 등 참조가 남아 있으면 삭제하지 않고 던진다 — 이 함수는 이용자 문서와
 * `hourHistories` 만 지우므로, 참조가 있는 상태로 지우면 주인 없는 문서가 남는다.
 * 판정과 사유 문구는 {@link assertBeneficiaryDeletable} 에 있다.
 *
 * 검사를 화면이 아니라 **저장 계층**에 두는 이유는 `terminationGuard` 와 같다 — 화면마다
 * 흩뿌리면 일괄 처리 같은 우회로가 반드시 남는다.
 *
 * 내용이 없는 껍데기 문서(반 배정·계획틀을 해제하면 남는 빈 반매칭·월별활동)는 삭제를 막지
 * 않고 **이용자와 같은 배치로 함께 지운다** — 남겨 두면 그대로 고아가 된다.
 */
export async function deleteBeneficiary(orgId: string, id: string, name: string): Promise<void> {
  const disposableRefs = await assertBeneficiaryDeletable(orgId, id, name);

  // 서브컬렉션 hourHistories 데이터 일괄 삭제 후 부모 삭제
  const subColRef = collection(db, `${COL}/${id}/hourHistories`);
  const snapshot = await getDocs(subColRef);
  const { writeBatch } = await import('firebase/firestore');
  const batch = writeBatch(db);
  snapshot.docs.forEach(doc => {
    batch.delete(doc.ref);
  });
  disposableRefs.forEach(ref => {
    batch.delete(doc(db, ref.col, ref.id));
  });
  batch.delete(doc(db, COL, id));
  await batch.commit();
  localCache.invalidatePrefix(`${COL}_`);
  // 함께 지운 컬렉션의 캐시도 무효화한다 — 남겨 두면 방금 지운 문서를 다른 화면이 계속 그린다.
  new Set(disposableRefs.map(r => r.col)).forEach(col => localCache.invalidatePrefix(`${col}_${orgId}`));
}
