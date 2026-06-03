import { useState, useEffect } from 'react';
import { format, addMonths, subMonths, startOfMonth, endOfMonth, startOfWeek, endOfWeek, eachDayOfInterval, parseISO, addWeeks, subWeeks, addDays, subDays } from 'date-fns';
import { useAuth } from './useAuth';
import { getActivityPlansByMonth, addActivityPlan, updateActivityPlan, deleteActivityPlan, replaceGroupActivityPlansBatch, upsertCommonSlotActivityPlansBatch } from '../lib/firestore/activityPlans';
import { getBeneficiaries } from '../lib/firestore/beneficiaries';
import { getDailyPlanTemplates } from '../lib/firestore/dailyPlanTemplates';
import { getClassMatchings } from '../lib/firestore/classMatchings';
import { getBeneficiaryMonthlyActivitiesByMonth } from '../lib/firestore/beneficiaryMonthlyActivities';
import { getOrganizationMembers } from '../lib/firestore/users';
import { getCustomHolidays } from '../lib/firestore';
import { getOrganization } from '../lib/firestore/organizations';
import { getPrograms } from '../lib/firestore/programs';
import { fetchPublicHolidays } from '../lib/holidayApi';
import { getGroupsForYearMonth } from '../lib/groupHistory';
import { useConfirmStore } from '../store/useConfirmStore';
import toast from 'react-hot-toast';

import type { ActivityPlan, ActivityPlanFormData, TimeSlot } from '../types/activityPlan';
import type { Beneficiary } from '../types/beneficiary';
import type { User as AppUser } from '../types/user';
import type { Organization } from '../types/organization';
import type { Program } from '../types/program';
import type { DailyPlanTemplate } from '../types/dailyPlanTemplate';
import { getSlotsForDate } from '../types/dailyPlanTemplate';
import type { ClassMatching } from '../types/classMatching';
import type { BeneficiaryMonthlyActivity } from '../types/beneficiaryMonthlyActivity';
import type { DailyPlanTemplateItem } from '../components/admin/DailyPlanTemplateModal';
import { logger } from '../lib/logger';
import { localCache } from '../lib/localCache';

export function useActivityPlanManager() {
  const { userData } = useAuth();
  const confirm = useConfirmStore(state => state.confirm);

  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [plans, setPlans] = useState<ActivityPlan[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [allGroups, setAllGroups] = useState<string[]>([]);
  const [employees, setEmployees] = useState<AppUser[]>([]);
  const [programs, setPrograms] = useState<string[]>([]);
  const [programObjects, setProgramObjects] = useState<Program[]>([]);
  const [dailyPlanTemplatesData, setDailyPlanTemplatesData] = useState<DailyPlanTemplate[]>([]);
  const [classMatchings, setClassMatchings] = useState<ClassMatching[]>([]);
  const [beneficiaryActivities, setBeneficiaryActivities] = useState<BeneficiaryMonthlyActivity[]>([]);
  const [loading, setLoading] = useState(false);
  const [holidays, setHolidays] = useState<Record<string, string>>({});
  const [orgSettings, setOrgSettings] = useState<{
    excludeWeekends: boolean;
    excludeHolidays: boolean;
    dailyPlanTemplate?: DailyPlanTemplateItem[];
  }>({ excludeWeekends: true, excludeHolidays: true });

  const [filterTypes, setFilterTypes] = useState<string[]>(['all']);
  const [viewType, setViewType] = useState<'month' | 'week' | 'day'>('month');

  const dailyPlanTemplate = orgSettings.dailyPlanTemplate || [];
  const REQUIRED_SLOTS = dailyPlanTemplate.map(t => t.name);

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

  const fetchData = async () => {
    if (!userData?.organizationId) return;
    try {
      setLoading(true);
      const yearMonth = format(currentMonth, 'yyyy-MM');
      const planData = await getActivityPlansByMonth(userData.organizationId, yearMonth);
      setPlans(planData);
      
      const benData = await getBeneficiaries(userData.organizationId);
      setBeneficiaries(benData.filter((b: { isActive?: boolean; [key: string]: unknown }) => b.isActive));

      const orgData = await getOrganization(userData.organizationId) as Organization;
      const currentGroups = getGroupsForYearMonth(orgData, yearMonth);
      setAllGroups(currentGroups);
      setOrgSettings({
        excludeWeekends: orgData?.excludeWeekends ?? true,
        excludeHolidays: orgData?.excludeHolidays ?? true,
        dailyPlanTemplate: orgData?.dailyPlanTemplate,
      });

      const [tmplData, matchingData, activitiesData] = await Promise.all([
        getDailyPlanTemplates(userData.organizationId),
        getClassMatchings(userData.organizationId, yearMonth),
        getBeneficiaryMonthlyActivitiesByMonth(userData.organizationId, yearMonth),
      ]);
      setDailyPlanTemplatesData(tmplData);
      setClassMatchings(matchingData);
      setBeneficiaryActivities(activitiesData);

      const empData = await getOrganizationMembers(userData.organizationId);
      setEmployees((empData as unknown as AppUser[]).filter(e => !e.disabledAt));

      const year = currentMonth.getFullYear();
      const [publicHolidays, customHolidays, programsData] = await Promise.all([
        fetchPublicHolidays(year),
        getCustomHolidays(userData.organizationId),
        getPrograms(userData.organizationId)
      ]);
      
      const holidayMap: Record<string, string> = { ...publicHolidays };
      (customHolidays as unknown as { date: string; name: string }[]).forEach(h => { holidayMap[h.date] = h.name; });
      setHolidays(holidayMap);

      setProgramObjects(programsData.filter((p: { isActive?: boolean; [key: string]: unknown }) => p.isActive));
      const progNames = Array.from(new Set(programsData.filter((p: { isActive?: boolean; subCategory?: string; [key: string]: unknown }) => p.isActive).map((p: { subCategory: string; [key: string]: unknown }) => p.subCategory)));
      setPrograms(progNames);
    } catch (error) {
      logger.error('Error fetching data:', error);
        toast.error('데이터를 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentMonth, userData?.organizationId]);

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

  const handlePrevMonth = () => {
    if (viewType === 'month') setCurrentMonth(subMonths(currentMonth, 1));
    else if (viewType === 'week') setCurrentMonth(subWeeks(currentMonth, 1));
    else setCurrentMonth(subDays(currentMonth, 1));
  };

  const handleNextMonth = () => {
    if (viewType === 'month') setCurrentMonth(addMonths(currentMonth, 1));
    else if (viewType === 'week') setCurrentMonth(addWeeks(currentMonth, 1));
    else setCurrentMonth(addDays(currentMonth, 1));
  };

  const getDisplayDays = () => {
    let startDay, endDay;
    if (viewType === 'month') {
      startDay = startOfWeek(startOfMonth(currentMonth), { weekStartsOn: 0 });
      endDay = endOfWeek(endOfMonth(currentMonth), { weekStartsOn: 0 });
    } else if (viewType === 'week') {
      startDay = startOfWeek(currentMonth, { weekStartsOn: 0 });
      endDay = endOfWeek(currentMonth, { weekStartsOn: 0 });
    } else {
      startDay = currentMonth;
      endDay = currentMonth;
    }
    
    const days = eachDayOfInterval({ start: startDay, end: endDay });
    return days.filter(day => {
      if (orgSettings.excludeWeekends) {
        const dayOfWeek = day.getDay();
        return dayOfWeek !== 0 && dayOfWeek !== 6;
      }
      return true;
    });
  };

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
    const newProgNames = usedPrograms.filter(p => !programs.includes(p));

    if (newProgNames.length > 0) {
      setPendingNewPrograms(newProgNames.map(p => ({ subCategory: p, mainCategory: '기타', midCategory: '' })));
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

    if (usedTemplateIds.size === 0) {
      const fallbackKey = '__legacy__';
      initData[fallbackKey] = {};
      REQUIRED_SLOTS.forEach(slot => {
        const p = dayPlans.find(x => x.timeSlot === slot && !x.beneficiaryId);
        initData[fallbackKey][slot] = p?.program || '';
      });
    } else {
      usedTemplateIds.forEach(tmplId => {
        const tmpl = dailyPlanTemplatesData.find(t => t.id === tmplId);
        if (!tmpl) return;
        initData[tmplId] = {};
        getSlotsForDate(tmpl, date).forEach(slot => {
          const members = groupMembers.filter(m => {
            const act = beneficiaryActivities.find(a => a.beneficiaryId === m.beneficiaryId);
            return act?.dailyPlanTemplateId === tmplId;
          });
          const firstBenId = members[0]?.beneficiaryId;
          let p = dayPlans.find(x => x.timeSlot === slot.name && x.beneficiaryId === firstBenId);
          if (!p) p = dayPlans.find(x => x.timeSlot === slot.name && !x.beneficiaryId);
          initData[tmplId][slot.name] = p?.program || '';
        });
      });
    }

    setSelectedGroupModal({ date, group });
    setGroupFormData(initData);
    setIsModalOpen(false);
    setIsGroupModalOpen(true);
    setIsGroupEditing(false);
  };

  const handleGroupClear = async () => {
    if (!selectedGroupModal || !userData?.organizationId || !userData?.id) return;
    const dateStr = format(selectedGroupModal.date, 'yyyy-MM-dd');
    const group = selectedGroupModal.group;
    if (!window.confirm(`${dateStr} ${group}반의 모든 일정을 초기화하시겠습니까?`)) return;

    try {
      await replaceGroupActivityPlansBatch(userData.organizationId, dateStr, group, [], userData.id);
      toast.success('일정이 초기화되었습니다.');
      setGroupFormData({});
      setIsGroupEditing(false);
      fetchData();
    } catch (err) {
      console.error('Group clear error:', err);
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
      if (tmplId === '__legacy__') {
        Object.entries(slotMap).forEach(([slot, program]) => {
          if (program.trim()) newPlans.push({ date: dateStr, group, timeSlot: slot as TimeSlot, program: program.trim() });
        });
      } else {
        const tmpl = dailyPlanTemplatesData.find(t => t.id === tmplId);
        if (!tmpl) return;
        const members = groupMembers.filter(m => {
          const act = beneficiaryActivities.find(a => a.beneficiaryId === m.beneficiaryId);
          return act?.dailyPlanTemplateId === tmplId;
        });
        members.forEach(m => {
          getSlotsForDate(tmpl, dateStr).forEach(slot => {
            const program = slotMap[slot.name];
            if (program && program.trim()) {
              newPlans.push({ date: dateStr, group, beneficiaryId: m.beneficiaryId, timeSlot: slot.name as TimeSlot, program: program.trim() });
            }
          });
        });
      }
    });

    const exec = async () => {
      try {
        await replaceGroupActivityPlansBatch(userData.organizationId!, dateStr, group, newPlans, userData.id!);
        toast.success(group + '반 일정이 저장되었습니다.');
        setIsGroupEditing(false);
        fetchData();
      } catch (err) {
        logger.error(err);
        toast.error('일정 저장에 실패했습니다.');
      }
    };
    checkAndSubmit(newPlans, exec);
  };

  const handleCommonInputSubmit = async (date: Date, templateId: string, timeSlots: string[], program: string) => {
    if (!userData?.organizationId || !userData?.id) return;
    const dateStr = format(date, 'yyyy-MM-dd');
    
    // 선택된 템플릿에 해당하는 당사자만 필터링
    const targetMatchings = classMatchings.filter(m => {
      const act = beneficiaryActivities.find(a => a.beneficiaryId === m.beneficiaryId);
      if (templateId === '__fallback__') {
        return !act?.dailyPlanTemplateId;
      }
      return act?.dailyPlanTemplateId === templateId;
    });

    if (targetMatchings.length === 0) {
      toast.error('선택한 하루 계획틀이 적용된 당사자가 없습니다.');
      setIsCommonModalOpen(false);
      return;
    }

    const exec = async () => {
      try {
        await upsertCommonSlotActivityPlansBatch(
          userData.organizationId!,
          dateStr,
          timeSlots,
          program,
          userData.id!,
          targetMatchings.map(m => ({ group: m.group, beneficiaryId: m.beneficiaryId }))
        );
        toast.success(`${dateStr}의 ${timeSlots.length}개 슬롯에 일정이 공통 적용되었습니다.`);
        setIsCommonModalOpen(false);
        fetchData();
      } catch (err) {
        logger.error(err);
        toast.error('공통 일정 적용에 실패했습니다.');
      }
    };

    // program 이름 검증을 위해 임시 객체를 만들어 전달 (공통 일정은 1개 프로그램만 사용)
    checkAndSubmit([{ program } as any], exec);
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
        await deleteActivityPlan(id);
        toast.success('일정이 삭제되었습니다.');
        fetchData();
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
      const planData = { ...formData } as ActivityPlanFormData;
      if (planType === '1:1') {
        delete planData.group; delete planData.program; delete planData.timeSlot;
      } else {
        delete planData.startTime; delete planData.endTime; delete planData.activityType;
      }

      const exec = async () => {
        if (editingId) {
          await updateActivityPlan(editingId, planData);
          toast.success('일정이 수정되었습니다.');
        } else {
          await addActivityPlan(userData.organizationId!, userData.id!, planData);
          toast.success('일정이 등록되었습니다.');
        }
        setIsModalOpen(false);
        fetchData();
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
    isBulkModalOpen, setIsBulkModalOpen, isDirectInputModalOpen, setIsDirectInputModalOpen,
    isCommonModalOpen, setIsCommonModalOpen,
    newProgramModalOpen, setNewProgramModalOpen, pendingNewPrograms, setPendingNewPrograms,
    submitCallback, setSubmitCallback,
    fetchData, handlePrevMonth, handleNextMonth, getDisplayDays, getPlansForDay, getStaffName,
    handleGroupClick, handleGroupSubmit, handleGroupClear, handleCommonInputSubmit, handleEditPlan, handleDeletePlan, handleSubmit,
    REQUIRED_SLOTS
  };
}
