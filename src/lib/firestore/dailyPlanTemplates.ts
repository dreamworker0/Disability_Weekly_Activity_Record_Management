/**
 * Firestore — 하루 계획틀 (dailyPlanTemplates) 서브컬렉션 관련 함수
 * 경로: organizations/{orgId}/dailyPlanTemplates/{templateId}
 */
import {
  collection, doc, getDocs, addDoc, updateDoc, deleteDoc, deleteField,
  serverTimestamp, orderBy, query,
} from 'firebase/firestore';
import { z } from 'zod';
import { db } from '../firebase';
import type { DailyPlanTemplate, DailyPlanTemplateFormData, SlotsByWeekday } from '../../types/dailyPlanTemplate';
import { WEEKDAY_ORDER, DailyPlanTemplateSlotSchema } from '../../types/dailyPlanTemplate';
import { dateStringOrTimestamp } from '../../schemas/common';
import { localCache } from '../localCache';
import { clearDailyPlanTemplateLinks } from './beneficiaryMonthlyActivities';

function subCol(orgId: string) {
  return collection(db, 'organizations', orgId, 'dailyPlanTemplates');
}

// fromDoc 안전 파싱용 스키마 조각 — as 캐스팅 대신 Zod 로 검증/변환한다.
const slotsArraySchema = z.array(DailyPlanTemplateSlotSchema).catch([]);
const labelSchema = z.string().catch('기본형');
const dateSchema = dateStringOrTimestamp.catch('');

/** 빈 배열 키는 제거. undefined도 저장하지 않도록 정리한다. */
function pruneSlotsByWeekday(map: SlotsByWeekday | undefined): SlotsByWeekday | undefined {
  if (!map) return undefined;
  const cleaned: SlotsByWeekday = {};
  let hasAny = false;
  for (const w of WEEKDAY_ORDER) {
    const arr = map[w];
    if (Array.isArray(arr) && arr.length > 0) {
      cleaned[w] = arr;
      hasAny = true;
    }
  }
  return hasAny ? cleaned : undefined;
}

function fromDoc(id: string, orgId: string, data: Record<string, unknown>): DailyPlanTemplate {
  // slotsByWeekday: 요일별 배열을 각각 Zod 로 검증한 뒤 prune
  let byWeekday: SlotsByWeekday | undefined;
  const raw = data.slotsByWeekday;
  if (raw && typeof raw === 'object') {
    const acc: SlotsByWeekday = {};
    const rawMap = raw as Record<number, unknown>;
    for (const w of WEEKDAY_ORDER) {
      if (rawMap[w] !== undefined) acc[w] = slotsArraySchema.parse(rawMap[w]);
    }
    byWeekday = acc;
  }

  return {
    id,
    orgId,
    label: labelSchema.parse(data.label),
    slots: slotsArraySchema.parse(data.slots),
    slotsByWeekday: pruneSlotsByWeekday(byWeekday),
    createdAt: dateSchema.parse(data.createdAt),
    updatedAt: dateSchema.parse(data.updatedAt),
  };
}

/** 기관의 모든 하루 계획틀 조회 (계획틀명 가나다순 정렬, 동명은 생성순) */
export async function getDailyPlanTemplates(orgId: string): Promise<DailyPlanTemplate[]> {
  const cacheKey = `dailyPlanTemplates_${orgId}`;
  return localCache.getOrFetch(cacheKey, async () => {
    const q = query(subCol(orgId), orderBy('createdAt', 'asc'));
    const snap = await getDocs(q);
    // Firestore는 생성순으로 읽고, 화면·드롭다운에서 찾기 쉽도록 이름 가나다순으로 재정렬한다.
    return snap.docs
      .map(d => fromDoc(d.id, orgId, d.data()))
      .sort((a, b) => a.label.localeCompare(b.label, 'ko'));
  }, 60000);
}

/** 하루 계획틀 추가 */
export async function addDailyPlanTemplate(
  orgId: string,
  data: DailyPlanTemplateFormData,
): Promise<string> {
  const cleaned = pruneSlotsByWeekday(data.slotsByWeekday);
  const payload: Record<string, unknown> = {
    label: data.label,
    slots: data.slots,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleaned) payload.slotsByWeekday = cleaned;
  const ref = await addDoc(subCol(orgId), payload);
  localCache.invalidatePrefix(`dailyPlanTemplates_${orgId}`);
  return ref.id;
}

/** 하루 계획틀 수정 */
export async function updateDailyPlanTemplate(
  orgId: string,
  templateId: string,
  data: Partial<DailyPlanTemplateFormData>,
): Promise<void> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (data.label !== undefined) payload.label = data.label;
  if (data.slots !== undefined) payload.slots = data.slots;
  // slotsByWeekday가 명시적으로 전달된 경우에만 처리.
  // undefined로 들어오면 무시(부분 업데이트), null이거나 빈 객체로 들어오면 필드 삭제.
  if ('slotsByWeekday' in data) {
    const cleaned = pruneSlotsByWeekday(data.slotsByWeekday ?? undefined);
    payload.slotsByWeekday = cleaned ?? deleteField();
  }
  await updateDoc(doc(subCol(orgId), templateId), payload);
  localCache.invalidatePrefix(`dailyPlanTemplates_${orgId}`);
}

/**
 * 하루 계획틀 삭제. 이 계획틀을 가리키던 월별활동 링크를 **먼저 끊고** 지운다.
 * 끊은 링크 수를 돌려준다(호출 측이 사용자에게 알릴 수 있게).
 *
 * ## 순서가 중요하다 — 링크 해제가 먼저다
 * 계획틀부터 지우고 링크 해제가 실패하면, 없는 계획틀을 가리키는 참조가 남는다(고아).
 * 반대로 링크를 먼저 끊고 삭제가 실패하면 계획틀은 그대로 남아 다시 연결하면 된다.
 * 되돌릴 수 있는 쪽으로 실패하게 만든다.
 *
 * ## 왜 여기서 하나
 * 예전에는 화면의 확인 문구만 "연결이 해제됩니다" 라고 약속하고 실제 해제는 아무도 하지
 * 않았다. 문구를 고치는 대신 **저장 계층이 약속을 지키게** 한다 — 화면에만 두면 다른 삭제
 * 경로가 생겼을 때 같은 구멍이 다시 열린다(ADR-0013 과 같은 이유).
 */
export async function deleteDailyPlanTemplate(
  orgId: string,
  templateId: string,
): Promise<number> {
  const clearedLinks = await clearDailyPlanTemplateLinks(orgId, templateId);
  await deleteDoc(doc(subCol(orgId), templateId));
  localCache.invalidatePrefix(`dailyPlanTemplates_${orgId}`);
  return clearedLinks;
}
