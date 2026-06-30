import { useState, useEffect, useCallback } from 'react';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { getBeneficiaries } from '../lib/firestore/beneficiaries';
import { getVoucherPaymentsByYearMonth } from '../lib/firestore/voucherPayments';
import { getPaymentThresholdSettings } from '../lib/firestore/paymentThresholdSettings';
import { getApplicableTiers, getEffectiveTiers, type PaymentThresholdTier } from '../types/paymentThresholdSetting';
import { getBeneficiaryHoursForMonth } from '../lib/beneficiaryUtils';
import { aggregateBeneficiarySettlement, type BeneficiarySettlement } from './monthlyActivityReport/monthlyReportCalculations';
import { logger } from '../lib/logger';

export type { BeneficiarySettlement };

// ─── 타입 정의 ────────────────────────────────────────────────────────────────

export interface MonthlyTrend {
  month: string;
  yearMonth: string;
  activityHours: number;
}

export interface WeekdayPattern {
  day: string;
  count: number;
  hours: number;
}

export interface GroupAchievement {
  groupName: string;
  beneficiaryCount: number;
  recordedCount: number;
  achievementRate: number;
}

export interface BeneficiaryMissing {
  beneficiaryId: string;
  beneficiaryName: string;
  activityHours: number;
}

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

function getPast6Months(currentYearMonth: string): string[] {
  const [y, m] = currentYearMonth.split('-').map(Number);
  const months: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(y, m - 1 - i, 1);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    months.push(ym);
  }
  return months;
}

const WEEKDAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'];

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
  const [trendData, setTrendData] = useState<MonthlyTrend[]>([]);
  const [weekdayData, setWeekdayData] = useState<WeekdayPattern[]>([]);
  const [groupData, setGroupData] = useState<GroupAchievement[]>([]);
  const [beneficiaryRanking, setBeneficiaryRanking] = useState<BeneficiaryMissing[]>([]);
  const [beneficiarySettlement, setBeneficiarySettlement] = useState<BeneficiarySettlement[]>([]);
  const [paymentTiers, setPaymentTiers] = useState<PaymentThresholdTier[]>([]);
  const [paymentTiersDefaulted, setPaymentTiersDefaulted] = useState(false);

  const fetchAll = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);

    try {
      const past6 = getPast6Months(yearMonth);

      // ── 1. 6개월 트렌드 — 실패해도 개별 월은 건너뜀 ─────────────────────
      const trendSettled = await Promise.allSettled(
        past6.map(ym => fetchMonthStats(orgId, ym).then(result => ({ ym, ...result })))
      );

      const trend: MonthlyTrend[] = past6.map((ym, idx) => {
        const result = trendSettled[idx];
        if (result.status === 'fulfilled') {
          const { aHours } = result.value;
          return {
            month: `${ym.split('-')[1]}월`,
            yearMonth: ym,
            activityHours: Math.round(aHours * 10) / 10,
          };
        }
        // 실패한 달은 0으로 표시
        return {
          month: `${ym.split('-')[1]}월`,
          yearMonth: ym,
          activityHours: 0,
        };
      });
      setTrendData(trend);

      // ── 2. 현재 달 요약 통계 ─────────────────────────────────────────────
      const currentTrend = trend.find(t => t.yearMonth === yearMonth);
      setMonthStats({
        activityHours: currentTrend?.activityHours ?? 0,
      });

      // ── 3. 현재 달 활동기록 (요일별 + 반별 분석용) ────────────────────────
      const currentMonthResult = trendSettled[past6.indexOf(yearMonth)];
      const currentDocs = currentMonthResult?.status === 'fulfilled'
        ? currentMonthResult.value.docs
        : [];

      // ── 4. 요일별 패턴 ────────────────────────────────────────────────────
      const weekdayMap: Record<number, { count: number; hours: number }> = {};
      for (let i = 0; i < 7; i++) weekdayMap[i] = { count: 0, hours: 0 };

      currentDocs.forEach(d => {
        const data = d.data();
        const dateStr = data.date as string;
        if (!dateStr) return;
        const dow = new Date(dateStr).getDay();
        weekdayMap[dow].count += 1;
        weekdayMap[dow].hours += calcHours(data.startTime as string, data.endTime as string);
      });

      const weekdays: WeekdayPattern[] = [1, 2, 3, 4, 5, 6, 0].map(dow => ({
        day: WEEKDAY_LABELS[dow],
        count: weekdayMap[dow].count,
        hours: Math.round(weekdayMap[dow].hours * 10) / 10,
      }));
      setWeekdayData(weekdays);

      // ── 5. 반별 달성률 — orderBy 없이 조회 후 클라이언트 정렬 ─────────────
      const [groupsResult, beneficiariesResult] = await Promise.allSettled([
        getDocs(query(
          collection(db, 'groups'),
          where('orgId', '==', orgId),
          where('yearMonth', '==', yearMonth),
          // orderBy 제거 → 클라이언트 정렬로 인덱스 불필요
        )),
        getBeneficiaries(orgId),
      ]);

      if (groupsResult.status === 'fulfilled') {
        const groups = groupsResult.value.docs
          .map(d => ({
            id: d.id,
            groupName: d.data().groupName as string,
            beneficiaryIds: (d.data().beneficiaryIds as string[]) ?? [],
          }))
          .sort((a, b) => a.groupName.localeCompare(b.groupName, 'ko')); // 클라이언트 정렬

        const recordedBeneficiaryIds = new Set<string>(
          currentDocs.map(d => d.data().beneficiaryId as string).filter(Boolean)
        );

        const groupAchievements: GroupAchievement[] = groups.map(group => {
          const total = group.beneficiaryIds.length;
          const recorded = group.beneficiaryIds.filter(bid => recordedBeneficiaryIds.has(bid)).length;
          return {
            groupName: group.groupName,
            beneficiaryCount: total,
            recordedCount: recorded,
            achievementRate: total > 0 ? Math.round((recorded / total) * 100) : 0,
          };
        });
        setGroupData(groupAchievements);
      } else {
        logger.error('[useAnalyticsDashboard] 반 데이터 로드 실패:', groupsResult.reason);
        setGroupData([]);
      }

      // ── 6. 수혜자별 기록 랭킹 ─────────────────────────────────────────────
      try {
        const beneficiaryActivityMap: Record<string, number> = {};
        currentDocs.forEach(d => {
          const data = d.data();
          const name = data.beneficiaryName as string;
          if (!name) return;
          beneficiaryActivityMap[name] = (beneficiaryActivityMap[name] ?? 0)
            + calcHours(data.startTime as string, data.endTime as string);
        });

        const beneficiaries = beneficiariesResult.status === 'fulfilled' ? beneficiariesResult.value : [];

        const ranking: BeneficiaryMissing[] = [];
        Object.entries(beneficiaryActivityMap).forEach(([name, aHours]) => {
          if (aHours <= 0) return;
          const beneficiary = beneficiaries.find(b => b.name === name);
          ranking.push({
            beneficiaryId: beneficiary?.id ?? name,
            beneficiaryName: name,
            activityHours: Math.round(aHours * 10) / 10,
          });
        });

        ranking.sort((a, b) => b.activityHours - a.activityHours);
        setBeneficiaryRanking(ranking.slice(0, 10));
      } catch (e) {
        logger.error('[useAnalyticsDashboard] 누락 랭킹 로드 실패:', e);
        setBeneficiaryRanking([]);
      }

      // ── 7. 당사자별 누적 환산시간/총금액 + 인정결제 기준 달성 (선택한 달 기준) ──
      // 6개월 fan-out 없이 선택한 달 1회만 조회한다. 실패해도 위 통계는 유지.
      try {
        const [vouchers, thresholdSettings] = await Promise.all([
          getVoucherPaymentsByYearMonth(orgId, yearMonth),
          getPaymentThresholdSettings(orgId).catch(() => []),
        ]);
        // 저장된 기준이 없는 달도 시스템 기본 80%로 폴백 → 어떤 달이든 결제율 달성 여부 표시
        const savedTiers = getApplicableTiers(thresholdSettings, yearMonth);
        setPaymentTiers(getEffectiveTiers(thresholdSettings, yearMonth));
        setPaymentTiersDefaulted(savedTiers.length === 0); // 저장 기준 없이 기본값 적용됨

        // 당사자명(공백 제거)으로 기준시간(해당 월 배정시간)을 붙인다 — 결제율 달성 판정용.
        const beneficiaries = beneficiariesResult.status === 'fulfilled' ? beneficiariesResult.value : [];
        const byName = new Map(beneficiaries.map(b => [b.name.replace(/\s/g, ''), b]));

        const settlement = aggregateBeneficiarySettlement(vouchers).map(s => {
          const matched = byName.get(s.beneficiaryName.replace(/\s/g, ''));
          const allottedHours = matched
            ? getBeneficiaryHoursForMonth(matched, yearMonth).allottedHours
            : null;
          return { ...s, allottedHours };
        });
        setBeneficiarySettlement(settlement);
      } catch (e) {
        logger.error('[useAnalyticsDashboard] 바우처 결제 집계 실패:', e);
        setBeneficiarySettlement([]);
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
    trendData,
    weekdayData,
    groupData,
    beneficiaryRanking,
    beneficiarySettlement,
    paymentTiers,
    paymentTiersDefaulted,
    refetch: fetchAll,
  };
}
