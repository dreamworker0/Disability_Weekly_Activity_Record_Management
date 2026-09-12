import { useState } from 'react';
import { format } from 'date-fns';
import { replaceGroupActivityPlansBatch } from '../../lib/firestore/activityPlans';
import { enrichPlanCategory } from '../../lib/activityPlanProgramCategory';
import { getSlotsForDate } from '../../types/dailyPlanTemplate';
import { toast } from '../../lib/notify';
import { logger } from '../../lib/logger';
import type { ActivityPlan, ActivityPlanFormData, TimeSlot } from '../../types/activityPlan';
import type { ClassMatching } from '../../types/classMatching';
import type { DailyPlanTemplate } from '../../types/dailyPlanTemplate';
import type { BeneficiaryMonthlyActivity } from '../../types/beneficiaryMonthlyActivity';
import type { GroupCustomSlot } from '../../components/admin/ActivityPlan/ActivityPlanGroupModal';

/** 그룹 모달의 임의 슬롯 행 id 생성 */
const genCustomSlotId = () => Math.random().toString(36).substring(2, 9);

interface Args {
    userData: { organizationId?: string | null; id?: string | null } | null | undefined;
    plans: ActivityPlan[];
    classMatchings: ClassMatching[];
    beneficiaryActivities: BeneficiaryMonthlyActivity[];
    dailyPlanTemplatesData: DailyPlanTemplate[];
    /** 저장 직전 대분류/중분류를 denormalize 하기 위한 프로그램명 → 분류 맵 */
    programCategoryMap: Parameters<typeof enrichPlanCategory>[1];
    /** 저장·삭제 후 그 날짜만 다시 읽는다 */
    refetchDates: (dates: (string | undefined)[]) => void;
    /** 분류표에 없는 프로그램이 있으면 분류 지정 모달을 먼저 띄우는 관문 */
    checkAndSubmit: (plansToCheck: ActivityPlanFormData[], executeSubmit: () => Promise<void>) => void;
    /** useConfirm 의 confirm — 프롬프트형도 있어 반환이 boolean 만은 아니다(여기서는 truthy 만 본다) */
    confirm: (opts: { title: string; message: string; confirmText?: string; confirmColor?: 'danger' | 'primary' }) => Promise<string | boolean | null>;
    /** 반 모달을 열 때 1:1 모달을 닫는다 */
    setIsModalOpen: (open: boolean) => void;
}

/**
 * 반(그룹) 단위 활동계획 편집 — 모달 열기·초기화·저장.
 *
 * `useActivityPlanManager` 에서 떼어 냈다. 그 훅은 668줄이었고 이 기능만으로 140줄이었다.
 *
 * ## 이 코드가 미묘한 이유
 *
 * 반 하나가 **여러 계획틀을 동시에 쓸 수 있다.** 구성원마다 배정된 계획틀이 다를 수 있어서
 * 모달의 입력값은 `{계획틀 id: {슬롯명: 프로그램}}` 2단 구조다. 저장할 때는 이걸 다시
 * "구성원 × 슬롯"으로 펼친다.
 *
 * 그리고 저장은 `replaceGroupActivityPlansBatch` — **날짜+반 전체를 교체**한다. 그래서
 * 모달을 열 때 계획틀 **밖** 슬롯에 이미 저장돼 있던 계획도 임의 슬롯으로 시드해야 한다.
 * 시드하지 않으면 사용자가 아무것도 지우지 않았는데 저장 한 번에 사라진다.
 */
export function useGroupPlanEditor({
    userData, plans, classMatchings, beneficiaryActivities, dailyPlanTemplatesData,
    programCategoryMap, refetchDates, checkAndSubmit, confirm, setIsModalOpen,
}: Args) {
  const [isGroupModalOpen, setIsGroupModalOpen] = useState(false);
  const [isGroupEditing, setIsGroupEditing] = useState(false);
  const [selectedGroupModal, setSelectedGroupModal] = useState<{date: Date, group: string} | null>(null);
  const [groupFormData, setGroupFormData] = useState<Record<string, Record<string, string>>>({});
  /** 계획틀에 없는 요일/추가 시간대 — 계획틀 id 별로 자체 시작·종료 시간을 가진 행 */
  const [groupCustomSlots, setGroupCustomSlots] = useState<Record<string, GroupCustomSlot[]>>({});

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

  return {
    isGroupModalOpen, setIsGroupModalOpen,
    isGroupEditing, setIsGroupEditing,
    selectedGroupModal, setSelectedGroupModal,
    groupFormData, setGroupFormData,
    groupCustomSlots, setGroupCustomSlots,
    handleGroupClick, handleGroupClear, handleGroupSubmit,
  };
}
