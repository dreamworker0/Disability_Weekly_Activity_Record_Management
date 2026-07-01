import { useState, useEffect, useCallback } from 'react';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { getBeneficiaries } from '../lib/firestore/beneficiaries';
import { getVoucherPaymentsByYearMonth } from '../lib/firestore/voucherPayments';
import { getPaymentThresholdSettings } from '../lib/firestore/paymentThresholdSettings';
import { getCityGroupTypeSettings } from '../lib/firestore/cityGroupTypeSettings';
import { getApplicableTiers, getEffectiveTiers, type PaymentThresholdTier } from '../types/paymentThresholdSetting';
import { getBeneficiaryHoursForMonth } from '../lib/beneficiaryUtils';
import {
  aggregateBeneficiarySettlement,
  aggregateCitySettlement,
  type BeneficiarySettlement,
  type CityBeneficiarySettlement,
} from './monthlyActivityReport/monthlyReportCalculations';
import { logger } from '../lib/logger';

export type { BeneficiarySettlement, CityBeneficiarySettlement };

// ─── 타입 정의 ────────────────────────────────────────────────────────────────

export interface MonthStats {
  activityHours: number;
}

// ─── 유틸리티 ─────────────────────────────────────────────────────────────────

function calcHours(startTime?: string, endTime?: string): number {
  if (!startTime || !endTime) return 0;
  const [sh, sm] = startTime.split(':').map(Number);
  const [eh, em] = endTime.split(':').map(Number);
  const mins = (eh * 60 + em) - (sh * 60 + sm);
  return mins > 0 ? mins / 60 : 0;
}

// ─── 단일 달 통계 조회 ────────────────────────────────────────────────────────
async function fetchMonthStats(orgId: string, ym: string): Promise<{ aHours: number; docs: import('firebase/firestore').QueryDocumentSnapshot[] }> {
  const startDate = `${ym}-01`;
  const endDate = `${ym}-31`;

  const aSnap = await getDocs(query(
    collection(db, 'activityRecords'),
    where('orgId', '==', orgId),
    where('date', '>=', startDate),
    where('date', '<=', endDate),
  ));

  let aHours = 0;
  aSnap.docs.forEach(d => {
    const data = d.data();
    aHours += calcHours(data.startTime as string, data.endTime as string);
  });

  return { aHours, docs: aSnap.docs };
}

// ─── 메인 훅 ──────────────────────────────────────────────────────────────────

export function useAnalyticsDashboard(orgId: string, yearMonth: string) {
  const [loading, setLoading] = useState(false);
  const [monthStats, setMonthStats] = useState<MonthStats>({
    activityHours: 0,
  });
  const [beneficiarySettlement, setBeneficiarySettlement] = useState<BeneficiarySettlement[]>([]);
  const [citySettlement, setCitySettlement] = useState<CityBeneficiarySettlement[]>([]);
  const [paymentTiers, setPaymentTiers] = useState<PaymentThresholdTier[]>([]);
  const [paymentTiersDefaulted, setPaymentTiersDefaulted] = useState(false);

  const fetchAll = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);

    try {
      // ── 1. 현재 달 활동기록 + 요약 통계 (단일 달 조회) ────────────────────
      let currentDocs: import('firebase/firestore').QueryDocumentSnapshot[] = [];
      try {
        const { aHours, docs } = await fetchMonthStats(orgId, yearMonth);
        currentDocs = docs;
        setMonthStats({ activityHours: Math.round(aHours * 10) / 10 });
      } catch (e) {
        logger.error('[useAnalyticsDashboard] 월 통계 로드 실패:', e);
        setMonthStats({ activityHours: 0 });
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
        // 국비 표(바우처 기준)와 달리 시비는 활동기록(currentDocs)에서 산정한다.
        // 동명이인이 있으면 이름 매칭 시 활동시간이 합산되어 오정산되므로 고유 id 로 집계한다.
        const activityHoursById = new Map<string, number>();
        currentDocs.forEach(d => {
          const data = d.data();
          const id = data.beneficiaryId as string;
          if (!id) return;
          activityHoursById.set(
            id,
            (activityHoursById.get(id) ?? 0) + calcHours(data.startTime as string, data.endTime as string),
          );
        });
        setCitySettlement(aggregateCitySettlement(beneficiaries, activityHoursById, groupTypeSettings, yearMonth));
      } catch (e) {
        logger.error('[useAnalyticsDashboard] 바우처 결제 집계 실패:', e);
        setBeneficiarySettlement([]);
        setCitySettlement([]);
        setPaymentTiers([]);
        setPaymentTiersDefaulted(false);
      }

    } catch (error) {
      logger.error('[useAnalyticsDashboard] 통계 로드 실패:', error);
    } finally {
      setLoading(false);
    }
  }, [orgId, yearMonth]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  return {
    loading,
    monthStats,
    beneficiarySettlement,
    citySettlement,
    paymentTiers,
    paymentTiersDefaulted,
    refetch: fetchAll,
  };
}
