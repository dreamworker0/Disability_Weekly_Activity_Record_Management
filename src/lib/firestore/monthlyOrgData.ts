/**
 * monthlyOrgData — 월별 조직 데이터 일괄 페칭 헬퍼
 *
 * 여러 화면(활동기록/활동계획/바우처/월간보고서/오늘 대시보드/엑셀 업로드)이 같은
 * 조직·월 단위 데이터 블록을 각자 독립적으로 가져오던 중복을 제거한다.
 *
 * - 요청한 블록만 **단일 Promise.all** 로 병렬 페칭한다(순차 await 제거).
 * - 공휴일(공공 API)+커스텀 휴일 병합을 한 곳에서 처리한다.
 * - 원천 함수가 컨버터로 이미 안전 파싱하므로 여기서는 추가 파싱하지 않는다.
 *
 * 필터링(isActive/disabledAt 등)·상태 관리·refetch 는 각 소비처가 그대로 담당한다.
 * 이 헬퍼는 "어떤 블록을 병렬로 가져올지"만 책임진다.
 */
import { getActivityPlansByMonth } from './activityPlans';
import { getActivityRecordsByMonth } from './activityRecords';
import { getBeneficiaries } from './beneficiaries';
import { getClassMatchings } from './classMatchings';
import { getPrograms } from './programs';
// 관리자 메뉴를 위임받은 직원도 이 헬퍼로 화면을 그리므로, users 직접 조회가 아니라
// 권한에 맞는 경로를 고르는 디렉터리를 쓴다(직원은 연락처 없는 로스터를 받는다).
import { getOrgMemberDirectory } from './users';
import { getOrganization } from './organizations';
import { getDailyPlanTemplates } from './dailyPlanTemplates';
import { getBeneficiaryMonthlyActivitiesByMonth } from './beneficiaryMonthlyActivities';
import { getCityHoursSettings } from './cityHoursSettings';
import { getScheduleSettings } from './scheduleSettings';
import { getVoucherPaymentsByYearMonth } from './voucherPayments';
import { getCustomHolidays } from './holidays';
import { fetchPublicHolidays } from '../holidayApi';

import type { ActivityPlan } from '../../types/activityPlan';
import type { ActivityRecord } from '../../types/activityRecord';
import type { Beneficiary } from '../../types/beneficiary';
import type { ClassMatching } from '../../types/classMatching';
import type { Program } from '../../types/program';
import type { User } from '../../types/user';
import type { Organization } from '../../types/organization';
import type { DailyPlanTemplate } from '../../types/dailyPlanTemplate';
import type { BeneficiaryMonthlyActivity } from '../../types/beneficiaryMonthlyActivity';
import type { CityHoursSetting } from '../../types/cityHoursSetting';
import type { ScheduleSetting } from '../../types/scheduleSetting';
import type { VoucherPayment } from '../../types/voucherPayment';

/** 가져올 데이터 블록 선택 옵션 (요청한 블록만 페칭/반환된다) */
export interface MonthlyOrgDataOptions {
  plans?: boolean;
  records?: boolean;
  beneficiaries?: boolean;
  classMatchings?: boolean;
  programs?: boolean;
  members?: boolean;
  /** 공공 API 공휴일만으로 holidays 맵 구성 */
  publicHolidays?: boolean;
  /** 커스텀 휴일까지 병합 (publicHolidays 도 자동 포함) */
  customHolidays?: boolean;
  organization?: boolean;
  templates?: boolean;
  monthlyActivities?: boolean;
  cityHours?: boolean;
  /** 주말·공휴일 제외 설정 이력 (월별 유효 설정 판단용) */
  scheduleSettings?: boolean;
  /** 바우처 결제 내역 (활동 기록지 대조용) */
  vouchers?: boolean;
}

/** 요청한 블록만 정의된다. 정의되지 않은 필드는 요청하지 않은 것이다. */
export interface MonthlyOrgData {
  plans?: ActivityPlan[];
  records?: ActivityRecord[];
  beneficiaries?: Beneficiary[];
  classMatchings?: ClassMatching[];
  programs?: Program[];
  members?: User[];
  /** 'YYYY-MM-DD' → 휴일명 */
  holidays?: Record<string, string>;
  organization?: Organization | null;
  templates?: DailyPlanTemplate[];
  monthlyActivities?: BeneficiaryMonthlyActivity[];
  cityHoursSettings?: CityHoursSetting[];
  scheduleSettings?: ScheduleSetting[];
  vouchers?: VoucherPayment[];
}

// ---------------------------------------------------------------------------
// 마지막 페칭 결과 스냅샷 (stale-while-revalidate 용)
//
// fetchMonthlyOrgData 는 항상 서버에서 새로 가져온다(정합성 불변). 결과를 블록
// 단위로 보관해 두어, 화면 재진입 시 peekMonthlyOrgData 로 마지막 결과를 즉시
// 그리고 백그라운드 재검증으로 갱신할 수 있게 한다. 스냅샷만으로 렌더를 끝내면
// 안 되고, peek 히트 시에도 반드시 fetchMonthlyOrgData 를 이어서 호출해야 한다.
// ---------------------------------------------------------------------------

/** 이 나이를 넘긴 스냅샷은 peek 미스로 처리한다 */
const SNAPSHOT_MAX_AGE_MS = 30 * 60_000;
/** 보관할 조직·월 스냅샷 수 상한 (메모리 보호) */
const SNAPSHOT_MAX_ENTRIES = 6;

type SnapshotBlocks = Map<string, { data: unknown; at: number }>;
/** key: `${orgId}|${yearMonth}` */
const snapshots = new Map<string, SnapshotBlocks>();

/** options 가 요구하는 스냅샷 블록 키 목록 */
function requestedBlockKeys(options: MonthlyOrgDataOptions): string[] {
  const keys: string[] = [];
  if (options.plans) keys.push('plans');
  if (options.records) keys.push('records');
  if (options.beneficiaries) keys.push('beneficiaries');
  if (options.classMatchings) keys.push('classMatchings');
  if (options.programs) keys.push('programs');
  if (options.members) keys.push('members');
  if (options.organization) keys.push('organization');
  if (options.templates) keys.push('templates');
  if (options.monthlyActivities) keys.push('monthlyActivities');
  if (options.cityHours) keys.push('cityHoursSettings');
  if (options.scheduleSettings) keys.push('scheduleSettings');
  if (options.vouchers) keys.push('vouchers');
  // 휴일 맵은 커스텀 병합 여부에 따라 내용이 달라지므로 별도 키로 구분한다.
  if (options.customHolidays) keys.push('holidays:custom');
  else if (options.publicHolidays) keys.push('holidays:public');
  return keys;
}

function storeSnapshot(
  orgId: string,
  yearMonth: string,
  options: MonthlyOrgDataOptions,
  result: MonthlyOrgData,
): void {
  const key = `${orgId}|${yearMonth}`;
  let blocks = snapshots.get(key);
  if (!blocks) {
    // 오래된 항목부터 비워 상한 유지 (Map 은 삽입 순서를 보존한다)
    while (snapshots.size >= SNAPSHOT_MAX_ENTRIES) {
      const oldest = snapshots.keys().next().value;
      if (oldest === undefined) break;
      snapshots.delete(oldest);
    }
    blocks = new Map();
    snapshots.set(key, blocks);
  }
  const at = Date.now();
  for (const blockKey of requestedBlockKeys(options)) {
    const data = blockKey.startsWith('holidays')
      ? result.holidays
      : result[blockKey as keyof MonthlyOrgData];
    blocks.set(blockKey, { data, at });
  }
}

/**
 * 마지막 fetchMonthlyOrgData 결과를 동기적으로 돌려준다 (서버 조회 없음).
 * 요청한 블록이 하나라도 없거나 SNAPSHOT_MAX_AGE_MS 를 넘겼으면 null.
 */
export function peekMonthlyOrgData(
  orgId: string,
  yearMonth: string,
  options: MonthlyOrgDataOptions,
): MonthlyOrgData | null {
  const blocks = snapshots.get(`${orgId}|${yearMonth}`);
  if (!blocks) return null;
  const now = Date.now();
  const result: MonthlyOrgData = {};
  for (const blockKey of requestedBlockKeys(options)) {
    const entry = blocks.get(blockKey);
    if (!entry || now - entry.at > SNAPSHOT_MAX_AGE_MS) return null;
    if (blockKey.startsWith('holidays')) {
      result.holidays = entry.data as Record<string, string>;
    } else {
      (result as Record<string, unknown>)[blockKey] = entry.data;
    }
  }
  return result;
}

/** 테스트 전용: 스냅샷 저장소 초기화 */
export function clearMonthlyOrgDataSnapshots(): void {
  snapshots.clear();
}

/**
 * 특정 월 스냅샷을 무효화한다.
 * 날짜 단위 부분 재조회로 화면 상태만 갱신한 경우, 메모리 스냅샷은 mutation 이전
 * 데이터로 남으므로 비워서 다음 진입 시 옛 데이터가 깜빡이지 않게 한다.
 */
export function invalidateMonthlyOrgDataSnapshot(orgId: string, yearMonth: string): void {
  snapshots.delete(`${orgId}|${yearMonth}`);
}

/**
 * 월별 조직 데이터를 옵션에 명시된 블록만 병렬로 가져온다.
 * @param orgId 조직 ID
 * @param yearMonth 'YYYY-MM'
 * @param fetchOpts.source 'cache' 면 대용량 블록(plans·records)을 Firestore 로컬(IndexedDB)
 *   캐시에서만 읽는다 — 콜드 로딩의 첫 화면용. 캐시 결과는 최신이 아닐 수 있으므로
 *   메모리 스냅샷에 저장하지 않으며, 호출 측은 반드시 서버 페칭으로 후속 갱신해야 한다.
 */
export async function fetchMonthlyOrgData(
  orgId: string,
  yearMonth: string,
  options: MonthlyOrgDataOptions,
  fetchOpts?: { source?: 'server' | 'cache' },
): Promise<MonthlyOrgData> {
  const year = parseInt(yearMonth.slice(0, 4), 10);
  const wantHolidays = options.publicHolidays || options.customHolidays;
  const fromCache = fetchOpts?.source === 'cache';

  const [
    plans,
    records,
    beneficiaries,
    classMatchings,
    programs,
    members,
    organization,
    templates,
    monthlyActivities,
    cityHoursSettings,
    scheduleSettings,
    vouchers,
    publicHolidays,
    customHolidays,
  ] = await Promise.all([
    options.plans ? (fromCache ? getActivityPlansByMonth(orgId, yearMonth, { fromCache: true }) : getActivityPlansByMonth(orgId, yearMonth)) : undefined,
    options.records ? (fromCache ? getActivityRecordsByMonth(orgId, yearMonth, { fromCache: true }) : getActivityRecordsByMonth(orgId, yearMonth)) : undefined,
    options.beneficiaries ? getBeneficiaries(orgId) : undefined,
    options.classMatchings ? getClassMatchings(orgId, yearMonth) : undefined,
    options.programs ? getPrograms(orgId) : undefined,
    options.members ? getOrgMemberDirectory(orgId) : undefined,
    options.organization ? getOrganization(orgId) : undefined,
    options.templates ? getDailyPlanTemplates(orgId) : undefined,
    options.monthlyActivities ? getBeneficiaryMonthlyActivitiesByMonth(orgId, yearMonth) : undefined,
    options.cityHours ? getCityHoursSettings(orgId) : undefined,
    options.scheduleSettings ? getScheduleSettings(orgId) : undefined,
    options.vouchers ? getVoucherPaymentsByYearMonth(orgId, yearMonth) : undefined,
    wantHolidays ? fetchPublicHolidays(year) : undefined,
    options.customHolidays ? getCustomHolidays(orgId) : undefined,
  ]);

  const result: MonthlyOrgData = {};
  if (options.plans) result.plans = plans;
  if (options.records) result.records = records;
  if (options.beneficiaries) result.beneficiaries = beneficiaries;
  if (options.classMatchings) result.classMatchings = classMatchings;
  if (options.programs) result.programs = programs;
  if (options.members) result.members = members;
  if (options.organization) result.organization = organization ?? null;
  if (options.templates) result.templates = templates;
  if (options.monthlyActivities) result.monthlyActivities = monthlyActivities;
  if (options.cityHours) result.cityHoursSettings = cityHoursSettings;
  if (options.scheduleSettings) result.scheduleSettings = scheduleSettings;
  if (options.vouchers) result.vouchers = vouchers;

  if (wantHolidays) {
    const map: Record<string, string> = { ...(publicHolidays ?? {}) };
    if (options.customHolidays && customHolidays) {
      customHolidays.forEach(h => { map[h.date] = h.name; });
    }
    result.holidays = map;
  }

  // 캐시 모드 결과는 최신이 아닐 수 있으므로 스냅샷(SWR용 메모리 캐시)에 저장하지 않는다.
  if (!fromCache) storeSnapshot(orgId, yearMonth, options, result);
  return result;
}
