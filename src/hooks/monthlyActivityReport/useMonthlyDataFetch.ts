import { useState, useEffect } from 'react';
import { format } from 'date-fns';
import { getVoucherPaymentsByYearMonth } from '../../lib/firestore/voucherPayments';
import { getActivityPlansByMonth } from '../../lib/firestore/activityPlans';
import { getActivityRecordsByMonth } from '../../lib/firestore/activityRecords';
import { getBeneficiaries } from '../../lib/firestore/beneficiaries';
import { getOrganizationMembers } from '../../lib/firestore/users';
import { getPrograms } from '../../lib/firestore/programs';
import { getClassMatchings } from '../../lib/firestore/classMatchings';
import { getOrganization } from '../../lib/firestore/organizations';
import { getDailyPlanTemplates } from '../../lib/firestore/dailyPlanTemplates';
import { getBeneficiaryMonthlyActivitiesByMonth } from '../../lib/firestore/beneficiaryMonthlyActivities';
import { getCityHoursSettings } from '../../lib/firestore/cityHoursSettings';
import { fetchPublicHolidays } from '../../lib/holidayApi';
import type { ActivityPlan } from '../../types/activityPlan';
import type { ActivityRecord } from '../../types/activityRecord';
import type { Beneficiary } from '../../types/beneficiary';
import type { User as AppUser } from '../../types/user';
import type { Program } from '../../types/program';
import type { ClassMatching } from '../../types/classMatching';
import type { Organization } from '../../types/organization';
import type { VoucherPayment } from '../../types/voucherPayment';
import type { DailyPlanTemplate } from '../../types/dailyPlanTemplate';
import type { BeneficiaryMonthlyActivity } from '../../types/beneficiaryMonthlyActivity';
import type { CityHoursSetting } from '../../types/cityHoursSetting';
import { userSchema } from '../../schemas/user';
import { organizationSchema } from '../../schemas/organization';
import { fromFirestore } from '../../schemas/common';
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
  const [vouchers, setVouchers] = useState<VoucherPayment[]>([]);
  const [dailyPlanTemplatesData, setDailyPlanTemplatesData] = useState<DailyPlanTemplate[]>([]);
  const [monthlyActivities, setMonthlyActivities] = useState<BeneficiaryMonthlyActivity[]>([]);
  const [cityHoursSettings, setCityHoursSettings] = useState<CityHoursSetting[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const fetchData = async () => {
      if (!organizationId) return;
      try {
        setLoading(true);
        const yearMonth = format(currentMonth, 'yyyy-MM');
        
        const [planData, recordData, benData, matchData, progData, empData, holidayData, orgData, voucherData, tmplData, monthlyActivitiesData, cityHoursData] = await Promise.all([
          getActivityPlansByMonth(organizationId, yearMonth),
          getActivityRecordsByMonth(organizationId, yearMonth),
          getBeneficiaries(organizationId),
          getClassMatchings(organizationId, yearMonth),
          getPrograms(organizationId),
          getOrganizationMembers(organizationId),
          fetchPublicHolidays(currentMonth.getFullYear()),
          getOrganization(organizationId),
          getVoucherPaymentsByYearMonth(organizationId, yearMonth),
          getDailyPlanTemplates(organizationId),
          getBeneficiaryMonthlyActivitiesByMonth(organizationId, yearMonth),
          getCityHoursSettings(organizationId)
        ]);
        
        setPlans(planData);
        setRecords(recordData);
        setBeneficiaries(benData.filter(b => b.isActive));
        setClassMatchings(matchData);
        setPrograms(progData);
        setEmployees(empData.map(d => fromFirestore(d, userSchema) as AppUser));
        setHolidays(holidayData);
        setOrganization(orgData ? fromFirestore(orgData, organizationSchema) as Organization : null);
        setVouchers(voucherData);
        setDailyPlanTemplatesData(tmplData);
        setMonthlyActivities(monthlyActivitiesData);
        setCityHoursSettings(cityHoursData);
      } catch (error) {
        { logger.error('Error fetching data:', error); toast.error('Error fetching data:'); };
        toast.error('데이터를 불러오지 못했습니다.');
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [currentMonth, organizationId]);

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
    vouchers,
    dailyPlanTemplatesData,
    monthlyActivities,
    cityHoursSettings,
    loading
  };
}
