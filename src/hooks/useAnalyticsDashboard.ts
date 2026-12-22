import { useState, useEffect, useCallback } from 'react';
import { startOfMonth, endOfMonth, eachDayOfInterval, parse } from 'date-fns';
import { fetchMonthlyOrgData, type MonthlyOrgDataOptions } from '../lib/firestore/monthlyOrgData';
import type { ActivityPlan } from '../types/activityPlan';
import type { ActivityRecord } from '../types/activityRecord';
import type { Beneficiary } from '../types/beneficiary';
import { getVoucherPaymentsByYearMonth } from '../lib/firestore/voucherPayments';
import { getPaymentThresholdSettings } from '../lib/firestore/paymentThresholdSettings';
import { getCityGroupTypeSettings } from '../lib/firestore/cityGroupTypeSettings';
import { getApplicableTiers, getEffectiveTiers, type PaymentThresholdTier } from '../types/paymentThresholdSetting';
import { getBeneficiaryHoursForMonth } from '../lib/beneficiaryUtils';
import {
  aggregateBeneficiarySettlement,
  aggregateCitySettlement,
  summarizeCitySettlementGap,
  computeActivityBreakdownByBeneficiary,
  type BeneficiarySettlement,
  type CityBeneficiarySettlement,
  type CitySettlementGap,
} from './monthlyActivityReport/monthlyReportCalculations';
import { DEFAULT_TEMPLATE } from './monthlyActivityReport/utils';
import { makeGetSlotCategory } from '../lib/slotCategory';
import {
  buildActivityCompositionResult,
  emptyActivityCompositionHours,
  emptyActivityCompositionResult,
  sumActivityCompositionHours,
  type ActivityCompositionHours,
  type ActivityCompositionResult,
} from '../lib/activityComposition';
import { logger } from '../lib/logger';

export type { BeneficiarySettlement, CityBeneficiarySettlement, CitySettlementGap };

const EMPTY_CITY_GAP: CitySettlementGap = {
  withGroupType: 0,
  withExcess: 0,
  excludedNoGroupType: [],
  excludedNoExcess: [],
};

// ─── 타입 정의 ────────────────────────────────────────────────────────────────

export interface MonthStats {
  activityHours: number;
}

// ─── 유틸리티 ─────────────────────────────────────────────────────────────────

/**
 * 기록지와 **같은 계산기**로 당사자별 활동시간을 구한다.
 *
 * 예전에는 activityRecords 의 시작~종료를 단순 합산했다. 그러면 기록지와 갈린다 — 기록지는
 * 활동기록이 없는 날 계획을 기록으로 간주해 가산하고, 결석이 등록된 날은 그 날을 0 으로
 * 만들기 때문이다. 실제로 2026-06 김보기는 기록지 총 활동시간 190.0h 인데 통계 집계는 19h
 * 였다(활동기록 입력이 거의 없고 계획만 있었다). 그 결과 국비 배정 176h 를 넘지 못해 시비
 * 정산표에서 통째로 빠졌다. 기록지가 관에 내는 공식 서류이므로 통계도 기록지 기준을 따른다.
 *
 * 그래서 활동기록만 읽던 조회를 월 단위 묶음 조회(fetchMonthlyOrgData)로 바꿨다. 계획·반 매칭·
 * 프로그램 분류·계획틀·공휴일이 함께 필요하기 때문이다. 이 묶음은 대시보드 프리페치와 기록지가
 * 이미 쓰는 블록이라 같은 달을 보는 동안 캐시를 공유한다(추가 과금 최소화).
 */
const STATS_FETCH_OPTIONS: MonthlyOrgDataOptions = {
  plans: true,
  records: true,
  beneficiaries: true,
  classMatchings: true,
  programs: true,
  publicHolidays: true,
  organization: true,
  templates: true,
  monthlyActivities: true,
};

interface MonthActivityResult {
  /** 당사자 id → 기록지 기준 총 활동시간 */
  hoursById: Map<string, number>;
  /** 당사자 id → 기록지 기준 카테고리별(내부/외부/협력/송영) 활동시간 */
  breakdownById: Map<string, ActivityCompositionHours>;
  beneficiaries: Beneficiary[];
  /** 요약 카드용 전체 합계 */
  totalHours: number;
}

async function fetchMonthActivityHours(orgId: string, ym: string): Promise<MonthActivityResult> {
  const data = await fetchMonthlyOrgData(orgId, ym, STATS_FETCH_OPTIONS);

  const monthDate = parse(ym, 'yyyy-MM', new Date());
  const daysInMonth = eachDayOfInterval({ start: startOfMonth(monthDate), end: endOfMonth(monthDate) });

  const plansByDate = new Map<string, ActivityPlan[]>();
  (data.plans ?? []).forEach(p => {
    if (!plansByDate.has(p.date)) plansByDate.set(p.date, []);
    plansByDate.get(p.date)!.push(p);
  });
  const recordsByDate = new Map<string, ActivityRecord[]>();
  (data.records ?? []).forEach(r => {
    if (!recordsByDate.has(r.date)) recordsByDate.set(r.date, []);
    recordsByDate.get(r.date)!.push(r);
  });

  const organization = data.organization;
  const activeTemplate = organization?.dailyPlanTemplate && organization.dailyPlanTemplate.length > 0
    ? organization.dailyPlanTemplate
    : DEFAULT_TEMPLATE;

  const beneficiaries = data.beneficiaries ?? [];
  // 카테고리별로 한 번만 집계한다 — 총합(시비 정산용)은 여기서 파생시킨다.
  const breakdownById = computeActivityBreakdownByBeneficiary({
    beneficiaries,
    classMatchings: data.classMatchings ?? [],
    daysInMonth,
    plansByDate,
    recordsByDate,
    holidays: data.holidays ?? {},
    activeTemplate,
    getSlotCategory: makeGetSlotCategory(data.programs ?? []),
    dailyPlanTemplatesData: data.templates ?? [],
    monthlyActivities: data.monthlyActivities ?? [],
  });

  const hoursById = new Map<string, number>();
  let totalHours = 0;
  breakdownById.forEach((hours, id) => {
    hoursById.set(id, hours.total);
    totalHours += hours.total;
  });

  return { hoursById, breakdownById, beneficiaries, totalHours };
}

// ─── 메인 훅 ──────────────────────────────────────────────────────────────────

export function useAnalyticsDashboard(orgId: string, yearMonth: string) {
  const [loading, setLoading] = useState(false);
  // 로드 실패와 '데이터 없음'을 구분한다 — 일시적 오류를 빈 배열로 치환하면
  // 화면에 "데이터 없음"으로 오표시된다(실제로는 실패). 오류 시 error 를 세팅해
  // 컴포넌트가 재시도 UI 를 띄우게 한다.
  const [error, setError] = useState<Error | null>(null);
  const [monthStats, setMonthStats] = useState<MonthStats>({
    activityHours: 0,
  });
  // 선택한 달의 활동 구성비(내부/외부/협력/송영). 위 활동시간 집계가 이미 카테고리별로
  // 계산하므로 Firestore 추가 조회 없이 얻는다 — 기간 조회는 별도 훅이 담당한다.
  const [monthComposition, setMonthComposition] = useState<ActivityCompositionResult>(emptyActivityCompositionResult);
  const [beneficiarySettlement, setBeneficiarySettlement] = useState<BeneficiarySettlement[]>([]);
  const [citySettlement, setCitySettlement] = useState<CityBeneficiarySettlement[]>([]);
  // 시비 표가 비었을 때 두 관문(그룹형태 지정 / 국비 초과) 중 어느 쪽이 걸렸는지 화면에 알리기 위한 집계
  const [citySettlementGap, setCitySettlementGap] = useState<CitySettlementGap>(EMPTY_CITY_GAP);
  const [paymentTiers, setPaymentTiers] = useState<PaymentThresholdTier[]>([]);
  const [paymentTiersDefaulted, setPaymentTiersDefaulted] = useState(false);

  const fetchAll = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    setError(null);

    // 어느 섹션이든 실패하면 표시가 아니라 오류로 다뤄 재시도를 유도한다.
    let sectionFailed = false;

    try {
      // ── 1. 현재 달 활동시간 (기록지와 같은 계산기) ─────────────────────────
      // 당사자별 시간을 여기서 한 번 구해 요약 카드와 시비 정산이 같은 값을 쓴다.
      let activityHoursById = new Map<string, number>();
      let monthBeneficiaries: Beneficiary[] = [];
      try {
        const { hoursById, breakdownById, beneficiaries, totalHours } = await fetchMonthActivityHours(orgId, yearMonth);
        activityHoursById = hoursById;
        monthBeneficiaries = beneficiaries;
        setMonthStats({ activityHours: Math.round(totalHours * 10) / 10 });
        setMonthComposition(buildActivityCompositionResult(
          [{ yearMonth, hours: sumActivityCompositionHours(breakdownById.values()) }],
          beneficiaries.map(b => ({
            beneficiaryId: b.id,
            beneficiaryName: b.name,
            hours: breakdownById.get(b.id) ?? emptyActivityCompositionHours(),
          })),
        ));
      } catch (e) {
        logger.error('[useAnalyticsDashboard] 월 통계 로드 실패:', e, { orgId, yearMonth });
        setMonthStats({ activityHours: 0 });
        setMonthComposition(emptyActivityCompositionResult());
        sectionFailed = true;
      }

      // ── 2. 당사자별 누적 환산시간/총금액 + 인정결제 기준 달성 (선택한 달 기준) ──
      // 6개월 fan-out 없이 선택한 달 1회만 조회한다. 실패해도 위 통계는 유지.
      try {
        const [vouchers, thresholdSettings, groupTypeSettings] = await Promise.all([
          getVoucherPaymentsByYearMonth(orgId, yearMonth),
          getPaymentThresholdSettings(orgId).catch(() => []),
          getCityGroupTypeSettings(orgId).catch(() => []),
        ]);
        // 당사자 목록은 위 월 묶음 조회가 이미 가져왔다 — 따로 읽지 않는다.
        const beneficiaries = monthBeneficiaries;
        // 저장된 기준이 없는 달도 시스템 기본 80%로 폴백 → 어떤 달이든 결제율 달성 여부 표시
        const savedTiers = getApplicableTiers(thresholdSettings, yearMonth);
        setPaymentTiers(getEffectiveTiers(thresholdSettings, yearMonth));
        setPaymentTiersDefaulted(savedTiers.length === 0); // 저장 기준 없이 기본값 적용됨

        // 당사자명(공백 제거)으로 기준시간(해당 월 배정시간)을 붙인다 — 결제율 달성 판정용.
        const byName = new Map(beneficiaries.map(b => [b.name.replace(/\s/g, ''), b]));

        const settlement = aggregateBeneficiarySettlement(vouchers).map(s => {
          const matched = byName.get(s.beneficiaryName.replace(/\s/g, ''));
          const allottedHours = matched
            ? getBeneficiaryHoursForMonth(matched, yearMonth).allottedHours
            : null;
          return { ...s, allottedHours };
        });
        setBeneficiarySettlement(settlement);

        // ── 시비 정산: 기록지 기준 활동시간의 국비 초과분 × 그룹형태 단가 ──────
        // 국비 표(바우처 기준)와 달리 시비는 활동시간(위 1번에서 기록지와 같은 계산기로 구한 값)
        // 에서 산정한다. 동명이인이 있으면 이름 매칭 시 시간이 합산되므로 고유 id 로 집계한다.
        setCitySettlement(aggregateCitySettlement(beneficiaries, activityHoursById, groupTypeSettings, yearMonth));
        setCitySettlementGap(summarizeCitySettlementGap(beneficiaries, activityHoursById, yearMonth));
      } catch (e) {
        logger.error('[useAnalyticsDashboard] 바우처 결제 집계 실패:', e, { orgId, yearMonth });
        setBeneficiarySettlement([]);
        setCitySettlement([]);
        setCitySettlementGap(EMPTY_CITY_GAP);
        setPaymentTiers([]);
        setPaymentTiersDefaulted(false);
        sectionFailed = true;
      }
    } catch (e) {
      logger.error('[useAnalyticsDashboard] 통계 로드 실패:', e, { orgId, yearMonth });
      sectionFailed = true;
    } finally {
      if (sectionFailed) {
        setError(new Error('통계 데이터를 불러오지 못했습니다.'));
      }
      setLoading(false);
    }
  }, [orgId, yearMonth]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  return {
    loading,
    error,
    monthStats,
    monthComposition,
    beneficiarySettlement,
    citySettlement,
    citySettlementGap,
    paymentTiers,
    paymentTiersDefaulted,
    refetch: fetchAll,
  };
}
