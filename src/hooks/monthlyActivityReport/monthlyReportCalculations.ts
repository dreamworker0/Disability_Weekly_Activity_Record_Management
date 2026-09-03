/**
 * useMonthlyCalculations 의 계산 로직을 순수 함수로 제공하는 모듈.
 * 세부 로직은 서브 모듈(voucherCalculations, citySettlementCalculations, computeDiscrepancies)로
 * 분리되어 있으며, 이 모듈은 기존 import 호환성을 위해 전부 re-export합니다.
 */
import { format, isWeekend } from 'date-fns';
import type { ActivityPlan } from '../../types/activityPlan';
import type { ActivityRecord } from '../../types/activityRecord';
import type { Beneficiary } from '../../types/beneficiary';
import type { User as AppUser } from '../../types/user';
import type { ClassMatching } from '../../types/classMatching';
import type { BeneficiaryMonthlyActivity } from '../../types/beneficiaryMonthlyActivity';
import type { CityHoursSetting } from '../../types/cityHoursSetting';
import type { DailyPlanTemplate } from '../../types/dailyPlanTemplate';
import type { ActivityCompositionHours } from '../../lib/activityComposition';
import { isPlanOwnedBy } from '../../lib/activityPlanOwnership';
import { computeDailyRow, type DailyRow } from './computeDailyRow';
import { computeCityReportData } from './computeCityReportData';
import type { DiscrepanciesByClient } from './types';

// 서브 모듈 re-export (하위 호환성 유지)
export * from './voucherCalculations';
export * from './citySettlementCalculations';
export * from './computeDiscrepancies';

type TemplateSlot = { name: string; startTime: string; endTime: string };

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
