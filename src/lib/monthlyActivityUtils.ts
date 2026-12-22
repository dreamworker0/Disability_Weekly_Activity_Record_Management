import type { BeneficiaryMonthlyActivity } from '../types/beneficiaryMonthlyActivity';

/**
 * 이 월별활동 문서에 **실제로 입력된 정보가 담겨 있는가.**
 *
 * `beneficiaryMonthlyActivities` 문서는 사용자가 무언가를 적어야만 생기는 게 아니다.
 * 두 경로가 내용 없는 껍데기를 만든다:
 *  - 반별 매칭의 '하루 계획틀' 해제 — `saveDailyPlanTemplateAssignments` 가 `deleteField()` 로
 *    필드만 떨구므로, 계획틀을 지정했다 해제하면 식별 필드만 남은 문서가 그대로 남는다.
 *  - 당사자 수정 패널 저장 — `upsertBeneficiaryMonthlyActivity` 는 아무것도 입력하지 않아도
 *    `cityHoursEnabled: false` 와 빈 문자열들을 함께 쓴다.
 *
 * 그 껍데기가 이용자 삭제 가드에 "월별 활동 1건"으로 잡혀, **월별 활동 기록을 한 번도 작성한
 * 적 없는 종결 이용자를 지울 수 없는** 문제가 있었다(조보기1·조예시 제보).
 *
 * 계획틀·특이사항·축소사유·시비 중 하나라도 있으면 사람이 남긴 정보이므로 삭제를 막는다.
 * 식별 필드(orgId·beneficiaryId·yearMonth)와 `updatedAt` 은 내용이 아니므로 세지 않고,
 * `cityHoursEnabled: false` 는 기본값이라 "적용 안 함"과 구분되지 않으므로 내용으로 보지 않는다.
 */
export function isMeaningfulMonthlyActivity(
  a: Pick<
    BeneficiaryMonthlyActivity,
    'dailyPlanTemplateId' | 'note' | 'reducedHoursReason' | 'cityHoursEnabled'
  >,
): boolean {
  return (
    !!a.dailyPlanTemplateId ||
    !!a.note?.trim() ||
    !!a.reducedHoursReason?.trim() ||
    a.cityHoursEnabled === true
  );
}
