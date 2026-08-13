import { useState, useEffect, useCallback } from 'react';
import { useAuth } from './useAuth';
import { format } from 'date-fns';
import { fetchMonthlyOrgData } from '../lib/firestore/monthlyOrgData';
import type { ActivityPlan } from '../types/activityPlan';
import type { Beneficiary } from '../types/beneficiary';
import type { ClassMatching } from '../types/classMatching';
import type { ActivityRecord } from '../types/activityRecord';
import type { DailyPlanTemplate } from '../types/dailyPlanTemplate';
import type { BeneficiaryMonthlyActivity } from '../types/beneficiaryMonthlyActivity';
import { getActivityRecordsByBeneficiariesAndDate } from '../lib/firestore/activityRecords';
import { getOrgMemberDirectory } from '../lib/firestore/users';
import { toast } from '../lib/notify';
import { logger } from '../lib/logger';

const membersCache: Record<string, { data: Awaited<ReturnType<typeof getOrgMemberDirectory>>, timestamp: number }> = {};
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
let cacheOwnerUid: string | undefined; // 캐시를 채운 세션(uid) — 계정 전환 시 이전 세션 데이터 폐기용

async function getCachedMembers(orgId: string, ownerUid: string) {
  // 로그아웃/계정 전환으로 세션(uid)이 바뀌면 이전 세션의 모듈 캐시를 즉시 폐기해 stale 데이터가 남지 않게 한다.
  if (cacheOwnerUid !== ownerUid) {
    for (const k of Object.keys(membersCache)) delete membersCache[k];
    cacheOwnerUid = ownerUid;
  }
  const nowMs = Date.now();
  if (membersCache[orgId] && (nowMs - membersCache[orgId].timestamp) < CACHE_TTL_MS) {
    return membersCache[orgId].data;
  }
  const members = await getOrgMemberDirectory(orgId);
  // 기관에는 최소 한 명(관리자)이 있으므로 빈 목록은 조회 실패다(디렉터리는 실패해도
  // 던지지 않고 빈 배열을 준다). 그것을 5분간 캐시하면 순간 장애가 5분짜리 이름 실종이
  // 되므로 캐시하지 않고 다음 진입에서 다시 시도하게 둔다.
  if (members.length > 0) {
    membersCache[orgId] = { data: members, timestamp: nowMs };
  }
  return members;
}

export function useTodayDashboard(targetDate: Date = new Date()) {
  const { userData } = useAuth();
  const [isLoading, setIsLoading] = useState(true);
  const [plans, setPlans] = useState<ActivityPlan[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<Record<string, Beneficiary>>({});
  const [myMatchings, setMyMatchings] = useState<ClassMatching[]>([]);
  const [myGroups, setMyGroups] = useState<string[]>([]);
  const [todayRecords, setTodayRecords] = useState<ActivityRecord[]>([]);
  const [holidays, setHolidays] = useState<Record<string, string>>({});
  const [templates, setTemplates] = useState<DailyPlanTemplate[]>([]);
  const [employees, setEmployees] = useState<Record<string, string>>({});
  const [monthlyActivities, setMonthlyActivities] = useState<BeneficiaryMonthlyActivity[]>([]);

  const targetDateStr = format(targetDate, 'yyyy-MM-dd');

  const fetchData = useCallback(async () => {
    const userId = userData?.uid || userData?.id;
    
    if (!userData?.organizationId || !userId) {
      setIsLoading(false);
      return;
    }
    try {
      setIsLoading(true);
      const todayStr = targetDateStr;
      const yearMonthStr = targetDateStr.substring(0, 7);
      
      // members 는 대시보드 전용 5분 캐시(getCachedMembers)를 유지하기 위해 헬퍼와 분리해 병렬 실행한다.
      // users 직접 조회는 admin/superAdmin 전용이라(firestore.rules) 직원은
      // getOrgMemberDirectory 가 연락처 없는 로스터로 대신 받아온다 — 작성자명이 실제 이름으로 뜬다.
      // (맵이 비어도 BeneficiaryList 는 '나'/'타 직원' 으로 안전하게 폴백한다.)
      const [data, members] = await Promise.all([
        fetchMonthlyOrgData(userData.organizationId, yearMonthStr, {
          plans: true,
          beneficiaries: true,
          classMatchings: true,
          publicHolidays: true,
          templates: true,
          monthlyActivities: true,
        }),
        getCachedMembers(userData.organizationId, userId),
      ]);
      const allPlans = data.plans ?? [];
      const benList = data.beneficiaries ?? [];
      const matchings = data.classMatchings ?? [];
      const holidayMap = data.holidays ?? {};
      const templateList = data.templates ?? [];
      const monthlyActs = data.monthlyActivities ?? [];

      setTemplates(templateList);
      setHolidays(holidayMap);
      setMonthlyActivities(monthlyActs);

      const empMap: Record<string, string> = {};
      members.forEach(m => {
        empMap[m.uid || m.id || ''] = m.name;
      });
      setEmployees(empMap);

      // 내가 담당하는 반에 속한 이용자 ID 목록 추출 (먼저 계산)
      const myGroupSetEarly = new Set<string>();
      matchings.forEach(m => {
        if (!m.group) return;
        const ids: string[] = (m.staffIds && m.staffIds.length > 0)
          ? m.staffIds
          : (m.staffId ? [m.staffId] : []);
        if (ids.includes(userId)) myGroupSetEarly.add(m.group);
      });
      const myGroupsEarly = Array.from(myGroupSetEarly);
      const myBeneficiaryIds = matchings
        .filter(m => m.group && myGroupsEarly.includes(m.group))
        .map(m => m.beneficiaryId)
        .filter((id, idx, arr) => arr.indexOf(id) === idx); // 중복 제거

      // 같은 반 이용자 전체 기록 조회 (날짜 기준)
      // 인덱스 빌드 중(failed-precondition)이면 빈 배열로 폴백
      let groupRecords: Awaited<ReturnType<typeof getActivityRecordsByBeneficiariesAndDate>> = [];
      try {
        groupRecords = await getActivityRecordsByBeneficiariesAndDate(
          userData.organizationId,
          myBeneficiaryIds,
          todayStr
        );
      } catch (indexErr: unknown) {
        const msg = indexErr instanceof Error ? indexErr.message : String(indexErr);
        if (msg.includes('currently building') || msg.includes('requires an index')) {
          // 인덱스 빌드 중 — 조용히 무시하고 빈 배열 유지
          console.info('[useTodayDashboard] 인덱스 빌드 중 — 활동 기록 조회 스킵 (잠시 후 자동 해결)');
        } else {
          throw indexErr; // 다른 에러는 그대로 던짐
        }
      }
      setTodayRecords(groupRecords);

      const benMap = benList.reduce((acc, b) => {
        acc[b.id] = b;
        return acc;
      }, {} as Record<string, Beneficiary>);
      setBeneficiaries(benMap);

      // 직원이 담당하는 반(group) 목록 추출
      // staffIds 배열(복수 담당인력)을 우선 확인하고, 없으면 staffId 단일값으로 폴백
      // 반의 이용자 중 한 명이라도 해당 직원이 staffIds에 포함되어 있으면 그 반의 담당자로 판단
      const myGroupSet = new Set<string>();
      matchings.forEach(m => {
        if (!m.group) return;
        // staffIds 배열 우선
        const ids: string[] = (m.staffIds && m.staffIds.length > 0)
          ? m.staffIds
          : (m.staffId ? [m.staffId] : []);
        if (ids.includes(userId)) {
          myGroupSet.add(m.group);
        }
      });
      const myGroups = Array.from(myGroupSet);

      // 활동 계획 필터링: 내가 직접 담당자(staffUid)로 지정되었거나, 내가 담당하는 반(group)의 일정인 경우
      const todayPlans = allPlans.filter(p => 
        p.date === todayStr && 
        (p.staffUid === userId || (p.group && myGroups.includes(p.group)))
      );
      
      // 커스텀 정렬: 지정된 timeSlot 우선 정렬 후 startTime 정렬
      const timeSlotOrder = [
        '송영1',
        '오전프',
        '점심',
        '오후프1',
        '오후프2',
        '송영2'
      ];
      
      todayPlans.sort((a, b) => {
        const indexA = timeSlotOrder.indexOf(a.timeSlot || '');
        const indexB = timeSlotOrder.indexOf(b.timeSlot || '');
        
        if (indexA !== -1 && indexB !== -1) {
          if (indexA !== indexB) return indexA - indexB;
        } else if (indexA !== -1) {
          return -1;
        } else if (indexB !== -1) {
          return 1;
        }
        
        return (a.startTime || '').localeCompare(b.startTime || '');
      });

      setPlans(todayPlans);

      // 1. 내가 담당하는 반(group)에 속한 경우 (해당 반 전체 포함)
      // 2. 반이 배정되지 않은(미배정) 경우에 한하여, 개별적으로 내 uid/id가 staffId로 지정된 경우 포함
      // 이렇게 해야 다른 반(예: C반)에 소속된 특정 이용자에게 과거 담당자 ID가 남아있어 내 화면에 뜨는 버그를 방지할 수 있습니다.
      const mine = matchings.filter(m => 
        (m.group && myGroups.includes(m.group)) || 
        (!m.group && m.staffId === userId)
      );
      
      setMyMatchings(mine);
      setMyGroups(myGroups);

    } catch (err) {
      logger.error(err);
      toast.error('오류가 발생했습니다.');
    } finally {
      setIsLoading(false);
    }
  }, [userData, targetDateStr]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  return { isLoading, plans, beneficiaries, myMatchings, myGroups, todayRecords, holidays, templates, employees, monthlyActivities, refresh: fetchData, fetchedDateStr: targetDateStr };
}
