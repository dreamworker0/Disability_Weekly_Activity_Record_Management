import { describe, it, expect, vi, beforeEach } from 'vitest';

// 헬퍼가 의존하는 개별 도메인 fetch 모듈을 모킹해 오케스트레이션 로직만 검증한다.
vi.mock('../../lib/firestore/activityPlans', () => ({ getActivityPlansByMonth: vi.fn() }));
vi.mock('../../lib/firestore/activityRecords', () => ({ getActivityRecordsByMonth: vi.fn() }));
vi.mock('../../lib/firestore/beneficiaries', () => ({ getBeneficiaries: vi.fn() }));
vi.mock('../../lib/firestore/classMatchings', () => ({ getClassMatchings: vi.fn() }));
vi.mock('../../lib/firestore/programs', () => ({ getPrograms: vi.fn() }));
vi.mock('../../lib/firestore/users', () => ({ getOrganizationMembers: vi.fn() }));
vi.mock('../../lib/firestore/organizations', () => ({ getOrganization: vi.fn() }));
vi.mock('../../lib/firestore/voucherPayments', () => ({ getVoucherPaymentsByYearMonth: vi.fn() }));
vi.mock('../../lib/firestore/dailyPlanTemplates', () => ({ getDailyPlanTemplates: vi.fn() }));
vi.mock('../../lib/firestore/beneficiaryMonthlyActivities', () => ({ getBeneficiaryMonthlyActivitiesByMonth: vi.fn() }));
vi.mock('../../lib/firestore/cityHoursSettings', () => ({ getCityHoursSettings: vi.fn() }));
vi.mock('../../lib/firestore/holidays', () => ({ getCustomHolidays: vi.fn() }));
vi.mock('../../lib/holidayApi', () => ({ fetchPublicHolidays: vi.fn() }));

import { fetchMonthlyOrgData } from '../../lib/firestore/monthlyOrgData';
import { getActivityPlansByMonth } from '../../lib/firestore/activityPlans';
import { getActivityRecordsByMonth } from '../../lib/firestore/activityRecords';
import { getBeneficiaries } from '../../lib/firestore/beneficiaries';
import { getClassMatchings } from '../../lib/firestore/classMatchings';
import { getPrograms } from '../../lib/firestore/programs';
import { getOrganizationMembers } from '../../lib/firestore/users';
import { getOrganization } from '../../lib/firestore/organizations';
import { getVoucherPaymentsByYearMonth } from '../../lib/firestore/voucherPayments';
import { getDailyPlanTemplates } from '../../lib/firestore/dailyPlanTemplates';
import { getBeneficiaryMonthlyActivitiesByMonth } from '../../lib/firestore/beneficiaryMonthlyActivities';
import { getCityHoursSettings } from '../../lib/firestore/cityHoursSettings';
import { getCustomHolidays } from '../../lib/firestore/holidays';
import { fetchPublicHolidays } from '../../lib/holidayApi';

const ORG = 'org-1';
const YM = '2026-06';

beforeEach(() => {
  vi.clearAllMocks();
  // 기본 반환값(빈 데이터)을 지정해 호출 시 undefined 가 아니게 한다.
  vi.mocked(getActivityPlansByMonth).mockResolvedValue([]);
  vi.mocked(getActivityRecordsByMonth).mockResolvedValue([]);
  vi.mocked(getBeneficiaries).mockResolvedValue([]);
  vi.mocked(getClassMatchings).mockResolvedValue([]);
  vi.mocked(getPrograms).mockResolvedValue([]);
  vi.mocked(getOrganizationMembers).mockResolvedValue([] as never);
  vi.mocked(getOrganization).mockResolvedValue(null as never);
  vi.mocked(getVoucherPaymentsByYearMonth).mockResolvedValue([]);
  vi.mocked(getDailyPlanTemplates).mockResolvedValue([]);
  vi.mocked(getBeneficiaryMonthlyActivitiesByMonth).mockResolvedValue([]);
  vi.mocked(getCityHoursSettings).mockResolvedValue([]);
  vi.mocked(getCustomHolidays).mockResolvedValue([]);
  vi.mocked(fetchPublicHolidays).mockResolvedValue({});
});

describe('fetchMonthlyOrgData', () => {
  it('요청한 블록만 페칭하고 나머지는 호출/반환하지 않는다', async () => {
    const result = await fetchMonthlyOrgData(ORG, YM, { plans: true });

    expect(getActivityPlansByMonth).toHaveBeenCalledTimes(1);
    expect(getActivityPlansByMonth).toHaveBeenCalledWith(ORG, YM);
    // 요청하지 않은 블록은 호출되지 않아야 한다
    expect(getActivityRecordsByMonth).not.toHaveBeenCalled();
    expect(getBeneficiaries).not.toHaveBeenCalled();
    expect(getOrganization).not.toHaveBeenCalled();
    expect(fetchPublicHolidays).not.toHaveBeenCalled();
    // 반환값: 요청한 것만 정의
    expect(result.plans).toEqual([]);
    expect(result.records).toBeUndefined();
    expect(result.beneficiaries).toBeUndefined();
    expect(result.holidays).toBeUndefined();
  });

  it('customHolidays 요청 시 공공 공휴일과 커스텀 휴일을 병합한다', async () => {
    vi.mocked(fetchPublicHolidays).mockResolvedValue({ '2026-06-06': '현충일' });
    vi.mocked(getCustomHolidays).mockResolvedValue([
      { id: 'h1', date: '2026-06-15', name: '기관 휴무' },
    ] as never);

    const result = await fetchMonthlyOrgData(ORG, YM, { customHolidays: true });

    // customHolidays 는 publicHolidays 를 자동 포함한다
    expect(fetchPublicHolidays).toHaveBeenCalledWith(2026);
    expect(getCustomHolidays).toHaveBeenCalledWith(ORG);
    expect(result.holidays).toEqual({
      '2026-06-06': '현충일',
      '2026-06-15': '기관 휴무',
    });
  });

  it('publicHolidays 만 요청하면 커스텀 휴일은 가져오지 않는다', async () => {
    vi.mocked(fetchPublicHolidays).mockResolvedValue({ '2026-06-06': '현충일' });

    const result = await fetchMonthlyOrgData(ORG, YM, { publicHolidays: true });

    expect(fetchPublicHolidays).toHaveBeenCalledWith(2026);
    expect(getCustomHolidays).not.toHaveBeenCalled();
    expect(result.holidays).toEqual({ '2026-06-06': '현충일' });
  });

  it('커스텀 휴일이 공공 공휴일과 같은 날짜면 커스텀 값으로 덮어쓴다', async () => {
    vi.mocked(fetchPublicHolidays).mockResolvedValue({ '2026-06-06': '현충일' });
    vi.mocked(getCustomHolidays).mockResolvedValue([
      { id: 'h1', date: '2026-06-06', name: '기관 지정 휴무' },
    ] as never);

    const result = await fetchMonthlyOrgData(ORG, YM, { customHolidays: true });

    expect(result.holidays).toEqual({ '2026-06-06': '기관 지정 휴무' });
  });

  it('organization 이 없으면 null 을 반환한다', async () => {
    vi.mocked(getOrganization).mockResolvedValue(null as never);

    const result = await fetchMonthlyOrgData(ORG, YM, { organization: true });

    expect(result.organization).toBeNull();
  });

  it('공휴일 연도는 yearMonth 에서 파생한다', async () => {
    await fetchMonthlyOrgData(ORG, '2024-12', { publicHolidays: true });
    expect(fetchPublicHolidays).toHaveBeenCalledWith(2024);
  });

  it('여러 블록을 함께 요청하면 모두 페칭해 매핑한다', async () => {
    vi.mocked(getActivityPlansByMonth).mockResolvedValue([{ id: 'p1' }] as never);
    vi.mocked(getVoucherPaymentsByYearMonth).mockResolvedValue([{ id: 'v1' }] as never);
    vi.mocked(getDailyPlanTemplates).mockResolvedValue([{ id: 't1' }] as never);

    const result = await fetchMonthlyOrgData(ORG, YM, {
      plans: true,
      vouchers: true,
      templates: true,
    });

    expect(result.plans).toEqual([{ id: 'p1' }]);
    expect(result.vouchers).toEqual([{ id: 'v1' }]);
    expect(result.templates).toEqual([{ id: 't1' }]);
    // 요청하지 않은 블록은 undefined
    expect(result.beneficiaries).toBeUndefined();
    expect(result.cityHoursSettings).toBeUndefined();
  });
});
