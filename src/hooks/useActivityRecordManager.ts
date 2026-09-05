import { useState, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useDebouncedMonthEffect } from './useDebouncedMonthEffect';
import { format } from 'date-fns';
import { useAuth } from './useAuth';
import { useAuditView } from './useAuditView';
import { fetchMonthlyOrgData, peekMonthlyOrgData } from '../lib/firestore/monthlyOrgData';
import type { MonthlyOrgData, MonthlyOrgDataOptions } from '../lib/firestore/monthlyOrgData';
import { useMonthlyActivityRecords } from './firestore/useActivityRecords';
import { useBeneficiaries } from './firestore/useBeneficiaries';
import { useActivityCalendarView } from './activityRecord/useActivityCalendarView';
import type { ScheduleSetting } from '../types/scheduleSetting';
import { useExclusionSettings } from './activityRecord/useExclusionSettings';
import {
  useCommonProgramInsert,
  type CommonProgramInsertPreview,
  type CommonProgramChangeParams,
} from './activityRecord/useCommonProgramInsert';
import { useActivityRecordPopovers } from './activityRecord/useActivityRecordPopovers';
import { confirmActivityRecord, unconfirmActivityRecord } from '../lib/firestore/activityRecords';
import type { ActivityRecordFormData } from '../types/activityRecord';
import type { Program } from '../types/program';
import { toast } from '../lib/notify';
import type { ActivityPlan } from '../types/activityPlan';
import type { ClassMatching } from '../types/classMatching';
import type { User as AppUser } from '../types/user';

import type { ActivityRecord } from '../types/activityRecord';
import type { BeneficiaryMonthlyActivity } from '../types/beneficiaryMonthlyActivity';
import { logger } from '../lib/logger';

const REQUIRED_SLOTS = ['오전송영', '오전', '점심', '오후1', '오후2', '오후송영'];

// records 는 별도 실시간 구독(useMonthlyActivityRecords)이 담당하므로 여기서 제외한다.
const FETCH_OPTIONS: MonthlyOrgDataOptions = {
  plans: true,

  templates: true,
  monthlyActivities: true,
  classMatchings: true,
  organization: true,
  members: true,
  customHolidays: true,
  // 주말·공휴일 제외 설정은 월별 이력이 우선한다 (설정 화면이 쓰는 곳)
  scheduleSettings: true,
  // 공통 프로그램 변경 시 분류표 미등록 여부 판별에 사용 (getPrograms 캐시 공유)
  programs: true,
};


export type { CommonProgramInsertPreview, CommonProgramChangeParams };

export function useActivityRecordManager() {
  const { userData } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const focusUserId = searchParams.get('focusUserId');
  const focusMonth = searchParams.get('month');
  const openModalDate = searchParams.get('openDate');
  
  const [plans, setPlans] = useState<ActivityPlan[]>([]);
  const [classMatchings, setClassMatchings] = useState<ClassMatching[]>([]);
  const [employees, setEmployees] = useState<AppUser[]>([]);
  const [holidays, setHolidays] = useState<Record<string, string>>({});
  // 주말·공휴일 제외 설정(월별 이력 + 레거시 폴백)은 한 훅이 소유한다 — 폴백을 빠뜨린
  // 호출부가 생기면 이력이 없는 기관에서 주말이 조용히 근무일로 보인다.
  const { setScheduleSettings, setLegacyExclusion, resolveExclusion } = useExclusionSettings();
  const [dailyPlanTemplate, setDailyPlanTemplate] = useState<{ id: string; name: string; startTime: string; endTime: string; }[] | undefined>(undefined);

  const [dailyPlanTemplatesData, setDailyPlanTemplatesData] = useState<import('../types/dailyPlanTemplate').DailyPlanTemplate[]>([]);
  const [monthlyActivities, setMonthlyActivities] = useState<BeneficiaryMonthlyActivity[]>([]);
  const [programObjects, setProgramObjects] = useState<Program[]>([]);
  const [loading, setLoading] = useState(false);

  // 분류표(programs) 등록 여부 판별용 이름 집합 — 활성/비활성 전체 기준.
  // 보고서 매칭(getSlotCategory)·사용자 입력(trim)과 일관되게 trim 후 비교한다.
  const knownProgramNames = useMemo(
    () => new Set(programObjects.map(p => p.subCategory.trim()).filter(Boolean)),
    [programObjects]
  );

  // 달력 뷰(현재 월·뷰 타입·표시 날짜·이동) — 표시 월에 유효한 제외 설정을 함께 확정한다.
  const {
    excludeWeekends, excludeHolidays,
    currentMonth, setCurrentMonth, viewType, setViewType, displayDays, WEEKDAYS,
    gridColsClass, colsCount, commonProgramDateBounds, handlePrevMonth, handleNextMonth,
  } = useActivityCalendarView(focusMonth, resolveExclusion);

  const orgSettings = useMemo(
    () => ({ excludeWeekends, excludeHolidays, dailyPlanTemplate }),
    [excludeWeekends, excludeHolidays, dailyPlanTemplate]
  );

  const yearMonth = format(currentMonth, 'yyyy-MM');
  const { records, setRecords } = useMonthlyActivityRecords(userData?.organizationId || undefined, yearMonth);
  const { beneficiaries: rawBeneficiaries } = useBeneficiaries(userData?.organizationId || undefined);
  // 렌더마다 새 배열이 되면 activeClients useMemo와 memo된 달력 셀들이 전부 무효화된다.
  const beneficiaries = useMemo(() => rawBeneficiaries.filter(b => b.isActive), [rawBeneficiaries]);

  // 접속기록 — 활동기록에는 건강·행동 서술(민감정보)이 들어간다.
  // 월 단위 대량조회라 월(조회 조건)이 바뀔 때마다 1건씩 남는다.
  useAuditView({
    resource: 'activityRecords',
    screen: 'ActivityRecordManager',
    subjectIds: beneficiaries.map(b => b.id),
    queryCond: yearMonth,
    enabled: beneficiaries.length > 0,
  });

  const [filterTypes, setFilterTypes] = useState<string[]>(['all']);

  // pending_review 기록 총 건수 (탭 뱃지용). 결석은 확인 대상이 아니므로 제외한다.
  const pendingReviewCount = records.filter(r => r.status !== 'completed' && r.status !== 'hidden' && r.status !== 'absent').length;

  const toggleFilter = (id: string) => {
    if (id === 'all') {
      setFilterTypes(['all']);
    } else {
      let newFilters = filterTypes.filter(f => f !== 'all');
      if (newFilters.includes(id)) {
        newFilters = newFilters.filter(f => f !== id);
      } else {
        newFilters.push(id);
      }
      if (newFilters.length === 0) {
        newFilters = ['all'];
      }
      setFilterTypes(newFilters);
    }
  };

  // 모달·팝오버 UI 상태 (기록 입력 모달, 이용자/직원 팝오버, 달력 ref)
  const {
    isModalOpen, setIsModalOpen, selectedDate, setSelectedDate, selectedClient, setSelectedClient,
    popoverDate, setPopoverDate, popoverAnchor, setPopoverAnchor, searchTerm, setSearchTerm,
    popoverRef, staffPopover, setStaffPopover, calendarContainerRef,
    openModal, handleStaffRecordClick, handleCellClick,
  } = useActivityRecordPopovers({ openModalDate, focusUserId, searchParams, setSearchParams });

  // 월 빠른 전환 등으로 페칭이 겹칠 때 늦게 도착한 이전 응답이 상태를 덮지 않도록 한다.
  const fetchSeqRef = useRef(0);

  /**
   * @param opts.skipSnapshot mutation 직후 재조회 시 true.
   *   스냅샷은 mutation 이전 데이터라, 그리면 변경이 잠깐 되돌아간 것처럼 깜빡인다.
   */
  const fetchData = async (opts?: { skipSnapshot?: boolean }) => {
    if (!userData?.organizationId) return;
    const seq = ++fetchSeqRef.current;
    const yearMonth = format(currentMonth, 'yyyy-MM');

    const applyData = (data: MonthlyOrgData) => {
      setDailyPlanTemplatesData(data.templates ?? []);
      setMonthlyActivities(data.monthlyActivities ?? []);
      setClassMatchings(data.classMatchings ?? []);
      setProgramObjects(data.programs ?? []);

      const orgData = data.organization;
      setScheduleSettings(data.scheduleSettings ?? []);
      setLegacyExclusion({
        excludeWeekends: orgData?.excludeWeekends,
        excludeHolidays: orgData?.excludeHolidays,
      });
      setDailyPlanTemplate(orgData?.dailyPlanTemplate);

      setEmployees((data.members ?? []).filter(e => !e.disabledAt));
      setHolidays(data.holidays ?? {});

      const planData = [...(data.plans ?? [])];
      planData.sort((a, b) => {
        if (a.startTime !== b.startTime) return (a.startTime || '').localeCompare(b.startTime || '');
        return (a.timeSlot || '').localeCompare(b.timeSlot || '');
      });
      setPlans(planData);
    };

    // stale-while-revalidate: 마지막 페칭 스냅샷이 있으면 스피너 없이 즉시 그리고,
    // 아래 서버 페칭으로 최신 데이터를 다시 반영한다.
    const cached = opts?.skipSnapshot
      ? null
      : peekMonthlyOrgData(userData.organizationId, yearMonth, FETCH_OPTIONS);
    if (cached) applyData(cached);
    else setLoading(true);

    try {
      const data = await fetchMonthlyOrgData(userData.organizationId, yearMonth, FETCH_OPTIONS);
      if (seq !== fetchSeqRef.current) return;
      applyData(data);
    } catch (error) {
      if (seq !== fetchSeqRef.current) return;
      logger.error('Error fetching data:', error);
        toast.error('데이터를 불러오지 못했습니다.');
    } finally {
      if (seq === fetchSeqRef.current) setLoading(false);
    }
  };

  // 월 빠른 연속 이동 시 중간 월 페칭을 막는다 — 첫 진입은 즉시, 이후 변경은 디바운스.
  useDebouncedMonthEffect(() => fetchData(), [currentMonth, userData?.organizationId], !!userData?.organizationId);


  // 반 공통 일정 삽입 — 한 번의 제출이 반 구성원 전원의 그 날 기록을 바꾼다.
  const {
    commonProgramGroups, getCommonProgramInsertPreview, handleCommonProgramSubmit,
    isCommonProgramModalOpen, setIsCommonProgramModalOpen,
    newProgramModalOpen, setNewProgramModalOpen,
    pendingNewPrograms, setPendingNewPrograms,
    submitCallback, setSubmitCallback,
    handleNewProgramSuccess,
  } = useCommonProgramInsert({
    userData: userData ?? null,
    classMatchings, beneficiaries, records, setRecords, plans,
    monthlyActivities, dailyPlanTemplatesData,
    fallbackTemplate: orgSettings.dailyPlanTemplate ?? [],
    knownProgramNames, setProgramObjects,
  });

  /** 기존 기록에서 프로그램명 고유 목록 추출 (자동완성용) */
  const programNames = useMemo(
    () => Array.from(
      new Set(records.filter(r => r.programCategory).map(r => r.programCategory))
    ),
    [records]
  );

  const plansByDate = useMemo(() => {
    const map: Record<string, ActivityPlan[]> = {};
    plans.forEach(p => {
      if (!map[p.date]) map[p.date] = [];
      map[p.date].push(p);
    });
    return map;
  }, [plans]);

  const recordsByDate = useMemo(() => {
    const map: Record<string, ActivityRecord[]> = {};
    records.forEach(r => {
      if (!map[r.date]) map[r.date] = [];
      map[r.date].push(r);
    });
    return map;
  }, [records]);

  const activeClients = useMemo(() => {
    const matchedBeneficiaryIds = new Set(classMatchings.filter(m => m.group).map(m => m.beneficiaryId));
    let clients = beneficiaries.filter(b => matchedBeneficiaryIds.has(b.id));
    if (focusUserId) {
      clients = clients.filter(b => b.id === focusUserId);
    }
    return clients;
  }, [classMatchings, beneficiaries, focusUserId]);

  const getUserGroup = useMemo(() => {
    const groupMap = new Map(classMatchings.map(m => [m.beneficiaryId, m.group]));
    return (clientId: string) => groupMap.get(clientId);
  }, [classMatchings]);

  const dynamicSlots = useMemo(() => {
    return orgSettings.dailyPlanTemplate?.length 
      ? orgSettings.dailyPlanTemplate.map(t => t.name) 
      : REQUIRED_SLOTS;
  }, [orgSettings.dailyPlanTemplate]);

  const handlePopoverToggleConfirm = async (recordId: string, currentStatus: string) => {
    // 결석은 확인 대상이 아니다. 어떤 경로로도 status='absent'가 덮어써지지 않게 방어한다.
    if (currentStatus === 'absent' || records.find(r => r.id === recordId)?.status === 'absent') return;
    try {
      if (currentStatus === 'completed') {
        await unconfirmActivityRecord(recordId);
        setRecords(prev => prev.map(r => r.id === recordId ? { ...r, status: 'pending_review' } : r));
        toast.success('확인이 취소되었습니다.');
      } else {
        await confirmActivityRecord(recordId);
        setRecords(prev => prev.map(r => r.id === recordId ? { ...r, status: 'completed' } : r));
        toast.success('확인 처리되었습니다.');
      }
    } catch (err) {
      logger.error(err);
        toast.error('상태 변경에 실패했습니다.');
    }
  };

  return {
    userData,
    searchParams,
    setSearchParams,
    focusUserId,
    currentMonth,
    setCurrentMonth,
    plans,
    classMatchings,
    employees,
    holidays,
    orgSettings,

    loading,
    records,
    setRecords,
    beneficiaries,
    filterTypes,
    toggleFilter,
    pendingReviewCount,
    viewType,
    setViewType,
    isModalOpen,
    setIsModalOpen,
    selectedDate,
    setSelectedDate,
    selectedClient,
    setSelectedClient,
    popoverDate,
    setPopoverDate,
    popoverAnchor,
    setPopoverAnchor,
    searchTerm,
    setSearchTerm,
    popoverRef,
    staffPopover,
    setStaffPopover,
    calendarContainerRef,
    displayDays,
    WEEKDAYS,
    gridColsClass,
    colsCount,
    plansByDate,
    recordsByDate,
    activeClients,
    dynamicSlots,
    getUserGroup,
    openModal,
    handleStaffRecordClick,
    handlePopoverToggleConfirm,
    handleCellClick,
    handlePrevMonth,
    handleNextMonth,
    dailyPlanTemplatesData,
    monthlyActivities,
    isCommonProgramModalOpen,
    setIsCommonProgramModalOpen,
    handleCommonProgramSubmit,
    commonProgramGroups,
    getCommonProgramInsertPreview,
    commonProgramDateBounds,
    programNames,
    // 새로운 프로그램 분류 지정 모달 (공통 프로그램 변경 경로)
    newProgramModalOpen,
    setNewProgramModalOpen,
    pendingNewPrograms,
    setPendingNewPrograms,
    submitCallback,
    setSubmitCallback,
    handleNewProgramSuccess,
    // 외부(일괄 업로드 onSuccess 등)에서는 mutation 직후에 호출하므로 스냅샷을 건너뛴다.
    fetchData: () => fetchData({ skipSnapshot: true })
  };
}
