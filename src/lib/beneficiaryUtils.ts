import type { Beneficiary } from '../types/beneficiary';
import { toLocalDateStr } from './dateUtils';

export interface BeneficiaryHoursInfo {
  allottedHours: number;
  cityHours: number | null;
  /** 시비 그룹형태 이름 (이력 우선). 없으면 null. */
  cityGroupType: string | null;
  isActive: boolean;
}

/**
 * 특정 연월(YYYY-MM) 기준으로 당사자에게 유효했던 배정 시간 및 정책 정보를 구합니다.
 * 히스토리 배열(appliedYearMonth 기준)을 검색하여 해당 연월 이하의 가장 최신 이력을 반환합니다.
 * 매칭되는 이력이 없는 경우 당사자의 기본 값을 Fallback으로 사용합니다.
 *
 * @param beneficiary 당사자(이용자) 객체
 * @param yearMonth 조회 대상 연월 (예: "2026-05")
 */
export function getBeneficiaryHoursForMonth(
  beneficiary: Beneficiary,
  yearMonth: string
): BeneficiaryHoursInfo {
  const defaultInfo: BeneficiaryHoursInfo = {
    allottedHours: beneficiary.allottedHours,
    cityHours: beneficiary.cityHours ?? null,
    cityGroupType: beneficiary.cityGroupType ?? null,
    isActive: beneficiary.isActive,
  };

  if (!beneficiary.history || beneficiary.history.length === 0) {
    return defaultInfo;
  }

  // yearMonth (YYYY-MM) 이하인 이력들만 필터링
  const applicableHistory = beneficiary.history.filter(
    (h) => h.appliedYearMonth && h.appliedYearMonth <= yearMonth
  );

  if (applicableHistory.length === 0) {
    // 만약 해당 월 혹은 그 이전의 이력이 전혀 없다면, 기본 필드를 Fallback으로 반환합니다.
    return defaultInfo;
  }

  // 1. 적용 연월(appliedYearMonth) 기준 내림차순 정렬
  // 2. 만약 동일한 월에 여러 이력이 있는 경우, 조작 일시(updatedAt) 기준 내림차순 정렬
  applicableHistory.sort((a, b) => {
    const monthCompare = b.appliedYearMonth.localeCompare(a.appliedYearMonth);
    if (monthCompare !== 0) return monthCompare;
    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });

  const activeHistory = applicableHistory[0];

  return {
    allottedHours: activeHistory.allottedHours,
    cityHours: activeHistory.cityHours ?? null,
    cityGroupType: activeHistory.cityGroupType ?? null,
    isActive: activeHistory.isActive,
  };
}

/** 종결 판정에 필요한 최소 필드 — Beneficiary 전체를 요구하지 않아 테스트/부분 객체에서도 쓸 수 있다. */
type TerminationFields = Pick<Beneficiary, 'terminationDate'>;

/**
 * 종결월(YYYY-MM)을 반환합니다. 종결일자가 없으면 null.
 *
 * 종결일자는 등록일자와 대칭인 **끝 경계**입니다. 월 단위 화면(반별 매칭, 월간활동기록지)은
 * 일(日)이 아니라 월로 판정하므로 앞 7자리만 씁니다.
 */
export function getTerminationYearMonth(beneficiary: TerminationFields): string | null {
  const raw = beneficiary.terminationDate;
  if (!raw) return null;
  const ym = raw.substring(0, 7);
  // 깨진 값(빈 문자열·형식 불일치)은 "종결 아님"으로 취급 — 잘못된 값 하나로 과거 데이터가 사라지면 안 된다.
  return /^\d{4}-\d{2}$/.test(ym) ? ym : null;
}

/**
 * 해당 연월 시점에 **이미 종결이 지난** 이용자인지 판정합니다.
 *
 * - 종결월 당월은 `false` — 그 달에는 아직 이용했으므로 기록·반 편성이 있어야 합니다.
 * - 종결일자가 없으면 항상 `false` — 종결일자를 입력하지 않은 기존 문서의 동작을 바꾸지 않습니다.
 *
 * @param yearMonth 조회 대상 연월 (YYYY-MM)
 */
export function isTerminatedBeforeMonth(beneficiary: TerminationFields, yearMonth: string): boolean {
  const endYM = getTerminationYearMonth(beneficiary);
  if (!endYM) return false;
  return endYM < yearMonth;
}

/**
 * 이용자 목록/뱃지에서 쓰는 "지금 종결 상태인가" 판정.
 *
 * 종결일자가 **미래**면 아직 이용 중입니다(예정 종결 입력을 허용하기 때문).
 * 종결일자가 없으면 `isActive` 를 그대로 따릅니다.
 *
 * @param todayStr 오늘 날짜 (YYYY-MM-DD). 호출부가 주입해 테스트 가능하게 한다.
 */
export function isTerminatedAsOf(
  beneficiary: TerminationFields & Pick<Beneficiary, 'isActive'>,
  todayStr: string
): boolean {
  // 종결월이 유효한지로 형식 검증한 뒤, 같은 달 안의 예정 종결까지 구분하려고 일(日)까지 비교한다.
  if (getTerminationYearMonth(beneficiary)) {
    return (beneficiary.terminationDate ?? '').substring(0, 10) <= todayStr;
  }
  return !beneficiary.isActive;
}

/** 오늘 기준 종결 여부 — 뱃지·목록 표시용 편의 함수. 판정 규칙은 {@link isTerminatedAsOf}. */
export function isBeneficiaryTerminated(
  beneficiary: TerminationFields & Pick<Beneficiary, 'isActive'>
): boolean {
  return isTerminatedAsOf(beneficiary, toLocalDateStr());
}
