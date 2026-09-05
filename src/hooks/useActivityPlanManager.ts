import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { format, parseISO } from 'date-fns';
import { useAuth } from './useAuth';
import { addActivityPlan, updateActivityPlan, deleteActivityPlan, replaceGroupActivityPlansBatch, upsertCommonSlotActivityPlansBatch, getActivityPlansByDate } from '../lib/firestore/activityPlans';
import { getDailyPlanTemplates } from '../lib/firestore/dailyPlanTemplates';
import { getPrograms } from '../lib/firestore/programs';
import { fetchMonthlyOrgData, peekMonthlyOrgData, invalidateMonthlyOrgDataSnapshot } from '../lib/firestore/monthlyOrgData';
import type { MonthlyOrgData, MonthlyOrgDataOptions } from '../lib/firestore/monthlyOrgData';
import { useActivityCalendarView } from './activityRecord/useActivityCalendarView';
import { resolveExclusionSettings } from '../lib/utils/workingDayUtils';
import type { ScheduleSetting } from '../types/scheduleSetting';
import { getGroupsForYearMonth } from '../lib/groupHistory';
import { useConfirmStore } from '../store/useConfirmStore';
import { toast } from '../lib/notify';

import type { ActivityPlan, ActivityPlanFormData, TimeSlot } from '../types/activityPlan';
import type { Beneficiary } from '../types/beneficiary';
import type { User as AppUser } from '../types/user';
import type { Program } from '../types/program';
import type { DailyPlanTemplate } from '../types/dailyPlanTemplate';
import { getSlotsForDate } from '../types/dailyPlanTemplate';
import type { ClassMatching } from '../types/classMatching';
import type { BeneficiaryMonthlyActivity } from '../types/beneficiaryMonthlyActivity';
import type { DailyPlanTemplateItem } from '../components/admin/DailyPlanTemplate/types';
import type { GroupCustomSlot } from '../components/admin/ActivityPlan/ActivityPlanGroupModal';
import { useDebouncedMonthEffect } from './useDebouncedMonthEffect';
import { logger } from '../lib/logger';
import { localCache } from '../lib/localCache';
import { buildProgramCategoryMap, enrichPlanCategory, resolveNewProgramDefaults } from '../lib/activityPlanProgramCategory';

/** 그룹 모달의 임의 슬롯 행 id 생성 */
const genCustomSlotId = () => Math.random().toString(36).substring(2, 9);

/** 월 무관 — 최초 1회 + mutation 후 재조회 시에만 */
const STATIC_OPTIONS: MonthlyOrgDataOptions = {
  beneficiaries: true,
  organization: true,
  templates: true,
  members: true,
  programs: true,
  // 주말·공휴일 제외 설정 이력 — 월별 유효 설정은 currentMonth 로 매번 다시 계산한다.
  scheduleSettings: true,
};

/** 월 종속 — 월이 바뀌면 다시 가져옴 */
const MONTHLY_OPTIONS: MonthlyOrgDataOptions = {
  plans: true,
  classMatchings: true,
  monthlyActivities: true,
  customHolidays: true,
};



export function useActivityPlanManager() {
  const { userData } = useAuth();
  const confirm = useConfirmStore(state => state.confirm);

  const [plans, setPlans] = useState<ActivityPlan[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [allGroups, setAllGroups] = useState<string[]>([]);
  const [employees, setEmployees] = useState<AppUser[]>([]);
  const [allProgramObjects, setAllProgramObjects] = useState<Program[]>([]);
  // programs/programObjects 는 allProgramObjects 에서 파생 — 별도 상태 동기화 불필요 (Gemini 리뷰)
  const programObjects = useMemo(() => allProgramObjects.filter(p => p.isActive), [allProgramObjects]);
  const programs = useMemo(() => Array.from(new Set(programObjects.map(p => p.subCategory))), [programObjects]);
  const [dailyPlanTemplatesData, setDailyPlanTemplatesData] = useState<DailyPlanTemplate[]>([]);
  const [classMatchings, setClassMatchings] = useState<ClassMatching[]>([]);
  const [beneficiaryActivities, setBeneficiaryActivities] = useState<BeneficiaryMonthlyActivity[]>([]);
  const [loading, setLoading] = useState(false);
  const [holidays, setHolidays] = useState<Record<string, string>>({});
  const [scheduleSettings, setScheduleSettings] = useState<ScheduleSetting[]>([]);
  // 이력이 없는 기관을 위한 폴백 — 기관 문서의 레거시 평면 필드
  const [legacyExclusion, setLegacyExclusion] = useState<{ excludeWeekends?: boolean; excludeHolidays?: boolean }>({});
  const [orgDailyPlanTemplate, setOrgDailyPlanTemplate] = useState<DailyPlanTemplateItem[] | undefined>(undefined);

  const [filterTypes, setFilterTypes] = useState<string[]>(['all']);

  // 주말·공휴일 제외 설정은 월별 이력(scheduleSettings)이 우선, 없으면 기관 문서 폴백.
  const resolveExclusion = useCallback(
    (yearMonth: string) => resolveExclusionSettings(scheduleSettings, yearMonth, legacyExclusion),
    [scheduleSettings, legacyExclusion]
  );

  // 달력 뷰(현재 월·뷰 타입·표시 날짜·이동) — 공용 훅 재사용 (이 화면은 focusMonth 없음 → null)
  const {
    excludeWeekends, excludeHolidays,
    currentMonth, setCurrentMonth, viewType, setViewType, displayDays,
  } = useActivityCalendarView(null, resolveExclusion);

  const orgSettings = useMemo(
    () => ({ excludeWeekends, excludeHolidays, dailyPlanTemplate: orgDailyPlanTemplate }),
    [excludeWeekends, excludeHolidays, orgDailyPlanTemplate]
  );

  const dailyPlanTemplate = orgSettings.dailyPlanTemplate || [];
  const REQUIRED_SLOTS = dailyPlanTemplate.map(t => t.name);

  // 프로그램명 → {대분류, 중분류} 맵 (저장 시 계획에 분류를 denormalize 하는 데 사용).
  // 비활성 프로그램도 포함한 전체 목록으로 만든다 — 그러지 않으면 비활성 프로그램을 쓰는
  // 계획을 재저장할 때 분류표에 값이 있는데도 대분류/중분류가 유실된다.
  const programCategoryMap = useMemo(() => buildProgramCategoryMap(allProgramObjects), [allProgramObjects]);
  // '신규 프로그램' 판별용 이름 집합도 전체 목록 기준. 비활성 프로그램은 이미 등록된
  // 것이므로 신규로 잡아 중복 등록(addProgram)하지 않도록 한다. (드롭다운 옵션인
  // programs/programObjects 는 활성만 노출)
  const knownProgramNames = useMemo(
    () => new Set(allProgramObjects.map(p => p.subCategory).filter(Boolean)),
    [allProgramObjects]
  );

  // Modal states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [planType, setPlanType] = useState<'1:1' | 'group'>('1:1');
  const [formData, setFormData] = useState<Partial<ActivityPlanFormData>>({
    date: format(new Date(), 'yyyy-MM-dd'),
    activityType: '신체활동지원',
    startTime: '09:00',
    endTime: '12:00',
    beneficiaryId: '',
    staffUid: '',
    group: '',
    program: '',
    timeSlot: '오전',
  });

  // Group Modal states
  const [isGroupModalOpen, setIsGroupModalOpen] = useState(false);
  const [isGroupEditing, setIsGroupEditing] = useState(false);
  const [selectedGroupModal, setSelectedGroupModal] = useState<{date: Date, group: string} | null>(null);
  const [groupFormData, setGroupFormData] = useState<Record<string, Record<string, string>>>({});
  // 계획틀에 없는 요일/추가 시간대에 입력하는 임의 슬롯 (tmplId 별). 자체 시작·종료 시간 보유.
  const [groupCustomSlots, setGroupCustomSlots] = useState<Record<string, GroupCustomSlot[]>>({});
  
  // Bulk states
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
  const [isDirectInputModalOpen, setIsDirectInputModalOpen] = useState(false);
  const [isCommonModalOpen, setIsCommonModalOpen] = useState(false);

  // New Programs Modal states
  const [newProgramModalOpen, setNewProgramModalOpen] = useState(false);
  const [pendingNewPrograms, setPendingNewPrograms] = useState<{ subCategory: string, mainCategory: string, midCategory: string }[]>([]);
  const [submitCallback, setSubmitCallback] = useState<(() => Promise<void>) | null>(null);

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
      if (newFilters.length === 0) newFilters = ['all'];
      setFilterTypes(newFilters);
    }
  };

  // 월 빠른 전환 등으로 페칭이 겹칠 때 늦게 도착한 이전 응답이 상태를 덮지 않도록 한다.
  const fetchSeqRef = useRef(0);
  // static 데이터 최초 로드 완료 여부 — 월 데이터는 static 로드 후에만 의미가 있으므로 순서 보호용.
  const staticLoadedRef = useRef(false);

  /** 월 무관 데이터 (beneficiaries, organization, templates, members, programs) 최초 1회 로드 */
  const fetchStaticData = async () => {
    if (!userData?.organizationId) return;
    try {
      const yearMonth = format(currentMonth, 'yyyy-MM');
      const data = await fetchMonthlyOrgData(userData.organizationId, yearMonth, STATIC_OPTIONS);
      setBeneficiaries((data.beneficiaries ?? []).filter(b => b.isActive));
      const orgData = data.organization;
      const currentGroups = getGroupsForYearMonth(orgData, yearMonth);
      setAllGroups(currentGroups);
      setScheduleSettings(data.scheduleSettings ?? []);
      setLegacyExclusion({
        excludeWeekends: orgData?.excludeWeekends,
        excludeHolidays: orgData?.excludeHolidays,
      });
      setOrgDailyPlanTemplate(orgData?.dailyPlanTemplate);
      setDailyPlanTemplatesData(data.templates ?? []);
      setEmployees((data.members ?? []).filter(e => !e.disabledAt));
      setAllProgramObjects(data.programs ?? []);
      staticLoadedRef.current = true;
    } catch (error) {
      logger.error('Error fetching static data:', error);
      toast.error('기본 데이터를 불러오지 못했습니다.');
    }
  };

  /**
   * 월 종속 데이터 (plans, classMatchings, monthlyActivities, holidays) 로드.
   * @param opts.skipSnapshot mutation 직후 재조회 시 true.
   */
  const fetchMonthlyData = async (opts?: { skipSnapshot?: boolean }) => {
    if (!userData?.organizationId) return;
    const seq = ++fetchSeqRef.current;
    const yearMonth = format(currentMonth, 'yyyy-MM');

    const applyMonthlyData = (data: MonthlyOrgData) => {
      setPlans(data.plans ?? []);
      setClassMatchings(data.classMatchings ?? []);
      setBeneficiaryActivities(data.monthlyActivities ?? []);
      setHolidays(data.holidays ?? {});
      // classMatchings가 새 월에 맞게 바뀌었으므로 allGroups도 재계산
      // organization 조회 없이 classMatchings만으로 그룹 목록 도출
      const uniqueGroups = Array.from(new Set((data.classMatchings ?? []).map(m => m.group).filter(Boolean))).sort();
      if (uniqueGroups.length > 0) setAllGroups(uniqueGroups);
    };

    // stale-while-revalidate: 마지막 페칭 스냅샷이 있으면 스피너 없이 즉시 그림.
    const cached = opts?.skipSnapshot
      ? null
      : peekMonthlyOrgData(userData.organizationId, yearMonth, MONTHLY_OPTIONS);
    if (cached) applyMonthlyData(cached);
    else setLoading(true);

    // 콜드 로딩(메모리 스냅샷 없음): Firestore 로컬(IndexedDB) 캐시로 첫 화면을 먼저 그린다.
    let serverApplied = false;
    if (!cached && !opts?.skipSnapshot) {
      fetchMonthlyOrgData(userData.organizationId, yearMonth, MONTHLY_OPTIONS, { source: 'cache' })
        .then(cacheData => {
          if (serverApplied || seq !== fetchSeqRef.current) return;
          if ((cacheData.plans?.length ?? 0) === 0) return;
          applyMonthlyData(cacheData);
          setLoading(false);
        })
        .catch(() => { /* 캐시 선표시 실패는 무시 — 서버 페칭이 곧 그린다 */ });
    }

    try {
      const data = await fetchMonthlyOrgData(userData.organizationId, yearMonth, MONTHLY_OPTIONS);
      if (seq !== fetchSeqRef.current) return;
      serverApplied = true;
      applyMonthlyData(data);
    } catch (error) {
      if (seq !== fetchSeqRef.current) return;
      logger.error('Error fetching monthly data:', error);
      toast.error('월별 데이터를 불러오지 못했습니다.');
    } finally {
      if (seq === fetchSeqRef.current) setLoading(false);
    }
  };

  /** mutation 직후 전체 월 데이터 재조회 (skipSnapshot: true) */
  const fetchData = () => fetchMonthlyData({ skipSnapshot: true });

  /**
   * '새로운 프로그램 분류 지정' 모달이 분류표에 프로그램을 추가한 뒤 호출된다.
   *
   * 프로그램 목록(allProgramObjects)은 **마운트 시 한 번만** 읽는 static 데이터라, 여기서
   * 다시 읽지 않으면 방금 등록한 프로그램이 계속 '신규'로 잡힌다. 실제로 오전송영을 등록한
   * 뒤 점심을 입력하려니 오전송영을 또 등록하라는 모달이 떴다. (활동기록 화면은 이미
   * handleNewProgramSuccess 로 같은 처리를 하고 있었는데 활동계획 화면만 빠져 있었다)
   *
   * addProgram 이 프로그램 캐시를 무효화하므로 이 재조회는 방금 추가한 문서까지 본다.
   */
  const handleNewProgramSuccess = () => {
    if (!userData?.organizationId) return;
    getPrograms(userData.organizationId)
      .then(setAllProgramObjects)
      .catch(err => logger.error('프로그램 목록 재조회 실패:', err));
    fetchData();
  };

  // ── 최초 마운트 시 static 데이터 로드 → 완료 후 monthly 데이터 로드 ──
  useEffect(() => {
    if (!userData?.organizationId) return;
    staticLoadedRef.current = false;
    fetchStaticData().then(() => {
      fetchMonthlyData();
    });
    // orgId 변경 시에만 재실행 (currentMonth 변경은 아래 useDebouncedMonthEffect가 담당)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userData?.organizationId]);

  // 월 빠른 연속 이동 시 중간 월 페칭을 막는다 — 첫 진입은 위 useEffect에서 처리, 이후 변경만 디바운스.
  useDebouncedMonthEffect(
    () => { if (staticLoadedRef.current) fetchMonthlyData(); },
    [currentMonth, userData?.organizationId],
    !!userData?.organizationId,
  );

  /**
   * mutation 직후 영향받은 날짜의 계획만 부분 재조회한다.
   * 한 달 계획이 수천 건이라 매 저장마다 월 전체를 재다운로드하면 수 초씩 걸리던 것을,
   * 해당 날짜(수십 건)만 다시 받아 상태에 병합하는 방식으로 줄인다.
   * 실패 시에는 기존 전체 재조회로 폴백한다.
   */
  const refetchDates = async (dates: (string | undefined)[]) => {
    const orgId = userData?.organizationId;
    if (!orgId) return;
    const uniq = Array.from(new Set(dates.filter((d): d is string => !!d)));
    if (uniq.length === 0) {
      fetchData();
      return;
    }
    try {
      const lists = await Promise.all(uniq.map(d => getActivityPlansByDate(orgId, d)));
      const fresh = lists.flat();
      setPlans(prev => [...prev.filter(p => !uniq.includes(p.date)), ...fresh]);
      // 메모리 스냅샷은 mutation 이전 데이터로 남으므로 해당 월을 무효화한다
      new Set(uniq.map(d => d.slice(0, 7))).forEach(ym => invalidateMonthlyOrgDataSnapshot(orgId, ym));
    } catch (err) {
      logger.error('날짜 부분 재조회 실패 — 전체 재조회로 폴백:', err);
      fetchData();
    }
  };

  // 계획틀 설정(DailyPlanTemplateManager)에서 템플릿을 수정/추가/삭제하면 localCache가
  // 무효화된다. 같은 탭에 마운트된 이 화면은 fetchData 의존성이 바뀌지 않아 갱신되지 않으므로,
  // 무효화 신호를 구독해 템플릿만 즉시 refetch 한다(새로고침 없이 정합성 확보).
  useEffect(() => {
    const orgId = userData?.organizationId;
    if (!orgId) return;
    const unsub = localCache.subscribe(`dailyPlanTemplates_${orgId}`, () => {
      getDailyPlanTemplates(orgId)
        .then(setDailyPlanTemplatesData)
        .catch(err => logger.error('계획틀 캐시 무효화 후 refetch 실패:', err));
    });
    return unsub;
  }, [userData?.organizationId]);

  const getPlansForDay = (date: Date) => {
    const dateStr = format(date, 'yyyy-MM-dd');
    return plans.filter(p => p.date === dateStr);
  };

  const getStaffName = (uid?: string) => {
    if (!uid) return '직원 미지정';
    const emp = employees.find(e => (e.id || e.uid) === uid);
    return emp ? emp.name : '알수없음';
  };

  const checkAndSubmit = (plansToCheck: ActivityPlanFormData[], executeSubmit: () => Promise<void>) => {
    if (!userData?.organizationId) return;
    const usedPrograms = Array.from(new Set(plansToCheck.map(p => p.program).filter(Boolean))) as string[];
    // 비활성 포함 전체 이름 기준으로 신규 판별 (활성 목록 programs 를 쓰면 비활성 프로그램이 신규로 잡힘)
    const newProgNames = usedPrograms.filter(p => !knownProgramNames.has(p));

    if (newProgNames.length > 0) {
      // 삭제된 프로그램이 계획에 대분류를 남겼다면 그 값으로 복원(예: 외부), 없으면 '기타'
      setPendingNewPrograms(resolveNewProgramDefaults(newProgNames, plans));
      setSubmitCallback(() => executeSubmit);
      setNewProgramModalOpen(true);
    } else {
      executeSubmit();
    }
  };

  const handleGroupClick = (e: React.MouseEvent, date: Date, group: string) => {
    e.stopPropagation();
    const dateStr = format(date, 'yyyy-MM-dd');
    const dayPlans = plans.filter(p => p.date === dateStr && p.group === group);
    const initData: Record<string, Record<string, string>> = {};
    const groupMembers = classMatchings.filter(m => m.group === group);
    const usedTemplateIds = new Set<string>();
    
    groupMembers.forEach(m => {
      const act = beneficiaryActivities.find(a => a.beneficiaryId === m.beneficiaryId);
      if (act?.dailyPlanTemplateId) usedTemplateIds.add(act.dailyPlanTemplateId);
    });

    const initCustom: Record<string, GroupCustomSlot[]> = {};
    usedTemplateIds.forEach(tmplId => {
      const tmpl = dailyPlanTemplatesData.find(t => t.id === tmplId);
      if (!tmpl) return;
      // members/firstBenId은 슬롯과 무관하게 동일 → 템플릿당 1회만 계산
      const members = groupMembers.filter(m => {
        const act = beneficiaryActivities.find(a => a.beneficiaryId === m.beneficiaryId);
        return act?.dailyPlanTemplateId === tmplId;
      });
      const firstBenId = members[0]?.beneficiaryId;
      const slots = getSlotsForDate(tmpl, date);
      const slotNames = new Set(slots.map(s => s.name));
      initData[tmplId] = {};
      slots.forEach(slot => {
        const p = dayPlans.find(x => x.timeSlot === slot.name && x.beneficiaryId === firstBenId);
        initData[tmplId][slot.name] = p?.program || '';
      });
      // 템플릿 밖 슬롯에 이미 저장된 계획을 임의 슬롯으로 시드한다.
      // (replaceGroupActivityPlansBatch가 날짜+반 전체를 교체하므로, 시드하지 않으면 저장 시 사라진다)
      initCustom[tmplId] = dayPlans
        .filter(x => x.beneficiaryId === firstBenId && x.timeSlot && !slotNames.has(x.timeSlot) && (x.program || x.planTitle))
        .map(x => ({
          id: genCustomSlotId(),
          name: x.timeSlot as string,
          startTime: x.startTime || '',
          endTime: x.endTime || '',
          program: x.program || x.planTitle || '',
        }));
    });

    setSelectedGroupModal({ date, group });
    setGroupFormData(initData);
    setGroupCustomSlots(initCustom);
    setIsModalOpen(false);
    setIsGroupModalOpen(true);
    setIsGroupEditing(false);
  };

  const handleGroupClear = async () => {
    if (!selectedGroupModal || !userData?.organizationId || !userData?.id) return;
    const dateStr = format(selectedGroupModal.date, 'yyyy-MM-dd');
    const group = selectedGroupModal.group;
    const ok = await confirm({
      title: '일정 초기화',
      message: `${dateStr} ${group}반의 모든 일정을 초기화하시겠습니까?`,
      confirmText: '초기화',
      confirmColor: 'danger',
    });
    if (!ok) return;

    try {
      await replaceGroupActivityPlansBatch(userData.organizationId, dateStr, group, [], userData.id);
      toast.success('일정이 초기화되었습니다.');
      setGroupFormData({});
      setGroupCustomSlots({});
      setIsGroupEditing(false);
      refetchDates([dateStr]);
    } catch (err) {
      logger.error('[useActivityPlanManager] 반 계획 일괄 삭제 실패', err);
      toast.error('일정 초기화 중 오류가 발생했습니다.');
    }
  };

  const handleGroupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroupModal || !userData?.organizationId || !userData?.id) return;
    const dateStr = format(selectedGroupModal.date, 'yyyy-MM-dd');
    const group = selectedGroupModal.group;
    const newPlans: ActivityPlanFormData[] = [];
    const groupMembers = classMatchings.filter(m => m.group === group);

    Object.entries(groupFormData).forEach(([tmplId, slotMap]) => {
      const tmpl = dailyPlanTemplatesData.find(t => t.id === tmplId);
      if (!tmpl) return;
      const members = groupMembers.filter(m => {
        const act = beneficiaryActivities.find(a => a.beneficiaryId === m.beneficiaryId);
        return act?.dailyPlanTemplateId === tmplId;
      });
      // 슬롯 목록은 멤버와 무관 → 템플릿당 1회만 계산
      const slots = getSlotsForDate(tmpl, dateStr);
      members.forEach(m => {
        slots.forEach(slot => {
          const program = slotMap[slot.name];
          if (program && program.trim()) {
            newPlans.push({ date: dateStr, group, beneficiaryId: m.beneficiaryId, timeSlot: slot.name as TimeSlot, program: program.trim() });
          }
        });
      });
    });

    // 임의 슬롯(계획틀에 없는 요일/추가 시간대): 자체 시작·종료 시간을 가진 계획으로 저장
    Object.entries(groupCustomSlots).forEach(([tmplId, customs]) => {
      const tmpl = dailyPlanTemplatesData.find(t => t.id === tmplId);
      if (!tmpl) return;
      const members = groupMembers.filter(m => {
        const act = beneficiaryActivities.find(a => a.beneficiaryId === m.beneficiaryId);
        return act?.dailyPlanTemplateId === tmplId;
      });
      members.forEach(m => {
        customs.forEach(cs => {
          const name = cs.name.trim();
          const program = cs.program.trim();
          if (name && program && cs.startTime && cs.endTime) {
            newPlans.push({
              date: dateStr, group, beneficiaryId: m.beneficiaryId,
              timeSlot: name as TimeSlot, program,
              startTime: cs.startTime, endTime: cs.endTime,
            });
          }
        });
      });
    });

    // 저장 직전 각 계획에 프로그램 대분류/중분류를 denormalize (삭제 후 복원용)
    const plansToSave = newPlans.map(p => enrichPlanCategory(p, programCategoryMap));

    const exec = async () => {
      try {
        await replaceGroupActivityPlansBatch(userData.organizationId!, dateStr, group, plansToSave, userData.id!);
        toast.success(group + '반 일정이 저장되었습니다.');
        setIsGroupEditing(false);
        refetchDates([dateStr]);
      } catch (err) {
        logger.error(err);
        toast.error('일정 저장에 실패했습니다.');
      }
    };
    checkAndSubmit(plansToSave, exec);
  };

  const handleCommonInputSubmit = async (date: Date, templateId: string, timeSlots: string[], program: string) => {
    if (!userData?.organizationId || !userData?.id) return;
    const dateStr = format(date, 'yyyy-MM-dd');
    
    // 선택된 템플릿에 해당하는 당사자만 필터링
    const targetMatchings = classMatchings.filter(m => {
      const act = beneficiaryActivities.find(a => a.beneficiaryId === m.beneficiaryId);
      return act?.dailyPlanTemplateId === templateId;
    });

    if (targetMatchings.length === 0) {
      toast.error('선택한 하루 계획틀이 적용된 당사자가 없습니다.');
      setIsCommonModalOpen(false);
      return;
    }

    const commonCategory = programCategoryMap.get(program);
    const exec = async () => {
      try {
        await upsertCommonSlotActivityPlansBatch(
          userData.organizationId!,
          dateStr,
          timeSlots,
          program,
          userData.id!,
          targetMatchings.map(m => ({ group: m.group, beneficiaryId: m.beneficiaryId })),
          commonCategory ? { programMainCategory: commonCategory.main, programMidCategory: commonCategory.mid || null } : undefined
        );
        toast.success(`${dateStr}의 ${timeSlots.length}개 슬롯에 일정이 공통 적용되었습니다.`);
        setIsCommonModalOpen(false);
        refetchDates([dateStr]);
      } catch (err) {
        logger.error(err);
        toast.error('공통 일정 적용에 실패했습니다.');
      }
    };

    // program 이름 검증을 위해 임시 객체를 만들어 전달 (공통 일정은 1개 프로그램만 사용)
    const tempPlan: ActivityPlanFormData = {
      date: dateStr,
      program: program || '',
      group: null,
      dailyPlanTemplateLabel: null,
      programId: null,
      timeSlot: null,
      staffUid: null,
      beneficiaryId: null,
      startTime: null,
      endTime: null,
      activityType: null,
      clientId: null,
      clientName: null,
      status: 'planned',
      programCategory: null,
      substituteStaffUid: null,
      substituteStaffName: null,
      recordDetail: null,
      note: null,
      planTitle: null,
    };
    checkAndSubmit([tempPlan], exec);
  };

  const handleEditPlan = (e: React.MouseEvent, plan: ActivityPlan) => {
    e.stopPropagation();
    setSelectedDate(parseISO(plan.date));
    setEditingId(plan.id);
    setPlanType(plan.group ? 'group' : '1:1');
    setFormData({
      date: plan.date,
      activityType: plan.activityType || '신체활동지원',
      startTime: plan.startTime || '09:00',
      endTime: plan.endTime || '12:00',
      beneficiaryId: plan.beneficiaryId || '',
      staffUid: plan.staffUid || '',
      group: plan.group || '',
      program: plan.program || '',
      timeSlot: plan.timeSlot || '오전',
    });
    setIsGroupModalOpen(false);
    setIsModalOpen(true);
  };

  const handleDeletePlan = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const ok = await confirm({
      title: '일정 삭제',
      message: '이 일정을 삭제하시겠습니까?',
      confirmText: '삭제',
      confirmColor: 'danger',
    });
    if (ok) {
      try {
        const deletedDate = plans.find(p => p.id === id)?.date;
        await deleteActivityPlan(id);
        toast.success('일정이 삭제되었습니다.');
        refetchDates([deletedDate]);
      } catch (err) {
        logger.error(err);
        toast.error('삭제에 실패했습니다.');
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.organizationId || !userData?.id) return;
    if (!formData.beneficiaryId) {
      toast.error('당사자를 선택해주세요.');
      return;
    }
    if (!formData.staffUid) {
      toast.error('담당 직원을 선택해주세요.');
      return;
    }

    try {
      const rawPlanData = { ...formData } as ActivityPlanFormData;
      if (planType === '1:1') {
        delete rawPlanData.group; delete rawPlanData.program; delete rawPlanData.timeSlot;
      } else {
        delete rawPlanData.startTime; delete rawPlanData.endTime; delete rawPlanData.activityType;
      }
      // 저장 직전 프로그램 대분류/중분류 denormalize (group 계획에서만 program 존재)
      const planData = enrichPlanCategory(rawPlanData, programCategoryMap);

      const exec = async () => {
        // 날짜를 바꿔 수정하면 원래 날짜와 새 날짜 모두 갱신해야 한다
        const originalDate = editingId ? plans.find(p => p.id === editingId)?.date : undefined;
        if (editingId) {
          await updateActivityPlan(editingId, planData);
          toast.success('일정이 수정되었습니다.');
        } else {
          await addActivityPlan(userData.organizationId!, userData.id!, planData);
          toast.success('일정이 등록되었습니다.');
        }
        setIsModalOpen(false);
        refetchDates([planData.date, originalDate]);
      };

      if (planType === 'group' && planData.program) {
        checkAndSubmit([planData], exec);
      } else {
        await exec();
      }
    } catch (err) {
      logger.error(err);
        toast.error('일정 저장에 실패했습니다.');
    }
  };

  return {
    userData,
    currentMonth, setCurrentMonth,
    plans, beneficiaries, allGroups, employees, programs, programObjects,
    dailyPlanTemplatesData, classMatchings, beneficiaryActivities, loading, holidays, orgSettings,
    filterTypes, toggleFilter, viewType, setViewType,
    isModalOpen, setIsModalOpen, selectedDate, setSelectedDate,
    editingId, setEditingId, planType, setPlanType, formData, setFormData,
    isGroupModalOpen, setIsGroupModalOpen, isGroupEditing, setIsGroupEditing,
    selectedGroupModal, setSelectedGroupModal, groupFormData, setGroupFormData,
    groupCustomSlots, setGroupCustomSlots,
    isBulkModalOpen, setIsBulkModalOpen, isDirectInputModalOpen, setIsDirectInputModalOpen,
    isCommonModalOpen, setIsCommonModalOpen,
    newProgramModalOpen, setNewProgramModalOpen, pendingNewPrograms, setPendingNewPrograms,
    submitCallback, setSubmitCallback,
    handleNewProgramSuccess,
    // 외부(일괄 업로드 onSuccess 등)에서는 mutation 직후에 호출하므로 스냅샷을 건너뛴다.
    fetchData,
    displayDays, getPlansForDay, getStaffName,
    handleGroupClick, handleGroupSubmit, handleGroupClear, handleCommonInputSubmit, handleEditPlan, handleDeletePlan, handleSubmit,
    REQUIRED_SLOTS
  };
}
