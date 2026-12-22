import type { Beneficiary, BeneficiaryHistory } from '../types/beneficiary';
import { toLocalDateStr } from './dateUtils';

export interface BeneficiaryHoursInfo {
  allottedHours: number;
  cityHours: number | null;
  /** 시비 그룹형태 이름 (이력 우선). 없으면 null. */
  cityGroupType: string | null;
  isActive: boolean;
}

/**
 * 시비 그룹형태를 이력에서 해석한다 — **키가 없는 이력**은 "지정 없음"이 아니라 "기록되지 않음"이다.
 *
 * 이력 항목의 `cityGroupType` 은 두 가지로 비어 있을 수 있고, 뜻이 다르다.
 *  - `null`  → 시비 미신청(추가 정보 저장이 명시적으로 남긴 값) = 그룹형태 없음이 사실이다.
 *  - `undefined`(키 자체가 없음) → 이 이력을 쓴 경로가 그룹형태를 기록하지 않았을 뿐이다.
 *    기본 이용자 폼(BeneficiaryManager 의 handleSave)은 오랫동안 이력에 이 필드를 넣지 않았고,
 *    같은 적용 월의 이력을 덮어쓰기까지 하므로 배정시간만 고쳐도 그 달 그룹형태가 사라졌다.
 *
 * `undefined` 를 그대로 null 로 접으면 그룹형태를 지정한 당사자가 통계 > 당사자별 누적 현황(시비)
 * 에서 통째로 빠진다. 기록지는 그룹형태를 보지 않고 국비 초과분만 쪼개므로 "기록지에는 시비
 * 14시간인데 통계 시비 표는 비어 있다"는 불일치로 나타났다(2026-08, 6월 김보기). 그래서
 * 기록되지 않은 값은 더 이전 이력 → 문서 필드(최신 캐시) 순으로 이어받는다.
 */
function resolveCityGroupType(
  beneficiary: Beneficiary,
  sortedApplicableHistory: BeneficiaryHistory[],
): string | null {
  for (const h of sortedApplicableHistory) {
    if (h.cityGroupType !== undefined) return h.cityGroupType ?? null;
  }
  return beneficiary.cityGroupType ?? null;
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
    cityGroupType: resolveCityGroupType(beneficiary, applicableHistory),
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
 * 그 **날짜**가 종결일자를 지났는지 — 일(日) 단위 판정. 활동기록·활동계획 입력 차단에 쓴다.
 *
 * 화면 노출 판정({@link isTerminatedBeforeMonth})은 월 단위지만, 입력 차단은 그보다 촘촘해야 한다.
 * 8/31 종결자가 8월 목록에 남는 것은 맞지만(그 달에 이용했으므로), 9/1 자 기록까지 넣을 수 있으면
 * 안 되기 때문이다.
 *
 * 종결일 **당일은 이용한 날**이므로 통과시킨다 — `billingPolicy` 의 "끝 경계 포함" 규칙과 같다.
 * 종결일자가 없거나 형식이 깨졌으면 항상 `false`(기존 문서 동작 유지).
 *
 * @param dateStr 판정할 날짜 (YYYY-MM-DD)
 */
export function isTerminatedOnDate(beneficiary: TerminationFields, dateStr: string): boolean {
  // 형식 검증은 종결월 파싱으로 대신한다 — 깨진 값 하나로 입력이 막히면 안 된다.
  if (!getTerminationYearMonth(beneficiary)) return false;
  if (!dateStr) return false;
  const end = (beneficiary.terminationDate ?? '').substring(0, 10);
  return dateStr.substring(0, 10) > end;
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
