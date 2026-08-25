import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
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
import { isMeaningfulMonthlyActivity } from '../monthlyActivityUtils';

const COL = 'beneficiaryMonthlyActivities';

// Timestamp→ISO 변환 및 필드별 폴백은 BeneficiaryMonthlyActivitySchema 가 담당한다.
const fromDoc = createDocParser(BeneficiaryMonthlyActivitySchema, 'BeneficiaryMonthlyActivity');

/**
 * 이 컬렉션은 **내용 없는 문서를 남기지 않는다.**
 *
 * 계획틀·특이사항·축소사유·시비 중 아무것도 없는 문서는 아무 화면에도 그려지지 않는 껍데기인데,
 * 이용자 삭제 가드에는 "월별 활동 N건"으로 잡혀 삭제를 막았다(ADR-0013 §8 — 월별 활동을 쓴 적
 * 없는 종결 이용자를 지울 수 없던 문제). 가드 쪽에서 껍데기를 걸러내도록 고쳤지만, 애초에
 * 만들지 않는 편이 낫다 — 걸러야 할 쓰레기가 매달 쌓이지 않고, 문서 존재 여부가 곧 내용 유무가 된다.
 *
 * 그래서 쓰기 함수들은 두 가지를 지킨다:
 *  1. 저장 결과가 내용 없는 문서라면 **만들지 않는다.**
 *  2. 기존 문서가 이번 저장으로 내용이 없어지면 **문서째 지운다**(필드만 비워 두지 않는다).
 *
 * 문서 존재 여부를 의미로 쓰는 코드는 없다 — 읽는 쪽은 모두 `?.필드 ?? 기본값` 이라
 * '문서 없음'과 '내용 없는 문서'가 같은 결과를 낸다. (반대로 `classMatchings` 의 빈 문서는
 * "이 달은 미배정"이라는 기록이라 지우면 안 된다 — ADR-0013 §7)
 */

/** 저장 후 문서에 남을 내용 — merge 저장이므로 이번 입력과 기존 값을 겹쳐 본다. */
type MonthlyActivityContent = Pick<
  BeneficiaryMonthlyActivity,
  'dailyPlanTemplateId' | 'note' | 'reducedHoursReason' | 'cityHoursEnabled'
>;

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
 *
 * 내용이 하나도 없게 되는 저장은 문서를 만들지 않고, 기존 문서가 있으면 지웁니다
 * (모듈 상단 '내용 없는 문서를 남기지 않는다' 참고). 당사자 수정 패널을 열었다 그냥 저장하는
 * 것만으로 껍데기가 생기던 경로다.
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

  // 이번 입력만으로 내용이 있으면 기존 문서를 볼 필요가 없다 — 읽기 1회를 아낀다.
  const written: MonthlyActivityContent = {
    dailyPlanTemplateId: cleanData.dailyPlanTemplateId as string | undefined,
    note: data.note,
    reducedHoursReason: data.reducedHoursReason,
    cityHoursEnabled: cleanData.cityHoursEnabled as boolean,
  };
  if (isMeaningfulMonthlyActivity(written)) {
    await setDoc(ref, cleanData, { merge: true });
    return;
  }

  // 이번 입력에는 내용이 없다. merge 저장이므로 **기존 값이 살아남는지**를 보고 판정한다
  // (계획틀은 이 패널에서 건드리지 않으므로 undefined 로 넘어와 그대로 보존된다).
  const snap = await getDoc(ref);
  if (!snap.exists()) return;   // 빈 문서를 새로 만들지 않는다

  const existing = fromDoc(snap.id, snap.data() as Record<string, unknown>);
  const merged: MonthlyActivityContent = {
    dailyPlanTemplateId: written.dailyPlanTemplateId ?? existing.dailyPlanTemplateId,
    note: data.note ?? existing.note,
    reducedHoursReason: data.reducedHoursReason ?? existing.reducedHoursReason,
    cityHoursEnabled: written.cityHoursEnabled,
  };
  if (isMeaningfulMonthlyActivity(merged)) {
    await setDoc(ref, cleanData, { merge: true });
    return;
  }

  // 남는 내용이 없다 — 필드만 비워 껍데기로 두지 않고 문서째 지운다.
  await deleteDoc(ref);
}

/** writeBatch 상한(500)보다 낮게 잡은 청크 크기 */
const TEMPLATE_BATCH_CHUNK = 400;

/** 배치에 담을 쓰기 한 건 — 계획틀 배정 저장이 만들어 내는 두 종류. */
type TemplateWrite =
  | { kind: 'set'; ref: ReturnType<typeof doc>; beneficiaryId: string; dailyPlanTemplateId: string | ReturnType<typeof deleteField> }
  | { kind: 'delete'; ref: ReturnType<typeof doc> };

/**
 * 여러 당사자의 '하루 계획틀 배정'만 일괄 저장합니다 (반별 매칭 화면의 저장 버튼용).
 *
 * - merge 저장이므로 특이사항·시비 등 같은 문서의 다른 필드는 건드리지 않는다.
 * - `dailyPlanTemplateId`가 빈 문자열이면 **해제**다. 해제하면 계획틀 말고는 아무 내용도 남지
 *   않는 경우가 대부분이라(문서가 계획틀 때문에 생겼으니까), 그때는 필드만 비우지 않고 문서째
 *   지운다 — 남겨 두면 이용자 삭제를 막는 껍데기가 된다(모듈 상단 참고). 남는 내용이 있으면
 *   `deleteField()` 로 필드만 제거한다(merge 저장은 빈 값을 무시하므로 명시해야 해제된다).
 * - 애초에 문서가 없는 사람의 해제는 **아무것도 쓰지 않는다** — 빈 문서를 새로 만들 이유가 없다.
 *
 * 해제 건에 대해서만 문서를 읽는다. 해제는 지정보다 훨씬 드물고(대개 0~몇 건), 읽지 않고는
 * "지워도 되는 껍데기인지"를 알 수 없다.
 */
export async function saveDailyPlanTemplateAssignments(
  orgId: string,
  yearMonth: string,
  entries: { beneficiaryId: string; dailyPlanTemplateId: string }[]
): Promise<void> {
  if (entries.length === 0) return;

  const refOf = (beneficiaryId: string) => doc(db, COL, `${orgId}_${beneficiaryId}_${yearMonth}`);

  const writes: TemplateWrite[] = entries
    .filter(e => e.dailyPlanTemplateId)
    .map(e => ({
      kind: 'set' as const,
      ref: refOf(e.beneficiaryId),
      beneficiaryId: e.beneficiaryId,
      dailyPlanTemplateId: e.dailyPlanTemplateId,
    }));

  const cleared = entries.filter(e => !e.dailyPlanTemplateId);
  if (cleared.length > 0) {
    const snaps = await Promise.all(cleared.map(e => getDoc(refOf(e.beneficiaryId))));
    snaps.forEach((snap, i) => {
      if (!snap.exists()) return;   // 만들지 않는다
      const { beneficiaryId } = cleared[i];
      const current = fromDoc(snap.id, snap.data() as Record<string, unknown>);
      const remaining: MonthlyActivityContent = { ...current, dailyPlanTemplateId: undefined };
      writes.push(
        isMeaningfulMonthlyActivity(remaining)
          ? { kind: 'set', ref: snap.ref, beneficiaryId, dailyPlanTemplateId: deleteField() }
          : { kind: 'delete', ref: snap.ref }
      );
    });
  }

  for (let i = 0; i < writes.length; i += TEMPLATE_BATCH_CHUNK) {
    const batch = writeBatch(db);
    writes.slice(i, i + TEMPLATE_BATCH_CHUNK).forEach(w => {
      if (w.kind === 'delete') {
        batch.delete(w.ref);
        return;
      }
      batch.set(
        w.ref,
        {
          orgId,
          beneficiaryId: w.beneficiaryId,
          yearMonth,
          dailyPlanTemplateId: w.dailyPlanTemplateId,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    });
    await batch.commit();
  }
}

/**
 * 특정 계획틀을 가리키는 월별활동 문서의 링크를 **전 기간** 끊는다. 끊은 건수를 돌려준다.
 *
 * 계획틀 삭제 전에 부른다. 예전에는 삭제 확인 문구가 "삭제하면 해당 이용자의 연결이
 * 해제됩니다" 라고 약속해 놓고 실제로는 아무것도 끊지 않아서, `dailyPlanTemplateId` 가
 * 사라진 계획틀을 계속 가리켰다. 문구가 사실이 되게 만든다.
 *
 * **전 기간**인 점이 중요하다. 화면의 사용 현황(usageMap)은 이번 달만 세므로 지난달에만
 * 쓰인 계획틀은 "0명"으로 보인다. 그 상태로 지우면 경고 한 번 없이 지난달 문서에 끊어진
 * 참조가 남는다. 그래서 집계는 화면이 하더라도, 실제 정리는 월 조건 없이 한다.
 *
 * 문서를 지우지 않고 **필드만** 비운다 — 월별활동에는 계획틀 외의 정보도 들어 있다.
 * `deleteField()` 로 필드를 떨구는 이 방식은 rules 가 상정한 경로다
 * (`templateOnlyUpdate()` 가 `dailyPlanTemplateId`·`updatedAt` 만 허용한다).
 */
export async function clearDailyPlanTemplateLinks(orgId: string, templateId: string): Promise<number> {
  const snap = await getDocs(
    query(collection(db, COL), where('orgId', '==', orgId), where('dailyPlanTemplateId', '==', templateId))
  );
  if (snap.empty) return 0;

  for (let i = 0; i < snap.docs.length; i += TEMPLATE_BATCH_CHUNK) {
    const batch = writeBatch(db);
    snap.docs.slice(i, i + TEMPLATE_BATCH_CHUNK).forEach(d => {
      batch.update(d.ref, { dailyPlanTemplateId: deleteField(), updatedAt: serverTimestamp() });
    });
    await batch.commit();
  }

  return snap.size;
}
