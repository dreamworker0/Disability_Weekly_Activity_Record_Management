/**
 * 활동계획(activityPlans) 문서의 "주인" 판정 (순수 함수).
 *
 * activityPlans 는 두 모델이 섞여 있다 (ADR-0002):
 *  - **이용자 단위 문서** — `beneficiaryId`(1:1·반 fan-out 저장) 또는 구버전 `clientId` 로 주인이 명시된다.
 *    반 일정을 저장해도 구성원 각각에게 문서가 하나씩 생기며, `group` 도 함께 들어 있다.
 *  - **레거시 반 공통 문서** — 주인 필드가 없고 `group` 만 있다. 그 반 전원의 계획으로 본다.
 *
 * 주의: 주인 필드가 있는 문서에까지 `group` 폴백을 적용하면 **같은 반 다른 이용자의 계획이 섞인다.**
 * 반 구성원들의 하루 계획틀이 서로 다르면 남의 시간대까지 따라 들어오므로(업로드 양식 유령 슬롯),
 * 개인 단위로 계획을 읽는 곳은 반드시 이 헬퍼를 쓴다. 반 단위 화면(반 일정 편집·달력의 반 요약 등)은
 * 지금처럼 `group` 으로 직접 필터하는 것이 맞다.
 */
import type { ActivityPlan } from '../types/activityPlan';

/** 주인 판정에 필요한 최소 형태 (ActivityPlan / ActivityPlanFormData 겸용) */
export type PlanOwnershipFields = Pick<ActivityPlan, 'beneficiaryId' | 'clientId' | 'group'>;

/** 문서에 명시된 주인 이용자 ID (없으면 null = 레거시 반 공통 문서) */
export function planOwnerId(plan: PlanOwnershipFields): string | null {
  return plan.beneficiaryId || plan.clientId || null;
}

/** 주인 필드가 없는 레거시 반 공통 문서인가 */
export function isLegacyGroupPlan(plan: PlanOwnershipFields): boolean {
  return !plan.beneficiaryId && !plan.clientId;
}

/** 이 계획이 특정 이용자를 주인으로 명시한 문서인가 (group 폴백 없음) */
export function isPlanOwnedBy(plan: PlanOwnershipFields, beneficiaryId: string): boolean {
  if (!beneficiaryId) return false;
  return plan.beneficiaryId === beneficiaryId || plan.clientId === beneficiaryId;
}

/** 이 계획이 특정 반의 레거시 반 공통 문서인가 */
export function isLegacyGroupPlanOf(plan: PlanOwnershipFields, group: string | null | undefined): boolean {
  return !!group && plan.group === group && isLegacyGroupPlan(plan);
}

/**
 * 이 계획을 그 이용자의 계획으로 볼 수 있는가.
 * 주인이 명시된 문서는 ID로만 판정하고, 주인이 없는 레거시 문서만 반편성(group)으로 폴백한다.
 */
export function isPlanForBeneficiary(
  plan: PlanOwnershipFields,
  beneficiaryId: string,
  group: string | null | undefined,
): boolean {
  return isPlanOwnedBy(plan, beneficiaryId) || isLegacyGroupPlanOf(plan, group);
}
