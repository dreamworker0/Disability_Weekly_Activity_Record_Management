/**
 * useActivityCompositionRange — 여러 달을 하나의 기간으로 묶어 활동 구성비를 집계한다.
 *
 * 사용 컴포넌트: ActivityCompositionSection (활동 분석 통계 → 활동 분석 탭)
 *
 * 한 달 구성비는 `useAnalyticsDashboard` 가 이미 (추가 조회 없이) 내주므로, 이 훅은 **기간
 * 모드에서만** 쓴다. `months` 가 빈 배열이면 아무것도 읽지 않는다 — 월 모드에서 이 훅이
 * 마운트돼 있어도 Firestore 를 때리지 않게 하는 스위치다.
 *
 * ## 읽기 비용
 * 월별 묶음 조회(fetchMonthlyOrgData)를 달마다 그대로 부르면, 조직 단위로 한 번 읽으면 되는
 * 블록(이용자·프로그램 분류표·계획틀·기관설정)을 12개월 × 4블록 = 48번 읽는다. 그래서
 * **조직 단위 블록은 한 번**, 달마다 달라지는 블록(계획·기록·반매칭·월별활동·공휴일)만
 * **달마다** 읽는다. 원천 함수들의 월 델타 캐시를 그대로 타므로 재조회는 변경분만 읽는다
 * (ADR-0005 · `.agent/skills/firestore-query-optimization`).
 *
 * 집계 자체는 달마다 따로 돌린다 — 반 매칭·월별 활동(계획틀 지정)·공휴일이 달마다 다르므로
 * 여러 달의 계획·기록을 한 통에 부어 한 번에 계산하면 그 달의 기록지와 값이 갈린다.
 */
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { startOfMonth, endOfMonth, eachDayOfInterval, parse } from 'date-fns';
import { fetchMonthlyOrgData, type MonthlyOrgDataOptions } from '../lib/firestore/monthlyOrgData';
import type { ActivityPlan } from '../types/activityPlan';
import type { ActivityRecord } from '../types/activityRecord';
import { computeActivityBreakdownByBeneficiary } from './monthlyActivityReport/monthlyReportCalculations';
import { DEFAULT_TEMPLATE } from './monthlyActivityReport/utils';
import { makeGetSlotCategory } from '../lib/slotCategory';
import {
  addActivityCompositionHours,
  buildActivityCompositionResult,
  emptyActivityCompositionHours,
  emptyActivityCompositionResult,
  sumActivityCompositionHours,
  type ActivityCompositionHours,
  type ActivityCompositionResult,
} from '../lib/activityComposition';
import { logger } from '../lib/logger';

/** 조직 단위(달과 무관) 블록 — 기간 전체에 한 번만 읽는다 */
const ORG_FETCH_OPTIONS: MonthlyOrgDataOptions = {
  beneficiaries: true,
  programs: true,
  templates: true,
  organization: true,
};

/** 달마다 달라지는 블록 */
const MONTH_FETCH_OPTIONS: MonthlyOrgDataOptions = {
  plans: true,
  records: true,
  classMatchings: true,
  monthlyActivities: true,
  publicHolidays: true,
};

/**
 * 한 번에 조회할 수 있는 달 수 상한.
 *
 * 달마다 계획·기록을 읽고 당사자 × 날짜만큼 기록지 계산을 돌리므로, 기간을 넓히면 읽기와
 * 계산이 함께 늘어난다. 연간(12개월) 조회까지는 실무에서 필요하다고 보고 거기서 끊는다.
 */
export const MAX_COMPOSITION_MONTHS = 12;

interface UseActivityCompositionRangeResult {
  result: ActivityCompositionResult;
  loading: boolean;
  error: Error | null;
  refetch: () => void;
}

export function useActivityCompositionRange(
  orgId: string,
  months: string[],
): UseActivityCompositionRangeResult {
  const [result, setResult] = useState<ActivityCompositionResult>(emptyActivityCompositionResult);
  const [loading, setLoading] = useState(false);
  // 조회 실패를 빈 결과로 바꾸면 화면이 '활동이 없다'고 오표시한다 — 오류로 구분해 재시도를 유도한다.
  const [error, setError] = useState<Error | null>(null);

  // 배열 identity 가 렌더마다 바뀌어도 같은 기간이면 다시 읽지 않도록 문자열 키로 고정한다.
  const monthsKey = months.join(',');
  /** 기간을 빠르게 바꿀 때 늦게 도착한 옛 응답이 최신 결과를 덮어쓰지 않도록 하는 요청 번호 */
  const requestIdRef = useRef(0);

  const fetchAll = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    const targetMonths = (monthsKey ? monthsKey.split(',') : []).slice(0, MAX_COMPOSITION_MONTHS);
    if (!orgId || targetMonths.length === 0) {
      setResult(emptyActivityCompositionResult());
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [orgData, monthDataList] = await Promise.all([
        fetchMonthlyOrgData(orgId, targetMonths[0], ORG_FETCH_OPTIONS),
        Promise.all(targetMonths.map(ym => fetchMonthlyOrgData(orgId, ym, MONTH_FETCH_OPTIONS))),
      ]);
      if (requestId !== requestIdRef.current) return;

      const beneficiaries = orgData.beneficiaries ?? [];
      const getSlotCategory = makeGetSlotCategory(orgData.programs ?? []);
      const templates = orgData.templates ?? [];
      const organization = orgData.organization;
      const activeTemplate = organization?.dailyPlanTemplate && organization.dailyPlanTemplate.length > 0
        ? organization.dailyPlanTemplate
        : DEFAULT_TEMPLATE;

      /** 당사자 id → 기간 누적 합계 */
      const accByBeneficiary = new Map<string, ActivityCompositionHours>();
      const monthlyHours: Array<{ yearMonth: string; hours: ActivityCompositionHours }> = [];

      targetMonths.forEach((ym, i) => {
        const data = monthDataList[i];
        const monthDate = parse(ym, 'yyyy-MM', new Date());
        const daysInMonth = eachDayOfInterval({ start: startOfMonth(monthDate), end: endOfMonth(monthDate) });

        const plansByDate = new Map<string, ActivityPlan[]>();
        (data.plans ?? []).forEach(p => {
          const arr = plansByDate.get(p.date);
          if (arr) arr.push(p); else plansByDate.set(p.date, [p]);
        });
        const recordsByDate = new Map<string, ActivityRecord[]>();
        (data.records ?? []).forEach(r => {
          const arr = recordsByDate.get(r.date);
          if (arr) arr.push(r); else recordsByDate.set(r.date, [r]);
        });

        const breakdownById = computeActivityBreakdownByBeneficiary({
          beneficiaries,
          classMatchings: data.classMatchings ?? [],
          daysInMonth,
          plansByDate,
          recordsByDate,
          holidays: data.holidays ?? {},
          activeTemplate,
          getSlotCategory,
          dailyPlanTemplatesData: templates,
          monthlyActivities: data.monthlyActivities ?? [],
        });

        breakdownById.forEach((hours, id) => {
          accByBeneficiary.set(
            id,
            addActivityCompositionHours(accByBeneficiary.get(id) ?? emptyActivityCompositionHours(), hours),
          );
        });
        monthlyHours.push({ yearMonth: ym, hours: sumActivityCompositionHours(breakdownById.values()) });
      });

      setResult(buildActivityCompositionResult(
        monthlyHours,
        beneficiaries.map(b => ({
          beneficiaryId: b.id,
          beneficiaryName: b.name,
          hours: accByBeneficiary.get(b.id) ?? emptyActivityCompositionHours(),
        })),
      ));
    } catch (e) {
      if (requestId !== requestIdRef.current) return;
      logger.error('[useActivityCompositionRange] 기간 활동 구성비 로드 실패:', e, { orgId, monthsKey });
      setError(e instanceof Error ? e : new Error('기간 활동 구성비를 불러오지 못했습니다.'));
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [orgId, monthsKey]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  return useMemo(
    () => ({ result, loading, error, refetch: fetchAll }),
    [result, loading, error, fetchAll],
  );
}
