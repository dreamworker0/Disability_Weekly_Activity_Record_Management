import {
  collection,
  deleteField,
  doc,
  getDocs,
  setDoc,
  query,
  where,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import type {
  BeneficiaryMonthlyActivity,
  BeneficiaryMonthlyActivityFormData,
} from '../../types/beneficiaryMonthlyActivity';
import { BeneficiaryMonthlyActivitySchema } from '../../types/beneficiaryMonthlyActivity';
import { logger } from '../logger';
import { createDocParser } from './parseDoc';

const COL = 'beneficiaryMonthlyActivities';

// Timestamp→ISO 변환 및 필드별 폴백은 BeneficiaryMonthlyActivitySchema 가 담당한다.
const fromDoc = createDocParser(BeneficiaryMonthlyActivitySchema, 'BeneficiaryMonthlyActivity');

/**
 * 특정 당사자의 특정 월 활동 데이터를 조회합니다.
 * 없으면 null을 반환합니다.
 */
export async function getBeneficiaryMonthlyActivity(
  orgId: string,
  beneficiaryId: string,
  yearMonth: string
): Promise<BeneficiaryMonthlyActivity | null> {
  try {
    const q = query(
      collection(db, COL),
      where('orgId', '==', orgId),
      where('beneficiaryId', '==', beneficiaryId),
      where('yearMonth', '==', yearMonth)
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const d = snap.docs[0];
    return fromDoc(d.id, d.data() as Record<string, unknown>);
  } catch (err) {
    logger.error('[beneficiaryMonthlyActivities] getBeneficiaryMonthlyActivity error', err);
    return null;
  }
}

/**
 * 특정 월의 모든 활동 데이터를 조회합니다.
 */
export async function getBeneficiaryMonthlyActivitiesByMonth(
  orgId: string,
  yearMonth: string
): Promise<BeneficiaryMonthlyActivity[]> {
  try {
    const q = query(
      collection(db, COL),
      where('orgId', '==', orgId),
      where('yearMonth', '==', yearMonth)
    );
    const snap = await getDocs(q);
    return snap.docs.map(d => fromDoc(d.id, d.data() as Record<string, unknown>));
  } catch (err) {
    logger.error('[beneficiaryMonthlyActivities] getBeneficiaryMonthlyActivitiesByMonth error', err);
    return [];
  }
}

/**
 * 특정 당사자의 모든 월별 활동 데이터를 조회합니다 (월 무관, 전체 이력).
 * 시비 적용 타임라인 등 당사자 단위 조회에 사용합니다.
 */
export async function getBeneficiaryMonthlyActivitiesByBeneficiary(
  orgId: string,
  beneficiaryId: string
): Promise<BeneficiaryMonthlyActivity[]> {
  try {
    const q = query(
      collection(db, COL),
      where('orgId', '==', orgId),
      where('beneficiaryId', '==', beneficiaryId)
    );
    const snap = await getDocs(q);
    return snap.docs.map(d => fromDoc(d.id, d.data() as Record<string, unknown>));
  } catch (err) {
    logger.error('[beneficiaryMonthlyActivities] getBeneficiaryMonthlyActivitiesByBeneficiary error', err);
    return [];
  }
}

/**
 * 당사자의 월별 활동 데이터를 생성하거나 덮어씁니다 (upsert).
 * 문서 ID는 `{orgId}_{beneficiaryId}_{yearMonth}` 형식으로 결정론적으로 생성합니다.
 */
export async function upsertBeneficiaryMonthlyActivity(
  orgId: string,
  beneficiaryId: string,
  yearMonth: string,
  data: BeneficiaryMonthlyActivityFormData
): Promise<void> {
  const docId = `${orgId}_${beneficiaryId}_${yearMonth}`;
  const ref = doc(db, COL, docId);

  // undefined 필드 제거 후 저장
  const cleanData: Record<string, unknown> = {
    orgId,
    beneficiaryId,
    yearMonth,
    updatedAt: serverTimestamp(),
  };

  if (data.dailyPlanTemplateId !== undefined && data.dailyPlanTemplateId !== '') {
    cleanData.dailyPlanTemplateId = data.dailyPlanTemplateId;
  }
  if (data.note !== undefined) {
    cleanData.note = data.note;
  }
  if (data.reducedHoursReason !== undefined) {
    cleanData.reducedHoursReason = data.reducedHoursReason;
  }
  // boolean은 false도 저장 (명시적으로 항상 저장)
  cleanData.cityHoursEnabled = data.cityHoursEnabled ?? false;

  await setDoc(ref, cleanData, { merge: true });
}

/** writeBatch 상한(500)보다 낮게 잡은 청크 크기 */
const TEMPLATE_BATCH_CHUNK = 400;

/**
 * 여러 당사자의 '하루 계획틀 배정'만 일괄 저장합니다 (반별 매칭 화면의 저장 버튼용).
 *
 * - merge 저장이므로 특이사항·시비 등 같은 문서의 다른 필드는 건드리지 않는다.
 * - `dailyPlanTemplateId`가 빈 문자열이면 `deleteField()`로 필드를 제거해 '미지정'으로
 *   되돌린다. merge 저장은 빈 값을 무시하므로, 삭제를 명시하지 않으면 해제가 되지 않는다.
 */
export async function saveDailyPlanTemplateAssignments(
  orgId: string,
  yearMonth: string,
  entries: { beneficiaryId: string; dailyPlanTemplateId: string }[]
): Promise<void> {
  if (entries.length === 0) return;

  for (let i = 0; i < entries.length; i += TEMPLATE_BATCH_CHUNK) {
    const batch = writeBatch(db);
    entries.slice(i, i + TEMPLATE_BATCH_CHUNK).forEach(({ beneficiaryId, dailyPlanTemplateId }) => {
      const ref = doc(db, COL, `${orgId}_${beneficiaryId}_${yearMonth}`);
      batch.set(
        ref,
        {
          orgId,
          beneficiaryId,
          yearMonth,
          dailyPlanTemplateId: dailyPlanTemplateId || deleteField(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    });
    await batch.commit();
  }
}
