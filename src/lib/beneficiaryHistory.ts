import type { Beneficiary, BeneficiaryHistory } from '../types/beneficiary';
import { getTerminationYearMonth } from './beneficiaryUtils';

/**
 * 당사자 변경 이력(`history`)을 **쓰는** 규칙. 읽는 쪽은 `beneficiaryUtils.getBeneficiaryHoursForMonth`.
 *
 * 조회는 "그 달 이하의 이력이 없으면 문서의 현재 값"으로 폴백한다. 그래서 이력 없이 등록된
 * 당사자의 배정시간을 바꾸면서 새 달 이력만 남기면, 그 이전 달이 전부 **바뀐 뒤의 값**으로
 * 다시 계산된다(기록지·시비 정산·통계). 일괄 등록이 이력을 저장하지 않아 실제로 이력 없는
 * 당사자가 많다(2026-12 기준 155명 중 102명). 이력을 추가하는 경로는 반드시
 * {@link appendBeneficiaryHistory} 를 거친다.
 */

export const INITIAL_HISTORY_REASON = '최초 시스템 등록';
export const BASELINE_HISTORY_REASON = '변경 전 배정 정보 (자동 보존)';

/** 날짜 문자열에서 연월(YYYY-MM)을 뽑는다. 엑셀에서 붙여넣은 `2026-3-5` 도 받아들이고, 깨진 값은 null. */
function toYearMonth(date: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{1,2})(?!\d)/.exec(date ?? '');
  if (!m) return null;
  const month = Number(m[2]);
  return month >= 1 && month <= 12 ? `${m[1]}-${String(month).padStart(2, '0')}` : null;
}

function previousYearMonth(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map(Number);
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
}

type PolicyFields = Pick<Beneficiary, 'allottedHours' | 'cityHours' | 'cityGroupType' | 'isActive'>;

/** 신규 등록 시 남기는 첫 이력. 적용 연월은 등록월이고, 등록일자가 없거나 깨졌으면 `currentYM`. */
export function createInitialHistory(
  data: PolicyFields & Pick<Beneficiary, 'registrationDate'>,
  currentYM: string,
): BeneficiaryHistory[] {
  return [{
    appliedYearMonth: toYearMonth(data.registrationDate) ?? currentYM,
    allottedHours: data.allottedHours,
    cityHours: data.cityHours || null,
    // 최초 등록 이력에도 그룹형태를 남긴다. 예전에는 이 항목이 빠져 있어서, 시비를
    // 신청한 채 등록된 당사자가 그룹형태 없는 이력 하나만 갖게 됐다(2026-06).
    cityGroupType: data.cityHours ? (data.cityGroupType || null) : null,
    isActive: data.isActive,
    updatedAt: new Date().toISOString(),
    reason: INITIAL_HISTORY_REASON,
  }];
}

/**
 * 이력 1건을 추가한다(같은 적용 월은 교체). 이용 시작월을 덮는 이력이 없으면 **변경 전 값**을
 * 시작월 이력으로 함께 남겨, 지난달 계산이 새 값으로 바뀌지 않게 한다.
 *
 * @param original 저장 전 당사자 — 반드시 바뀌기 전 값이어야 한다
 * @param item 이번 변경으로 추가할 이력
 * @param nextRegistrationDate 같은 저장에서 등록일자도 바꾼다면 그 새 값
 */
export function appendBeneficiaryHistory(
  original: Beneficiary,
  item: BeneficiaryHistory,
  nextRegistrationDate?: string,
): BeneficiaryHistory[] {
  const existing = original.history ?? [];
  const next = [
    ...existing.filter(h => h.appliedYearMonth !== item.appliedYearMonth),
    item,
  ];

  // 기록지·반별 매칭은 등록월 이전 달을 보여주지 않으므로 등록월부터만 덮으면 된다.
  // 등록일자가 없던 당사자는 모든 달이 보이므로, 문서 생성월과 이번 적용 월의 직전 달까지 덮는다.
  const registeredYM = toYearMonth(original.registrationDate);
  const startYM = [
    registeredYM,
    toYearMonth(nextRegistrationDate),
    ...(registeredYM ? [] : [toYearMonth(original.createdAt), previousYearMonth(item.appliedYearMonth)]),
  ].filter((m): m is string => m !== null).sort()[0];

  const isCovered = [...existing, item].some(
    h => h.appliedYearMonth && h.appliedYearMonth <= startYM,
  );
  if (isCovered) return next;

  const baseline: BeneficiaryHistory = {
    appliedYearMonth: startYM,
    allottedHours: original.allottedHours,
    cityHours: original.cityHours ?? null,
    // 시비 미신청이었으면 null 로 확정한다. 키를 빼면 조회가 문서의 **새** 그룹형태를 가져와
    // 지난달이 시비 정산표에 나타난다. 시비는 있는데 그룹형태만 빠진 옛 데이터는 "기록되지
    // 않음"이므로 키를 빼서, 나중에 지정한 값을 이어받게 둔다(resolveCityGroupType).
    ...(original.cityGroupType || !original.cityHours
      ? { cityGroupType: original.cityGroupType || null }
      : {}),
    // 종결된 당사자라도 종결월까지는 이용 중이었다(이용 재개 때 과거가 종결로 남지 않게).
    isActive: original.isActive || startYM <= (getTerminationYearMonth(original) ?? ''),
    updatedAt: new Date().toISOString(),
    reason: BASELINE_HISTORY_REASON,
  };
  return [baseline, ...next];
}
