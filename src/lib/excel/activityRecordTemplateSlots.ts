/**
 * 활동기록 업로드 양식의 이용자별 슬롯 결정 로직 (순수 함수)
 *
 * 행 생성 기준 (우선순위):
 *  0. 반(그룹) 필터가 지정되면 그 날짜가 속한 달의 반편성 기준으로 대상 여부를 먼저 판단
 *  1. 그 이용자의 해당 월 하루틀(월간활동에 연결된 계획틀, 없으면 기관 기본틀) 슬롯
 *  2. 그날 활동계획(본인 계획 + 레거시 반 공통 계획)이 있으면 프로그램명을 미리 채우고,
 *     하루틀에 없는 계획 슬롯(삽입 일정 등)은 행으로 추가.
 *     계획의 주인 판정은 activityPlanOwnership 에 위임한다 — 반 일정도 구성원별 문서로
 *     저장되므로 group 만으로 매칭하면 같은 반 다른 이용자의 슬롯이 섞인다.
 *  3. 하루틀·계획이 모두 없으면 null 반환 → 호출 측 기본 시간대로 폴백
 */
import { getSlotsForDate } from '../../types/dailyPlanTemplate';
import { isLegacyGroupPlanOf, isPlanOwnedBy } from '../activityPlanOwnership';
import type { DailyPlanTemplate, DailyPlanTemplateSlot } from '../../types/dailyPlanTemplate';
import type { ActivityPlan } from '../../types/activityPlan';
import type { ClassMatching } from '../../types/classMatching';
import type { BeneficiaryMonthlyActivity } from '../../types/beneficiaryMonthlyActivity';
import type { TemplateSlotRow } from './activityRecord';

/** 표준 슬롯 표시 순서 (하루틀에 없는 계획 슬롯 정렬용) */
const DEFAULT_SLOT_ORDER = ['오전송영', '오전', '점심', '오후1', '오후2', '오후송영'];

/** 'YYYY-MM' 한 달치의 슬롯 결정 원천 데이터 */
export interface MonthSlotData {
  plans: ActivityPlan[];
  classMatchings: ClassMatching[];
  monthlyActivities: BeneficiaryMonthlyActivity[];
}

/**
 * 반(그룹) 필터. 반편성은 월별로 달라지므로 각 날짜가 속한 달의 반편성으로 판정한다.
 * 전체 포함일 때는 필터를 아예 넘기지 않는 것을 권한다(기존 동작과 동일).
 */
export interface SlotGroupFilter {
  /** 포함할 반 이름 목록 */
  groups: string[];
  /** 그 달에 반편성이 없는 이용자를 포함할지 */
  includeUnassigned: boolean;
}

export interface BuildSlotResolverOptions {
  /** 양식의 beneficiaries(이름 배열)와 같은 순서의 이용자 ID 목록 */
  beneficiaryIds: string[];
  /** 'YYYY-MM' → 그 달의 계획/반편성/월간활동 */
  monthData: Map<string, MonthSlotData>;
  /** 기관의 하루 계획틀 목록 */
  templates: DailyPlanTemplate[];
  /** 기관 기본 하루틀 (개인 하루틀이 없을 때 사용) */
  orgDefaultSlots?: DailyPlanTemplateSlot[];
  /** 지정하면 선택한 반의 이용자만 행을 생성한다 (미지정/null = 전체 포함) */
  groupFilter?: SlotGroupFilter | null;
}

const slotSortKey = (name: string) => {
  const i = DEFAULT_SLOT_ORDER.indexOf(name);
  return i === -1 ? DEFAULT_SLOT_ORDER.length : i;
};

/**
 * (이용자 인덱스, 'YYYY-MM-DD') → 그날 생성할 슬롯 행 목록을 돌려주는 resolver를 만든다.
 * null 반환은 "계획·하루틀 정보 없음 → 기본 시간대로 폴백"을 뜻한다.
 */
export function buildSlotResolver({
  beneficiaryIds,
  monthData,
  templates,
  orgDefaultSlots,
  groupFilter,
}: BuildSlotResolverOptions): (beneficiaryIndex: number, dateYMD: string) => TemplateSlotRow[] | null {
  const templatesById = new Map(templates.map(t => [t.id, t]));
  const allowedGroups = groupFilter ? new Set(groupFilter.groups) : null;

  // 월별 사전 인덱싱 (이용자→반, 이용자→하루틀, 날짜→계획)
  const indexed = new Map<string, {
    groupByClient: Map<string, string>;
    templateIdByClient: Map<string, string>;
    plansByDate: Map<string, ActivityPlan[]>;
  }>();
  for (const [ym, data] of monthData) {
    const groupByClient = new Map<string, string>();
    data.classMatchings.forEach(m => {
      if (m.beneficiaryId && m.group) groupByClient.set(m.beneficiaryId, m.group);
    });
    const templateIdByClient = new Map<string, string>();
    data.monthlyActivities.forEach(a => {
      if (a.beneficiaryId && a.dailyPlanTemplateId) templateIdByClient.set(a.beneficiaryId, a.dailyPlanTemplateId);
    });
    const plansByDate = new Map<string, ActivityPlan[]>();
    data.plans.forEach(p => {
      if (!p.date) return;
      const arr = plansByDate.get(p.date) || [];
      arr.push(p);
      plansByDate.set(p.date, arr);
    });
    indexed.set(ym, { groupByClient, templateIdByClient, plansByDate });
  }

  return (beneficiaryIndex, dateYMD) => {
    const benId = beneficiaryIds[beneficiaryIndex];
    const month = indexed.get(dateYMD.slice(0, 7));
    if (!benId) return null;
    // 반 필터가 있는데 그 달 데이터가 없으면 판정할 수 없다 → 행을 만들지 않는다
    // (필터 없을 때는 기존처럼 기본 시간대 폴백)
    if (!month) return groupFilter ? [] : null;

    const group = month.groupByClient.get(benId);

    // 0) 반(그룹) 필터 — 그 달 반편성 기준. 대상이 아니면 그날 행을 만들지 않는다.
    if (groupFilter && allowedGroups) {
      const included = group ? allowedGroups.has(group) : groupFilter.includeUnassigned;
      if (!included) return [];
    }

    // 1) 그날 활동계획 → 슬롯별 프로그램명.
    //    반 일정도 구성원별 문서로 저장되므로 반드시 주인(beneficiaryId/clientId)으로 판정한다 —
    //    group 만으로 매칭하면 같은 반 다른 이용자의 슬롯이 이 이용자 양식에 섞여 들어온다.
    //    우선순위는 기록지 표시(computeDailyRow)와 동일하게 '레거시 반 공통 → 이용자 단위'.
    const dayPlans = month.plansByDate.get(dateYMD) ?? [];
    const programBySlot = new Map<string, string>();
    const fillFrom = (plans: ActivityPlan[]) => plans.forEach(p => {
      if (!p.timeSlot) return;
      const program = (p.program || p.planTitle || '').trim();
      if (!programBySlot.get(p.timeSlot)) programBySlot.set(p.timeSlot, program);
    });
    fillFrom(dayPlans.filter(p => isLegacyGroupPlanOf(p, group)));
    fillFrom(dayPlans.filter(p => isPlanOwnedBy(p, benId)));

    // 2) 하루틀 슬롯 (개인 하루틀 → 기관 기본틀)
    const templateId = month.templateIdByClient.get(benId);
    const template = templateId ? templatesById.get(templateId) : undefined;
    const templateSlots = template ? getSlotsForDate(template, dateYMD) : (orgDefaultSlots ?? []);
    const slotNames = templateSlots.map(s => s.name).filter(Boolean);

    // 3) 둘 다 없으면 기본 시간대 폴백
    if (slotNames.length === 0 && programBySlot.size === 0) return null;

    const rows: TemplateSlotRow[] = slotNames.map(name => ({
      slot: name,
      program: programBySlot.get(name) || undefined,
    }));
    // 하루틀에 없는 계획 슬롯(삽입 일정 등)도 행으로 추가
    const extras = [...programBySlot.keys()].filter(s => !slotNames.includes(s));
    extras.sort((a, b) => slotSortKey(a) - slotSortKey(b) || a.localeCompare(b, 'ko'));
    extras.forEach(s => rows.push({ slot: s, program: programBySlot.get(s) || undefined }));
    return rows;
  };
}
