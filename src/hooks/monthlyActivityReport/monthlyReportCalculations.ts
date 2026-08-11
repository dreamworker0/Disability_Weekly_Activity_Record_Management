/**
 * useMonthlyCalculations 의 거대 계산 로직(불일치 통계·월간 보고서 행 생성)을
 * 순수 함수로 분리한 모듈. 훅은 컨텍스트 객체를 만들어 이 함수들을 호출만 한다.
 * 일별 행 생성은 computeDailyRow, 시비 분할은 computeCityReportData에 위임한다.
 */
import { format, isWeekend } from 'date-fns';
import { calculateDurationHours } from './utils';
import { getRecordDurationHours } from '../../lib/activityRecordTime';
import type { ActivityPlan } from '../../types/activityPlan';
import type { ActivityRecord } from '../../types/activityRecord';
import type { Beneficiary } from '../../types/beneficiary';
import type { User as AppUser } from '../../types/user';
import type { ClassMatching } from '../../types/classMatching';

import type { BeneficiaryMonthlyActivity } from '../../types/beneficiaryMonthlyActivity';
import type { CityHoursSetting } from '../../types/cityHoursSetting';
import type { CityGroupTypeSetting } from '../../types/cityGroupTypeSetting';
import { getGroupTypeRate } from '../../types/cityGroupTypeSetting';
import { getSlotsForDate, type DailyPlanTemplate } from '../../types/dailyPlanTemplate';
import type { VoucherPayment } from '../../types/voucherPayment';
import { getBeneficiaryHoursForMonth } from '../../lib/beneficiaryUtils';
import type { ActivityCompositionHours } from '../../lib/activityComposition';
import { isLegacyGroupPlanOf, isPlanForBeneficiary, isPlanOwnedBy } from '../../lib/activityPlanOwnership';
import { resolveVoucherServiceDate } from '../../utils/voucherParserUtils';
import { computeDailyRow, type DailyRow } from './computeDailyRow';
import { computeCityReportData } from './computeCityReportData';
import type { DiscrepanciesByClient } from './types';

type TemplateSlot = { name: string; startTime: string; endTime: string };


/**
 * 취소된 결제 행인지 판정한다. (승인취소 · 매입취소)
 *
 * 전자바우처 결제(승인/취소) 내역은 취소된 결제를 **원결제 행과 별도의 차감 행으로 내려주지
 * 않는다.** 그 결제 항목 한 행의 결제구분이 '승인취소'로 바뀌어 (화면에서는 취소선으로)
 * 그대로 남는다. 사회보장정보원 화면 합계도 그래서 "합계에는 취소건이 포함되지 않습니다"라며
 * 그 행을 **제외**한다.
 *
 * 따라서 취소 행은 **빼는 게 아니라 제외**해야 한다. 부호를 뒤집어 더하면(과거 동작)
 * 취소 금액·시간이 두 번 차감된다. (예: 4시간 승인취소 → 실제 176h 인데 172h 로 표시)
 */
export function isCancelledVoucher(v: { paymentType?: string | null }): boolean {
  return v.paymentType === '승인취소' || v.paymentType === '매입취소';
}

/** 바우처 결제 1건의 시간(시간 단위)을 결제구분 부호와 함께 계산한다. (테스트를 위해 export) */
export function computeVoucherHours(v: VoucherPayment): number {
  if (isCancelledVoucher(v)) return 0; // 취소건은 합계에서 제외 (차감 아님)
  const baseMins = Math.abs(v.totalMinutes || ((v.usedHours ?? 0) * 60));
  const baseHours = baseMins / 60;
  let hours = 0;
  if (v.paymentType === '정상결제' || v.paymentType === '소급결제') hours += baseHours;
  if (v.serviceType === '인정결제') hours -= baseHours;
  return hours;
}

/**
 * 활동기록 대조용 '하루치 바우처 결제 시간(시간 단위)'을 계산한다. (테스트를 위해 export)
 *
 * computeVoucherHours 의 단순 부호 합산과 달리, 승인취소·매입취소를 **같은 금액(분)의
 * 정상/소급결제와 1:1로 짝지어 상쇄**한다. 짝이 없는 취소는 무시한다.
 *
 * 전자바우처는 한 결제의 '부분취소'가 아니라 항목 단위 '전액취소 후 재결제' 구조다. 따라서
 * 금액(분)이 다른 취소는 그 정상결제를 줄이는 게 아니라 **다른 라인아이템(예: 송영 결제)을
 * 취소**한 것이다. 그 라인아이템(송영 등)은 활동기록 시간에 포함되지 않으므로, 무관한
 * 주간활동 정상결제 시간에서 빼면 안 된다(단순 부호 합산의 거짓 '시간다름' 원인).
 *
 * 예) 6/2 정상결제 6.5h(390분) + 승인취소 0.5h(30분, 송영) → 30분과 같은 정상결제가 없어
 *     취소를 무시 → 6.5h (활동기록 6.5h와 일치). 단순 합산이면 6.0h 가 되어 거짓 불일치.
 * 예) 정상결제 150분 + 승인취소 150분(전액취소) → 짝 성립으로 둘 다 제거 → 0h (결제누락).
 *
 * 인정결제(serviceType)는 기존 부호 규칙(차감)을 그대로 따른다.
 */
export function computeVoucherComparisonHours(dayVouchers: VoucherPayment[]): number {
  const positiveMins: number[] = []; // 정상·소급(인정결제 제외) 결제 분
  const cancelMins: number[] = [];   // 승인·매입취소 분
  let acknowledgedAdj = 0;           // 인정결제 차감(기존 computeVoucherHours 동작 보존)
  for (const v of dayVouchers) {
    // 바우처 시간은 분 단위 정수 — usedHours*60 의 부동소수점 오차(예: 10분→9.999…)로
    // 짝짓기(=== 비교)가 어긋나지 않도록 정수 분으로 반올림한다.
    const mins = Math.round(Math.abs(v.totalMinutes || ((v.usedHours ?? 0) * 60)));
    if (v.serviceType === '인정결제') { acknowledgedAdj += computeVoucherHours(v); continue; }
    if (v.paymentType === '정상결제' || v.paymentType === '소급결제') positiveMins.push(mins);
    else if (v.paymentType === '승인취소' || v.paymentType === '매입취소') cancelMins.push(mins);
  }
  // 취소를 같은 분(分)의 정상/소급결제와 1:1로 짝지어 제거(짝 없으면 무시 — 다른 항목의 취소)
  for (const c of cancelMins) {
    const idx = positiveMins.findIndex(m => m === c);
    if (idx >= 0) positiveMins.splice(idx, 1);
  }
  return positiveMins.reduce((s, m) => s + m, 0) / 60 + acknowledgedAdj;
}

/**
 * 바우처 결제 1건의 금액(원)을 결제구분 부호와 함께 계산한다.
 * computeVoucherHours 와 동일한 규칙(정상/소급 +, 취소 제외, 인정결제 −)을 적용해
 * 취소건은 합계에서 빠지고 인정결제는 차감되도록 한다. (raw 단순합이 아닌 결제 net)
 */
export function computeVoucherAmount(v: VoucherPayment): number {
  if (isCancelledVoucher(v)) return 0; // 취소건은 합계에서 제외 (차감 아님)
  const base = Math.abs(v.amount || 0);
  let amt = 0;
  if (v.paymentType === '정상결제' || v.paymentType === '소급결제') amt += base;
  if (v.serviceType === '인정결제') amt -= base;
  return amt;
}

/** 당사자별 누적 결제 현황 (통계 화면 표시용) */
export interface BeneficiarySettlement {
  beneficiaryName: string;
  /** 누적 환산시간 (net, 소수 1자리) */
  convertedHours: number;
  /** 누적 총금액 (net, 원) */
  totalAmount: number;
  /** 해당 월의 기준시간(총 수급시간). 이름으로 당사자를 못 찾으면 null. (인정결제 기준 달성 판정용) */
  allottedHours?: number | null;
}

/**
 * 바우처 결제 배열을 당사자(대상자명)별로 묶어 누적 환산시간·총금액을 집계한다.
 * 바우처엔 beneficiaryId 가 없어 이름 기준으로 그룹핑하며, computeDiscrepancies 와
 * 동일하게 공백을 제거한 키로 묶는다(표기 차이 흡수). 표시는 첫 등장 원본 이름을 쓴다.
 * 정렬은 누적 총금액 내림차순.
 */
export function aggregateBeneficiarySettlement(vouchers: VoucherPayment[]): BeneficiarySettlement[] {
  const byKey = new Map<string, BeneficiarySettlement>();
  vouchers.forEach(v => {
    const name = String(v.beneficiaryName || '').trim();
    if (!name) return;
    const key = name.replace(/\s/g, '');
    const cur = byKey.get(key) ?? { beneficiaryName: name, convertedHours: 0, totalAmount: 0 };
    cur.convertedHours += computeVoucherHours(v);
    cur.totalAmount += computeVoucherAmount(v);
    byKey.set(key, cur);
  });
  return [...byKey.values()]
    .map(r => ({ ...r, convertedHours: Math.round(r.convertedHours * 10) / 10 }))
    .sort((a, b) => b.totalAmount - a.totalAmount);
}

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
   * 감춰진다(2026-08: 주중호는 표에 떴지만 김종호 누락은 화면에서 사라졌다). 표가 채워진
   * 상태에서도 "빠진 사람이 있다"고 말할 수 있어야 정산 누락을 눈치챌 수 있다.
   */
  excludedNoGroupType: string[];
  /**
   * 그룹형태는 지정됐는데 **국비 초과분이 없어** 빠진 당사자와 그 수치.
   *
   * 그룹형태를 채워도 표에 안 나오면 남는 원인은 이 관문뿐인데, 화면은 활동시간을 당사자별로
   * 보여주지 않아 "왜 초과가 아닌지"를 확인할 방법이 없었다(2026-06 김종호: 기록지 190.0h,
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

export interface DiscrepancyContext {
  activeClients: Beneficiary[];
  clientMapByName: Map<string, Beneficiary>;
  matchingsByClient: Map<string, string>;
  daysInMonth: Date[];
  plansByDate: Map<string, ActivityPlan[]>;
  recordsByDate: Map<string, ActivityRecord[]>;
  holidays: Record<string, string>;
  activeTemplate: TemplateSlot[];
  dailyPlanTemplatesData?: DailyPlanTemplate[];
  monthlyActivities: BeneficiaryMonthlyActivity[];
  /** 바우처 결제 내역 (활동 기록지 대조용). P열 시작시간 날짜로 매칭한다. */
  vouchers?: VoucherPayment[];
  /** 결제누락 판정 시 미래 날짜 제외 기준일. 미지정 시 호출 시점 현재. (테스트 주입용) */
  today?: Date;
}

export interface ReportDataContext {
  daysInMonth: Date[];
  selectedClient: string;
  plansByDate: Map<string, ActivityPlan[]>;
  recordsByDate: Map<string, ActivityRecord[]>;
  holidays: Record<string, string>;
  activeTemplate: TemplateSlot[];
  matching: ClassMatching | undefined;
  assignedStaff: AppUser | undefined;
  getSlotCategory: (programName: string) => string;
  beneficiaries: Beneficiary[];
  dailyPlanTemplatesData?: DailyPlanTemplate[];
  discrepancies: DiscrepanciesByClient;
  monthlyActivities: BeneficiaryMonthlyActivity[];
  cityHoursSettings: CityHoursSetting[];
  currentMonth: Date;
}

/** 이용자별 바우처-활동기록 불일치 통계 (기존 discrepancies useMemo 본문) */
export function computeDiscrepancies(ctx: DiscrepancyContext): DiscrepanciesByClient {
  const {
    activeClients, clientMapByName, matchingsByClient, daysInMonth,
    plansByDate, recordsByDate, holidays, activeTemplate, dailyPlanTemplatesData, monthlyActivities,
    vouchers = [], today,
  } = ctx;
    // 결제누락 판정에서 오늘 이후(아직 결제가 일어나지 않은) 계획일을 제외하는 기준.
    const todayStr = format(today ?? new Date(), 'yyyy-MM-dd');

    // 바우처 결제 시간을 (서비스일자 P열 × 이용자)별로 합산한다.
    // 활동 기록지 대조 기준 날짜는 A열(승인일시)이 아니라 P열(시작시간)이다.
    // 합산은 computeVoucherComparisonHours 로 — 취소를 같은 금액 정상결제와 짝지어 상쇄하고
    // 짝 없는 취소(예: 송영 결제 취소)는 무관한 주간활동 시간을 깎지 않도록 무시한다.
    const vouchersByKey = new Map<string, VoucherPayment[]>();
    vouchers.forEach(v => {
      const serviceDate = resolveVoucherServiceDate(v.startTime, v.approvedAt);
      if (!/^\d{4}-\d{2}-\d{2}/.test(serviceDate)) return;
      const client = clientMapByName.get(String(v.beneficiaryName || '').replace(/\s/g, ''));
      if (!client) return;
      const key = `${serviceDate}_${client.id}`;
      const arr = vouchersByKey.get(key);
      if (arr) arr.push(v); else vouchersByKey.set(key, [v]);
    });
    const voucherHoursByKey = new Map<string, number>();
    vouchersByKey.forEach((arr, key) => {
      voucherHoursByKey.set(key, computeVoucherComparisonHours(arr));
    });
    const stats: DiscrepanciesByClient = {};
    activeClients.forEach(c => {
      stats[c.id] = { match: 0, mismatch: 0, missingRecord: 0, missingVoucher: 0, missingPlan: 0, issueDates: [], mismatchDates: [], missingRecordDates: [], missingVoucherDates: [], missingPlanDates: [] };
    });

    const map = new Map<string, { plannedHours: number, activityHours: number, voucherHours: number, clientId: string, isAbsent: boolean }>();

    activeClients.forEach(c => {
      const clientId = c.id;
      const groupName = matchingsByClient.get(clientId);

      daysInMonth.forEach(day => {
        const dateStr = format(day, 'yyyy-MM-dd');
        const key = `${dateStr}_${clientId}`;
        const dayPlans = plansByDate.get(dateStr) || [];
        const dayRecords = recordsByDate.get(dateStr) || [];
        const holidayName = holidays[dateStr];

        const hasRealRecord = dayRecords.some(r => r.beneficiaryId === clientId && r.status === 'completed') ||
                              dayPlans.some(p => isPlanOwnedBy(p, clientId) && (p.status === 'completed' || p.note));
        // 결석 등록일은 결제누락 대상에서 제외한다 (computeDailyRow 의 결석 판정과 동일 기준).
        const isAbsentDay = dayRecords.some(r => r.beneficiaryId === clientId && r.status === 'absent');

        if ((isWeekend(day) || holidayName) && !hasRealRecord) return;

        let clientTemplate = activeTemplate;
        const beneficiaryActivity = monthlyActivities.find(m => m.beneficiaryId === clientId);
        if (beneficiaryActivity?.dailyPlanTemplateId && dailyPlanTemplatesData) {
          const customTemplate = dailyPlanTemplatesData.find(t => t.id === beneficiaryActivity.dailyPlanTemplateId);
          if (customTemplate && customTemplate.slots) {
            clientTemplate = getSlotsForDate(customTemplate, day);
          }
        }

        let dailyTotal = 0;
        let dailyPlanTotal = 0;
        let hasMissingPlan = false;
        let hasNonAutoSlot = false;
        const consumedIds = new Set<string>();
        clientTemplate.forEach((slotInfo: { name: string, startTime: string, endTime: string }) => {
          const slot = slotInfo.name;
          const record = dayRecords.find(r => r.timeSlot === slot && r.beneficiaryId === clientId);
          const planRecord = dayPlans.find(p => p.timeSlot === slot && isPlanOwnedBy(p, clientId));
          const groupPlan = dayPlans.find(p => p.timeSlot === slot && isLegacyGroupPlanOf(p, groupName));

          if (record?.id) consumedIds.add(record.id);
          if (!record && !groupPlan && !planRecord) return;
          // hidden = '시간별 미이용' 자동 기록. 계획도 없으면 활동·계획 모두 없는 슬롯이므로 건너뛴다.
          // 단, 계획(group/개별)이 있으면 아래 '계획 있음' 판정을 반드시 거쳐야 한다 —
          // 송영만 이용한 날처럼 프로그램 슬롯이 미이용(hidden)이어도 계획은 존재하므로,
          // 여기서 조기 return 하면 hasNonAutoSlot 이 안 잡혀 거짓 계획미비(line 335)가 발생한다.
          const isHidden = record?.status === 'hidden';
          if (isHidden && !groupPlan && !planRecord) return;

          // 개별(1:1) 계획은 program 에, 구버전은 planTitle 에 프로그램명을 담는다 — 둘 다 인정.
          const planProgram = groupPlan?.program || groupPlan?.planTitle || planRecord?.program || planRecord?.planTitle || '';
          const isAutoNamed = slot.includes('송영') || slot.includes('점심');
          if (!isAutoNamed) {
            hasNonAutoSlot = true;
            // 정책: 비자동 슬롯에 계획(group/개별 plan)이 없으면 계획미비(빨강)로 본다.
            // 기록만 있고 계획이 없는 경우(기록 프로그램 유무와 무관)도 포함한다 —
            // off-template 요일(line 188~)의 '기록만 있으면 빨강' 정책과 동일 기준.
            if (!planProgram) {
              hasMissingPlan = true;
            }
          }

          // 시간 집계는 hidden(미이용) 슬롯을 제외한다 — 계획·활동시간 모두 미가산(기존 수치 동작 보존).
          if (isHidden) return;

          const planStartTime = groupPlan?.startTime || planRecord?.startTime || slotInfo.startTime;
          const planEndTime = groupPlan?.endTime || planRecord?.endTime || slotInfo.endTime;
          const recStartTime = record?.startTime || planStartTime;
          const recEndTime = record?.endTime || planEndTime;

          if (planProgram) {
            dailyPlanTotal += calculateDurationHours(planStartTime, planEndTime);
          }
          if (record?.status === 'completed') {
            dailyTotal += calculateDurationHours(recStartTime, recEndTime);
          }
        });

        // 템플릿 슬롯에 잡히지 않은 추가 기록(삽입/분할 조각)도 활동 시간에 가산
        dayRecords.forEach(r => {
          if (r.beneficiaryId !== clientId || r.status === 'hidden' || r.timeSlot === '기타') return;
          if (r.id && consumedIds.has(r.id)) return;
          dailyTotal += getRecordDurationHours(r, clientTemplate);
        });

        // 템플릿 밖 슬롯에 입력된 계획(계획틀 없는 요일의 ad-hoc 계획)도 '비자동 슬롯 계획 있음'으로 인정한다.
        // 이로써 계획을 입력하면 아래 계획미비(빨강) 판정이 해소된다. 기록만 있고 계획이 없는 날은
        // 여기서 잡히지 않으므로 계획미비가 그대로 유지된다(템플릿 슬롯은 위 루프에서 이미 처리).
        const templateSlotNames = new Set(clientTemplate.map(s => s.name));
        dayPlans.forEach(p => {
          if (!p.timeSlot || templateSlotNames.has(p.timeSlot)) return;
          const isClientPlan = isPlanForBeneficiary(p, clientId, groupName);
          if (!isClientPlan) return;
          const program = p.program || p.planTitle || '';
          if (!program) return;
          if (!p.timeSlot.includes('송영') && !p.timeSlot.includes('점심')) {
            hasNonAutoSlot = true;
          }
          if (p.startTime && p.endTime) {
            dailyPlanTotal += calculateDurationHours(p.startTime, p.endTime);
          }
        });

        // 활동은 있는데(점심/송영 포함) 비자동 슬롯 계획이 전혀 없으면 계획미비
        if (dailyTotal > 0 && !hasNonAutoSlot) {
          hasMissingPlan = true;
        }

        if (hasMissingPlan) {
          stats[clientId].missingPlan++;
          if (!stats[clientId].firstMissingPlanDate) stats[clientId].firstMissingPlanDate = dateStr;
          if (!stats[clientId].issueDates.includes(dateStr)) stats[clientId].issueDates.push(dateStr);
          if (!stats[clientId].missingPlanDates.includes(dateStr)) stats[clientId].missingPlanDates.push(dateStr);
        }

        if (dailyTotal > 0 || dailyPlanTotal > 0) {
          if (!map.has(key)) {
            map.set(key, { plannedHours: 0, activityHours: 0, voucherHours: 0, clientId, isAbsent: false });
          }
          map.get(key)!.activityHours += dailyTotal;
          map.get(key)!.plannedHours += dailyPlanTotal;
          map.get(key)!.voucherHours = voucherHoursByKey.get(key) ?? 0;
          map.get(key)!.isAbsent = isAbsentDay;
        }
      });
    });

    // 시간다름: 바우처 결제 시간(P열 일자별 합산)을 기준으로 대조한다.
    // 활동기록이 있으면 기록 시간, 없으면 계획 시간을 결제 시간과 비교한다.
    // 바우처 미업로드 달은 검사하지 않는다(일지누락·결제누락과 동일 정책).
    const voucherUploaded = vouchers.length > 0;
    Array.from(map.entries()).forEach(([key, r]) => {
      const dateStr = key.split('_')[0];
      // 결제누락: 계획 또는 기록이 있는 날인데 그 서비스일자(P열)에 결제가 없으면 누락으로 본다.
      // 활동기록이 없어 계획만 있는 날도 포함한다(시간다름과 동일 정책 — 미리보기 양식엔
      // 계획이 기록 자리에 표시되므로 결제 없으면 빨강으로 강조). 단, 결석 등록일과
      // 오늘 이후(아직 결제 전) 미래 날짜는 제외한다. 바우처 미업로드 달은 점검하지 않는다.
      const isMissingVoucher =
        voucherUploaded
        && (r.activityHours > 0 || r.plannedHours > 0)
        && r.voucherHours <= 0
        && !r.isAbsent
        && dateStr <= todayStr;

      if (voucherUploaded && r.voucherHours > 0) {
        const base = r.activityHours > 0 ? r.activityHours : r.plannedHours;
        if (Math.abs(base - r.voucherHours) < 1 / 120) {
          // 30초(1/120h) 미만 차이는 일치로 본다 — 10분=1/6h 같은 비십진 분수를 누적
          // 가산하면 합이 수학적으로 같아도 1ULP(≈1.1e-16) 오차가 생겨, 직접 비교(===0)
          // 시 거짓 불일치가 발생한다. 실제 불일치는 최소 5분 단위라 30초 허용은 안전.
          stats[r.clientId].match++;
        } else {
          stats[r.clientId].mismatch++;
          if (!stats[r.clientId].firstMismatchDate) stats[r.clientId].firstMismatchDate = dateStr;
          if (!stats[r.clientId].issueDates.includes(dateStr)) stats[r.clientId].issueDates.push(dateStr);
          if (!stats[r.clientId].mismatchDates.includes(dateStr)) stats[r.clientId].mismatchDates.push(dateStr);
        }
      } else if (!isMissingVoucher) {
        // 미업로드 달이거나 결제누락에 해당하지 않으면 일치로 집계.
        // 단, 결제누락으로 잡히는 날은 match 에 넣지 않는다.
        stats[r.clientId].match++;
      }

      if (isMissingVoucher) {
        stats[r.clientId].missingVoucher++;
        if (!stats[r.clientId].firstMissingVoucherDate) stats[r.clientId].firstMissingVoucherDate = dateStr;
        if (!stats[r.clientId].issueDates.includes(dateStr)) stats[r.clientId].issueDates.push(dateStr);
        if (!stats[r.clientId].missingVoucherDates.includes(dateStr)) stats[r.clientId].missingVoucherDates.push(dateStr);
      }
    });

    // 바우처 역대조: 결제(P열 시작시간 일자)는 있는데 그 날짜에 계획·활동기록이 전혀 없으면 일지누락.
    // 위 map 은 계획·기록이 있는 날만 담으므로, 결제만 있는 날은 여기서 따로 잡아야 한다.
    const monthPrefix = daysInMonth.length > 0 ? format(daysInMonth[0], 'yyyy-MM') : '';
    voucherHoursByKey.forEach((hours, key) => {
      if (hours <= 0) return; // 취소·인정결제로 상쇄된 날은 제외
      const dateStr = key.slice(0, 10);
      const clientId = key.slice(11);
      if (!dateStr.startsWith(monthPrefix)) return;
      const entry = map.get(key);
      if (entry && (entry.plannedHours > 0 || entry.activityHours > 0)) return;
      const stat = stats[clientId];
      if (!stat) return;
      stat.missingRecord++;
      if (!stat.issueDates.includes(dateStr)) stat.issueDates.push(dateStr);
      if (!stat.missingRecordDates.includes(dateStr)) stat.missingRecordDates.push(dateStr);
    });

    Object.values(stats).forEach(stat => {
      stat.issueDates.sort();
      stat.mismatchDates.sort();
      stat.missingRecordDates.sort();
      stat.missingVoucherDates.sort();
      stat.missingPlanDates.sort();
      // 역대조는 바우처 배열 순서로 쌓이므로 정렬 후 가장 이른 날짜로 확정
      if (stat.missingRecordDates.length > 0) stat.firstMissingRecordDate = stat.missingRecordDates[0];
    });

    return stats;
}

/** 선택된 이용자의 월간 보고서 행/합계 생성 (기존 reportData useMemo 본문) */
/**
 * 기록지가 집계 대상으로 삼는 날짜만 남긴다.
 *
 * 주말은 기본 제외하되, 완료된 기록(또는 완료/특이사항 있는 계획)이 있는 날은 공휴일과 같은
 * 규칙으로 포함한다 — 토요일 운영 활동이 기록지 행·합계에서 누락되어 불일치 검사
 * (computeDiscrepancies 의 isWeekend 분기)와 모순되던 문제 수정 (2026-06).
 */
function filterReportDays(
  daysInMonth: Date[],
  selectedClient: string,
  plansByDate: Map<string, ActivityPlan[]>,
  recordsByDate: Map<string, ActivityRecord[]>,
): Date[] {
  return daysInMonth.filter(day => {
    if (!isWeekend(day)) return true;
    const dateStr = format(day, 'yyyy-MM-dd');
    const dayRecords = recordsByDate.get(dateStr) || [];
    const dayPlans = plansByDate.get(dateStr) || [];
    return dayRecords.some(r => r.beneficiaryId === selectedClient && r.status === 'completed') ||
           dayPlans.some(p => isPlanOwnedBy(p, selectedClient) && (p.status === 'completed' || p.note));
  });
}

/** 기록지의 한 달 활동시간 집계 결과 (재원 분리 이전, 카테고리별 합계) */
export interface MonthlyActivityTotals {
  rows: DailyRow[];
  tPlanned: number;
  tInternal: number;
  tExternal: number;
  tCoop: number;
  tTrans: number;
  /** 총 활동시간 = 내부+외부+협력+송영 (기록지 헤더의 '총 활동시간') */
  tActivity: number;
}

export interface MonthlyActivityTotalsContext {
  daysInMonth: Date[];
  selectedClient: string;
  plansByDate: Map<string, ActivityPlan[]>;
  recordsByDate: Map<string, ActivityRecord[]>;
  holidays: Record<string, string>;
  activeTemplate: TemplateSlot[];
  matching: ClassMatching | undefined;
  providerName?: string;
  getSlotCategory: (programName: string) => string;
  dailyPlanTemplatesData?: DailyPlanTemplate[];
  monthlyActivities: BeneficiaryMonthlyActivity[];
  discrepancies?: DiscrepanciesByClient;
}

/**
 * 한 당사자·한 달의 기록지 활동시간을 집계한다 — 기록지(computeReportData)와 통계가 **같은 함수**를
 * 쓰게 하려고 분리했다.
 *
 * 통계가 활동기록(activityRecords)만 단순 합산하던 동안, 기록지는 여기 규칙대로 계산했다.
 * 그래서 같은 달·같은 사람인데 두 화면의 활동시간이 갈렸다(2026-06 김종호: 기록지 190.0h vs
 * 통계 19h — 활동기록 입력이 비어 있고 계획만 있는 날이 대부분이었다). 기록지가 관에 내는
 * 공식 서류이므로 통계도 이 기준을 따른다.
 *
 * 기록지 규칙 중 통계와 갈리던 지점:
 *  - 활동기록이 없는 날은 **계획을 기록으로 간주**해 가산한다 (computeDailyRow 의
 *    `if (!hasNote && !hasCustomRecord)`)
 *  - 결석이 등록된 날은 그 날 활동시간을 **전부 0** 으로 만든다
 *  - 프로그램명이 없는 계획틀 밖 기록 조각은 제외한다
 */
export function computeMonthlyActivityTotals(ctx: MonthlyActivityTotalsContext): MonthlyActivityTotals {
  const {
    daysInMonth, selectedClient, plansByDate, recordsByDate, holidays, activeTemplate,
    matching, providerName = '', getSlotCategory, dailyPlanTemplatesData, monthlyActivities,
    discrepancies = {},
  } = ctx;

  let tPlanned = 0;
  let tInternal = 0;
  let tExternal = 0;
  let tCoop = 0;
  let tTrans = 0;

  const rows = filterReportDays(daysInMonth, selectedClient, plansByDate, recordsByDate).map(day => {
    const { row, accumulators } = computeDailyRow({
      day, selectedClient, plansByDate, recordsByDate, holidays, activeTemplate,
      matching, providerName, getSlotCategory, dailyPlanTemplatesData,
      monthlyActivities, discrepancies,
    });
    tPlanned += accumulators.tPlanned;
    tInternal += accumulators.tInternal;
    tExternal += accumulators.tExternal;
    tCoop += accumulators.tCoop;
    tTrans += accumulators.tTrans;
    return row;
  });

  return {
    rows,
    tPlanned, tInternal, tExternal, tCoop, tTrans,
    tActivity: tInternal + tExternal + tCoop + tTrans,
  };
}

export type MultiBeneficiaryTotalsContext =
  Omit<MonthlyActivityTotalsContext, 'selectedClient' | 'matching' | 'providerName'> & {
    beneficiaries: Beneficiary[];
    classMatchings: ClassMatching[];
  };

/**
 * 여러 당사자의 한 달 활동시간을 **카테고리별로** 한 번에 집계한다.
 * 당사자 고유 id → 내부/외부/협력/송영 + 총합. 기록지와 같은 함수를 쓰므로 두 화면 수치가 일치한다.
 *
 * 통계의 활동 구성비(내부·외부·협력기관 비율)와 시비 정산이 이 한 번의 집계를 함께 쓴다 —
 * 총합만 따로 구하고 카테고리를 또 구하면 같은 계산을 두 번 돌리게 된다.
 */
export function computeActivityBreakdownByBeneficiary(
  ctx: MultiBeneficiaryTotalsContext,
): Map<string, ActivityCompositionHours> {
  const { beneficiaries, classMatchings, ...rest } = ctx;
  const result = new Map<string, ActivityCompositionHours>();
  beneficiaries.forEach(b => {
    const totals = computeMonthlyActivityTotals({
      ...rest,
      selectedClient: b.id,
      matching: classMatchings.find(m => m.beneficiaryId === b.id),
    });
    result.set(b.id, {
      internal: totals.tInternal,
      external: totals.tExternal,
      coop: totals.tCoop,
      trans: totals.tTrans,
      total: totals.tActivity,
    });
  });
  return result;
}

/**
 * 여러 당사자의 한 달 총 활동시간을 집계한다 (통계의 시비 정산용).
 * 당사자 고유 id → 총 활동시간(시간). 카테고리별 값까지 필요하면
 * `computeActivityBreakdownByBeneficiary` 를 쓰고 여기 다시 오지 말 것(계산이 두 번 돈다).
 */
export function computeActivityHoursByBeneficiary(
  ctx: MultiBeneficiaryTotalsContext,
): Map<string, number> {
  const result = new Map<string, number>();
  computeActivityBreakdownByBeneficiary(ctx).forEach((hours, id) => {
    result.set(id, hours.total);
  });
  return result;
}

export function computeReportData(ctx: ReportDataContext) {
  const {
    daysInMonth, selectedClient, plansByDate, recordsByDate, holidays, activeTemplate,
    matching, assignedStaff, getSlotCategory, beneficiaries, dailyPlanTemplatesData,
    discrepancies, monthlyActivities, cityHoursSettings, currentMonth,
  } = ctx;
    // 등록 직원이 없으면 반편성의 미등록 담당자명(퇴사자 등)을 출력 담당자명으로 사용
    const providerName = assignedStaff?.name || matching?.staffNameOverride || '';

    const {
      rows: generatedRows, tPlanned, tInternal, tExternal, tCoop, tTrans, tActivity,
    } = computeMonthlyActivityTotals({
      daysInMonth, selectedClient, plansByDate, recordsByDate, holidays, activeTemplate,
      matching, providerName, getSlotCategory, dailyPlanTemplatesData, monthlyActivities,
      discrepancies,
    });

    const pTime = tInternal + tExternal + tCoop;

    const currentMonthlyActivity = monthlyActivities.find(m => m.beneficiaryId === selectedClient);
    const reducedHoursReason = currentMonthlyActivity?.reducedHoursReason || '';

    // === 시비 적용자: 슬롯을 국비/시비로 분할 + 카테고리×재원 합계 산출 ===
    const cityReportData = computeCityReportData({
      generatedRows, selectedClient, beneficiaries, monthlyActivities,
      cityHoursSettings, currentMonth, tPlanned, reducedHoursReason,
    });

    return {
      rows: generatedRows,
      totalPlannedTime: tPlanned,
      totalInternalTime: tInternal,
      totalExternalTime: tExternal,
      totalCoopTime: tCoop,
      totalTransTime: tTrans,
      totalActivityTime: tActivity,
      programTime: pTime,
      reducedHoursReason,
      cityReportData,
    };
}
