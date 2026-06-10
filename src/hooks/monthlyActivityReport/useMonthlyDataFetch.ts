import { useState, useEffect, useCallback } from 'react';
import { format } from 'date-fns';
import { fetchMonthlyOrgData } from '../../lib/firestore/monthlyOrgData';
import type { ActivityPlan } from '../../types/activityPlan';
import type { ActivityRecord } from '../../types/activityRecord';
import type { Beneficiary } from '../../types/beneficiary';
import type { User as AppUser } from '../../types/user';
import type { Program } from '../../types/program';
import type { ClassMatching } from '../../types/classMatching';
import type { Organization } from '../../types/organization';

import type { DailyPlanTemplate } from '../../types/dailyPlanTemplate';
import type { BeneficiaryMonthlyActivity } from '../../types/beneficiaryMonthlyActivity';
import type { CityHoursSetting } from '../../types/cityHoursSetting';
import type { VoucherPayment } from '../../types/voucherPayment';
import toast from 'react-hot-toast';
import { logger } from '../../lib/logger';

export function useMonthlyDataFetch(organizationId: string | undefined, currentMonth: Date) {
  const [plans, setPlans] = useState<ActivityPlan[]>([]);
  const [records, setRecords] = useState<ActivityRecord[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [classMatchings, setClassMatchings] = useState<ClassMatching[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [employees, setEmployees] = useState<AppUser[]>([]);
  const [holidays, setHolidays] = useState<Record<string, string>>({});
  const [organization, setOrganization] = useState<Organization | null>(null);

  const [dailyPlanTemplatesData, setDailyPlanTemplatesData] = useState<DailyPlanTemplate[]>([]);
  const [monthlyActivities, setMonthlyActivities] = useState<BeneficiaryMonthlyActivity[]>([]);
  const [cityHoursSettings, setCityHoursSettings] = useState<CityHoursSetting[]>([]);
  const [vouchers, setVouchers] = useState<VoucherPayment[]>([]);
  const [loading, setLoading] = useState(false);

  const fetchData = useCallback(async () => {
      if (!organizationId) return;
      try {
        setLoading(true);
        const yearMonth = format(currentMonth, 'yyyy-MM');

        const data = await fetchMonthlyOrgData(organizationId, yearMonth, {
          plans: true,
          records: true,
          beneficiaries: true,
          classMatchings: true,
          programs: true,
          members: true,
          publicHolidays: true,
          organization: true,

          templates: true,
          monthlyActivities: true,
          cityHours: true,
          vouchers: true,
        });

        setPlans(data.plans ?? []);
        setRecords(data.records ?? []);
        // 과거 월 기록지 출력을 위해 비활성(탈퇴) 이용자도 포함한다.
        // 단, 해당 월보다 나중에 등록된 이용자는 그 달에 존재하지 않았으므로 제외.
        setBeneficiaries((data.beneficiaries ?? []).filter(b => {
          if (b.isActive) return true;
          if (!b.registrationDate) return true;
          return b.registrationDate.substring(0, 7) <= yearMonth;
        }));
        setClassMatchings(data.classMatchings ?? []);
        setPrograms(data.programs ?? []);
        setEmployees(data.members ?? []);
        setHolidays(data.holidays ?? {});
        setOrganization(data.organization ?? null);

        setDailyPlanTemplatesData(data.templates ?? []);
        setMonthlyActivities(data.monthlyActivities ?? []);
        setCityHoursSettings(data.cityHoursSettings ?? []);
        setVouchers(data.vouchers ?? []);
      } catch (error) {
        logger.error('Error fetching data:', error);
        toast.error('데이터를 불러오지 못했습니다.');
      } finally {
        setLoading(false);
      }
  }, [currentMonth, organizationId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  return {
    plans,
    records,
    setRecords,
    beneficiaries,
    classMatchings,
    programs,
    employees,
    holidays,
    organization,

    dailyPlanTemplatesData,
    monthlyActivities,
    cityHoursSettings,
    vouchers,
    loading,
    refetch: fetchData
  };
}
