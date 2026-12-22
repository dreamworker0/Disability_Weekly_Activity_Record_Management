import type { Beneficiary } from '../../types/beneficiary';
import type { CityGroupTypeSetting } from '../../types/cityGroupTypeSetting';
import { getGroupTypeRate } from '../../types/cityGroupTypeSetting';
import { getBeneficiaryHoursForMonth } from '../../lib/beneficiaryUtils';

/** 당사자별 시비 누적 정산 (통계 화면 시비 표 표시용) */
export interface CityBeneficiarySettlement {
  /** 당사자 고유 id (React key·동명이인 식별용) */
  beneficiaryId: string;
  beneficiaryName: string;
  /** 시비 그룹형태 이름 (예: '2인') */
  groupType: string;
  /** 시비 시간 = max(0, 실제 활동기록 총시간 − 국비 배정시간), 소수 1자리 */
  cityHours: number;
  /** 그룹형태 시간당 단가 (원/시간). 설정 누락 시 0. */
  unitPrice: number;
  /** 시비 금액 = cityHours × unitPrice (원) */
  amount: number;
}

/**
 * 당사자별 시비 누적 정산을 집계한다.
 * - 해당 월에 시비 그룹형태가 지정된 당사자만 대상.
 * - 시비 시간 = max(0, 실제 활동기록 총시간 − 국비 배정시간). 초과분이 없으면 제외.
 * - 단가는 그룹형태 설정(effectiveFrom 이력)에서 그룹형태 이름으로 조회. 없으면 0원.
 * activityHoursById: 당사자 id → 해당 월 실제 활동기록 총시간(시간 단위).
 *   (이름 매칭은 동명이인이 있으면 활동시간이 합산되어 오정산되므로 고유 id 로 매칭한다.)
 * 정렬은 시비 금액 내림차순.
 */
export function aggregateCitySettlement(
  beneficiaries: Beneficiary[],
  activityHoursById: Map<string, number>,
  groupTypeSettings: CityGroupTypeSetting[],
  yearMonth: string,
): CityBeneficiarySettlement[] {
  const result: CityBeneficiarySettlement[] = [];
  beneficiaries.forEach(b => {
    const info = getBeneficiaryHoursForMonth(b, yearMonth);
    const groupType = info.cityGroupType;
    if (!groupType) return; // 시비 그룹형태 미지정 → 제외
    const activity = activityHoursById.get(b.id) ?? 0;
    const rawCityHours = activity - info.allottedHours;
    if (rawCityHours <= 0) return; // 국비 초과분 없음 → 제외
    const cityHours = Math.round(rawCityHours * 10) / 10;
    const unitPrice = getGroupTypeRate(groupTypeSettings, yearMonth, groupType) ?? 0;
    const amount = Math.round(cityHours * unitPrice);
    result.push({ beneficiaryId: b.id, beneficiaryName: b.name, groupType, cityHours, unitPrice, amount });
  });
  return result.sort((a, b) => b.amount - a.amount);
}

/**
 * 시비 표가 비었을 때 **어느 조건에서 걸렸는지** 세어 돌려준다.
 *
 * `aggregateCitySettlement` 은 두 관문을 모두 통과한 당사자만 남기므로, 표가 비면 화면은
 * "그룹형태가 지정되고 국비를 초과한 당사자가 없습니다"라고만 말할 수 있었다. 둘 중 어느
 * 쪽인지 알 수 없어, 그룹형태를 지정했는데도 표가 비는 상황(=지정한 **적용 연월**이 조회
 * 월보다 뒤인 경우)을 화면만 보고는 진단할 수 없었다. 그룹형태는 배정시간과 같은 이력
 * 필드라 `적용 연월 ≤ 조회 월` 인 이력에만 반영된다 — 오늘 지정하면 이번 달부터 잡히고
 * 지난 달 표는 그대로 빈다.
 */
export interface CitySettlementGap {
  /** 조회 월 기준 시비 그룹형태가 지정된 당사자 수 */
  withGroupType: number;
  /** 그룹형태와 무관하게 활동기록이 국비 배정시간을 초과한 당사자 수 */
  withExcess: number;
  /**
   * 국비 초과분은 있는데 **그룹형태가 없어 표에서 빠진** 당사자 이름.
   *
   * 표가 완전히 빌 때만 안내를 띄우면, 한 명이라도 통과하는 순간 나머지 누락이 조용히
   * 감춰진다(2026-08: 이보기는 표에 떴지만 김보기 누락은 화면에서 사라졌다). 표가 채워진
   * 상태에서도 "빠진 사람이 있다"고 말할 수 있어야 정산 누락을 눈치챌 수 있다.
   */
  excludedNoGroupType: string[];
  /**
   * 그룹형태는 지정됐는데 **국비 초과분이 없어** 빠진 당사자와 그 수치.
   *
   * 그룹형태를 채워도 표에 안 나오면 남는 원인은 이 관문뿐인데, 화면은 활동시간을 당사자별로
   * 보여주지 않아 "왜 초과가 아닌지"를 확인할 방법이 없었다(2026-06 김보기: 기록지 190.0h,
   * 통계 집계는 176h 미만). 기록지는 활동기록이 없는 날 계획을 기록으로 간주해 가산하지만
   * 통계는 실제 활동기록만 세기 때문에 두 수가 갈린다 — 그 차이를 숫자로 드러낸다.
   *
   * 그 달 활동기록이 아예 없는 당사자는 제외한다(목록만 길어지고 정보가 없다).
   */
  excludedNoExcess: Array<{ name: string; activityHours: number; allottedHours: number }>;
}

export function summarizeCitySettlementGap(
  beneficiaries: Beneficiary[],
  activityHoursById: Map<string, number>,
  yearMonth: string,
): CitySettlementGap {
  let withGroupType = 0;
  let withExcess = 0;
  const excludedNoGroupType: string[] = [];
  const excludedNoExcess: CitySettlementGap['excludedNoExcess'] = [];
  beneficiaries.forEach(b => {
    const info = getBeneficiaryHoursForMonth(b, yearMonth);
    const activityHours = activityHoursById.get(b.id) ?? 0;
    const hasExcess = activityHours - info.allottedHours > 0;
    if (info.cityGroupType) withGroupType++;
    if (hasExcess) withExcess++;
    if (hasExcess && !info.cityGroupType) excludedNoGroupType.push(b.name);
    if (!hasExcess && info.cityGroupType && activityHours > 0) {
      excludedNoExcess.push({
        name: b.name,
        activityHours: Math.round(activityHours * 10) / 10,
        allottedHours: info.allottedHours,
      });
    }
  });
  return { withGroupType, withExcess, excludedNoGroupType, excludedNoExcess };
}
