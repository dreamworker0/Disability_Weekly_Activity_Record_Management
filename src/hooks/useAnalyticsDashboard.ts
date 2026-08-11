import { useState, useEffect, useCallback } from 'react';
import { getActivityRecordsByMonth } from '../lib/firestore/activityRecords';
import type { ActivityRecord } from '../types/activityRecord';
import { getBeneficiaries } from '../lib/firestore/beneficiaries';
import { getVoucherPaymentsByYearMonth } from '../lib/firestore/voucherPayments';
import { getPaymentThresholdSettings } from '../lib/firestore/paymentThresholdSettings';
import { getCityGroupTypeSettings } from '../lib/firestore/cityGroupTypeSettings';
import { getApplicableTiers, getEffectiveTiers, type PaymentThresholdTier } from '../types/paymentThresholdSetting';
import { getBeneficiaryHoursForMonth } from '../lib/beneficiaryUtils';
import {
  aggregateBeneficiarySettlement,
  aggregateCitySettlement,
  summarizeCitySettlementGap,
  type BeneficiarySettlement,
  type CityBeneficiarySettlement,
  type CitySettlementGap,
} from './monthlyActivityReport/monthlyReportCalculations';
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

function calcHours(startTime?: string | null, endTime?: string | null): number {
  if (!startTime || !endTime) return 0;
  const [sh, sm] = startTime.split(':').map(Number);
  const [eh, em] = endTime.split(':').map(Number);
  const mins = (eh * 60 + em) - (sh * 60 + sm);
  return mins > 0 ? mins / 60 : 0;
}

/**
 * 활동시간 집계에 넣을 기록만 남긴다 — 월간 활동기록지(computeDailyRow)의 dailyTotal 과 같은 규칙.
 *
 * 기록지가 활동시간에서 빼는 것은 (1) status 'hidden' 기록(분할·대체로 감춰진 조각),
 * (2) timeSlot '기타' 행(일일 특이사항 전용 — 시간에 넣지 않는다), (3) 결석 기록 자체다
 * (완료 기록이 아니므로 가산되지 않는다). 통계가 이 규칙 없이 모든 기록의 시작~종료를 단순
 * 합산하면 기록지보다 시간이 부풀어, 같은 달·같은 사람인데 기록지의 시비 시간(국비 초과분)과
 * 통계의 시비 시간이 어긋난다.
 *
 * 반대로 **과하게 걸러도** 안 된다 — 결석·빈 programCategory 를 함께 제외했다가 통계
 * 활동시간이 통째로 0 으로 떨어졌다(2026-08-06 refactor-smoke E2E 실패).
 *
 * ⚠️ 그래도 기록지와 **완전히 같지는 않다**. 남은 차이는 다음 세 가지이며, 통계 시비 시간이
 * 기록지 시비 시간과 어긋나면 먼저 여기를 의심할 것(2026-08 주중호 21.8h vs 담당자 14h 문의):
 *  1. 결석이 등록된 날 — 기록지는 그 날 활동시간을 **전부 0** 으로 만든다
 *     (`computeDailyRow.ts` 의 `if (isAbsent)`). 통계는 결석 기록만 빼고 그 날의 다른 완료
 *     기록은 가산하므로 **통계가 더 크다**.
 *  2. 기록이 아예 없는 날 — 기록지는 계획을 기록으로 간주해 가산한다
 *     (`computeDailyRow.ts` 의 `if (!hasNote && !hasCustomRecord)`). 통계는 0 → **기록지가 더 크다**.
 *  3. 계획틀 밖 기록 조각에 프로그램명이 없으면 기록지는 제외, 통계는 포함 → **통계가 더 크다**.
 * 기준 통일은 계획·계획틀·반 매칭까지 함께 읽어야 하므로 사용자 확인 후 별도로 진행한다.
 */
function toCountableRecords(records: ActivityRecord[]): ActivityRecord[] {
  return records.filter(r =>
    r.status !== 'hidden' &&
    r.status !== 'absent' &&
    r.timeSlot !== '기타',
  );
}

// ─── 단일 달 통계 조회 ────────────────────────────────────────────────────────
// 같은 org+월 데이터를 직접 풀스캔하지 않고 getActivityRecordsByMonth(델타 캐시 + 60초
// localCache)를 공유한다 — 재진입/월 이동 시 전체 재과금 대신 변경분 읽기만 발생.
async function fetchMonthStats(orgId: string, ym: string): Promise<{ aHours: number; records: ActivityRecord[] }> {
  const records = toCountableRecords(await getActivityRecordsByMonth(orgId, ym));

  let aHours = 0;
  records.forEach(r => {
    aHours += calcHours(r.startTime, r.endTime);
  });

  return { aHours, records };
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
      // ── 1. 현재 달 활동기록 + 요약 통계 (단일 달 조회) ────────────────────
      let currentRecords: ActivityRecord[] = [];
      try {
        const { aHours, records } = await fetchMonthStats(orgId, yearMonth);
        currentRecords = records;
        setMonthStats({ activityHours: Math.round(aHours * 10) / 10 });
      } catch (e) {
        logger.error('[useAnalyticsDashboard] 월 통계 로드 실패:', e, { orgId, yearMonth });
        setMonthStats({ activityHours: 0 });
        sectionFailed = true;
      }

      // ── 2. 당사자별 누적 환산시간/총금액 + 인정결제 기준 달성 (선택한 달 기준) ──
      // 6개월 fan-out 없이 선택한 달 1회만 조회한다. 실패해도 위 통계는 유지.
      try {
        const [vouchers, thresholdSettings, groupTypeSettings, beneficiaries] = await Promise.all([
          getVoucherPaymentsByYearMonth(orgId, yearMonth),
          getPaymentThresholdSettings(orgId).catch(() => []),
          getCityGroupTypeSettings(orgId).catch(() => []),
          getBeneficiaries(orgId).catch(() => []),
        ]);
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

        // ── 시비 정산: 실제 활동기록 국비 초과분 × 그룹형태 단가 ──────────────
        // 국비 표(바우처 기준)와 달리 시비는 활동기록(currentRecords)에서 산정한다.
        // 동명이인이 있으면 이름 매칭 시 활동시간이 합산되어 오정산되므로 고유 id 로 집계한다.
        const activityHoursById = new Map<string, number>();
        currentRecords.forEach(r => {
          if (!r.beneficiaryId) return;
          activityHoursById.set(
            r.beneficiaryId,
            (activityHoursById.get(r.beneficiaryId) ?? 0) + calcHours(r.startTime, r.endTime),
          );
        });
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
    beneficiarySettlement,
    citySettlement,
    citySettlementGap,
    paymentTiers,
    paymentTiersDefaulted,
    refetch: fetchAll,
  };
}
