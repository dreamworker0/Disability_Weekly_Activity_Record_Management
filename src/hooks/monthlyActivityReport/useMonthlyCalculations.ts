import { useMemo } from 'react';
import { startOfMonth, endOfMonth, eachDayOfInterval } from 'date-fns';
import { DEFAULT_TEMPLATE } from './utils';
import { computeDiscrepancies, computeReportData } from './monthlyReportCalculations';
import { makeGetSlotCategory } from '../../lib/slotCategory';
import type { ActivityPlan } from '../../types/activityPlan';
import type { ActivityRecord } from '../../types/activityRecord';
import type { Beneficiary } from '../../types/beneficiary';
import type { User as AppUser } from '../../types/user';
import type { Program } from '../../types/program';
import type { ClassMatching } from '../../types/classMatching';
import type { Organization } from '../../types/organization';

import type { BeneficiaryMonthlyActivity } from '../../types/beneficiaryMonthlyActivity';
import type { CityHoursSetting } from '../../types/cityHoursSetting';
import type { DailyPlanTemplate } from '../../types/dailyPlanTemplate';
import type { VoucherPayment } from '../../types/voucherPayment';

export interface CalculationParams {
  currentMonth: Date;
  selectedClient: string;
  plans: ActivityPlan[];
  records: ActivityRecord[];
  beneficiaries: Beneficiary[];
  classMatchings: ClassMatching[];
  programs: Program[];
  employees: AppUser[];
  holidays: Record<string, string>;
  organization: Organization | null;

  dailyPlanTemplatesData?: DailyPlanTemplate[];
  monthlyActivities?: BeneficiaryMonthlyActivity[];
  cityHoursSettings?: CityHoursSetting[];
  vouchers?: VoucherPayment[];
}

export function useMonthlyCalculations({
  currentMonth,
  selectedClient,
  plans,
  records,
  beneficiaries,
  classMatchings,
  programs,
  employees,
  holidays,
  organization,

  dailyPlanTemplatesData,
  monthlyActivities = [],
  cityHoursSettings = [],
  vouchers = []
}: CalculationParams) {
  // 반별 매칭된 이용자 목록
  const activeClients = useMemo(() => {
    const matchedBeneficiaryIds = new Set(classMatchings.filter(m => m.group).map(m => m.beneficiaryId));
    return beneficiaries.filter(b => matchedBeneficiaryIds.has(b.id));
  }, [beneficiaries, classMatchings]);

  const client = beneficiaries.find(b => b.id === selectedClient);
  const matching = classMatchings.find(m => m.beneficiaryId === selectedClient);
  const assignedStaff = employees.find(e => e.id === matching?.staffId);
  // 출력 헤더(작성자·담당 제공인력)용: 등록 직원이 없으면 미등록 담당자명으로 폴백
  const assignedStaffName = assignedStaff?.name || matching?.staffNameOverride || '';

  const daysInMonth = useMemo(() => eachDayOfInterval({
    start: startOfMonth(currentMonth),
    end: endOfMonth(currentMonth)
  }), [currentMonth]);

  // [인덱싱 기반 최적화]
  const plansByDate = useMemo(() => {
    const map = new Map<string, ActivityPlan[]>();
    plans.forEach(p => {
      if (!map.has(p.date)) map.set(p.date, []);
      map.get(p.date)!.push(p);
    });
    return map;
  }, [plans]);

  const recordsByDate = useMemo(() => {
    const map = new Map<string, ActivityRecord[]>();
    records.forEach(r => {
      if (!map.has(r.date)) map.set(r.date, []);
      map.get(r.date)!.push(r);
    });
    return map;
  }, [records]);

  const clientMapByName = useMemo(() => {
    const map = new Map<string, Beneficiary>();
    activeClients.forEach(c => map.set(c.name.replace(/\s/g, ''), c));
    return map;
  }, [activeClients]);

  const activeTemplate = useMemo(() => {
    return organization?.dailyPlanTemplate && organization.dailyPlanTemplate.length > 0 
      ? organization.dailyPlanTemplate 
      : DEFAULT_TEMPLATE;
  }, [organization]);

  const matchingsByClient = useMemo(() => {
    const map = new Map<string, string>();
    classMatchings.forEach(m => {
      if (m.group) map.set(m.beneficiaryId, m.group);
    });
    return map;
  }, [classMatchings]);

  const discrepancies = useMemo(() => computeDiscrepancies({
    activeClients, clientMapByName, matchingsByClient, daysInMonth,
    plansByDate, recordsByDate, holidays, activeTemplate, dailyPlanTemplatesData, monthlyActivities,
    vouchers,
  }), [activeClients, plansByDate, recordsByDate, daysInMonth, holidays, matchingsByClient, clientMapByName, activeTemplate, dailyPlanTemplatesData, monthlyActivities, vouchers]);

  // 분류 규칙은 lib/slotCategory 한 곳에만 둔다 — 통계 화면과 규칙이 갈리면
  // 같은 달·같은 사람의 내부/외부/협력 시간이 두 화면에서 달라진다.
  const getSlotCategory = useMemo(() => makeGetSlotCategory(programs), [programs]);

  const reportData = useMemo(() => computeReportData({
    daysInMonth, selectedClient, plansByDate, recordsByDate, holidays, activeTemplate,
    matching, assignedStaff, getSlotCategory, beneficiaries, dailyPlanTemplatesData,
    discrepancies, monthlyActivities, cityHoursSettings, currentMonth,
  }), [daysInMonth, selectedClient, plansByDate, recordsByDate, holidays, activeTemplate, matching, assignedStaff, getSlotCategory, beneficiaries, dailyPlanTemplatesData, discrepancies, monthlyActivities, cityHoursSettings, currentMonth]);
  return {
    activeClients,
    client,
    assignedStaff,
    assignedStaffName,
    discrepancies,
    reportData
  };
}
