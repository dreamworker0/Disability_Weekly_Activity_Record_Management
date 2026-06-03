import { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { format, addMonths, subMonths, startOfMonth, endOfMonth, startOfWeek, endOfWeek, eachDayOfInterval, isSameMonth, parseISO, addWeeks, subWeeks, addDays, subDays } from 'date-fns';
import { useAuth } from './useAuth';
import { getActivityPlansByMonth } from '../lib/firestore/activityPlans';
import { getOrganizationMembers } from '../lib/firestore/users';
import { getOrganization } from '../lib/firestore/organizations';
import { getCustomHolidays } from '../lib/firestore';
import { getClassMatchings } from '../lib/firestore/classMatchings';
import { getVoucherPaymentsByYearMonth } from '../lib/firestore/voucherPayments';
import { getDailyPlanTemplates } from '../lib/firestore/dailyPlanTemplates';
import { getBeneficiaryMonthlyActivitiesByMonth } from '../lib/firestore/beneficiaryMonthlyActivities';
import { fetchPublicHolidays } from '../lib/holidayApi';
import { useMonthlyActivityRecords } from './firestore/useActivityRecords';
import { useBeneficiaries } from './firestore/useBeneficiaries';
import { confirmActivityRecord, unconfirmActivityRecord, addActivityRecord, updateActivityRecord, deleteActivityRecord } from '../lib/firestore/activityRecords';
import { addProgramChangeLog } from '../lib/firestore/programChangeLogs';
import { getSlotsForDate } from '../types/dailyPlanTemplate';
import { getRecordTimeRange } from '../lib/activityRecordTime';
import { overlapsWindow, windowRemainders, type RecordPiece } from '../lib/activityRecordSplit';
import type { ActivityRecordFormData } from '../types/activityRecord';
import toast from 'react-hot-toast';
import type { ActivityPlan } from '../types/activityPlan';
import type { ClassMatching } from '../types/classMatching';
import type { User as AppUser } from '../types/user';
import type { VoucherPayment } from '../types/voucherPayment';
import type { ActivityRecord } from '../types/activityRecord';
import type { Organization } from '../types/organization';
import type { StaffPopoverInfo } from '../components/admin/ActivityCalendarCell';
import type { BeneficiaryMonthlyActivity } from '../types/beneficiaryMonthlyActivity';
import { logger } from '../lib/logger';

const REQUIRED_SLOTS = ['오전송영', '오전', '점심', '오후1', '오후2', '오후송영'];

/** 공통 프로그램(일정 삽입) 미리보기 — 구성원 1명에 대한 적용 결과 */
export type CommonProgramInsertPreview = {
  beneficiaryId: string;
  name: string;
  /** 'split' = 겹치는 기록을 쪼개 삽입, 'create' = 공백에 새로 생성 */
  kind: 'split' | 'create';
  /** 사람이 읽을 변경 요약(슬롯·시간) */
  changes: string[];
};

/** 공통 프로그램(일정 삽입) 제출 파라미터 */
export type CommonProgramChangeParams = {
  date: string;
  group: string;            // 반 이름(로그용)
  startTime: string;        // 'HH:mm' 삽입 시작
  endTime: string;          // 'HH:mm' 삽입 종료
  program: string;          // 삽입할 프로그램명
  reason: string;
};

export function useActivityRecordManager() {
  const { userData } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const focusUserId = searchParams.get('focusUserId');
  const focusMonth = searchParams.get('month');
  const openModalDate = searchParams.get('openDate');
  
  const [currentMonth, setCurrentMonth] = useState(() => {
    if (focusMonth) {
      const parsedDate = parseISO(focusMonth + '-01');
      if (!isNaN(parsedDate.getTime())) {
        return parsedDate;
      }
    }
    return new Date();
  });
  const [plans, setPlans] = useState<ActivityPlan[]>([]);
  const [classMatchings, setClassMatchings] = useState<ClassMatching[]>([]);
  const [employees, setEmployees] = useState<AppUser[]>([]);
  const [holidays, setHolidays] = useState<Record<string, string>>({});
  const [orgSettings, setOrgSettings] = useState<{ excludeWeekends: boolean; excludeHolidays: boolean; dailyPlanTemplate?: { id: string; name: string; startTime: string; endTime: string; }[] }>({ excludeWeekends: true, excludeHolidays: true });
  const [voucherPayments, setVoucherPayments] = useState<VoucherPayment[]>([]);
  const [dailyPlanTemplatesData, setDailyPlanTemplatesData] = useState<import('../types/dailyPlanTemplate').DailyPlanTemplate[]>([]);
  const [monthlyActivities, setMonthlyActivities] = useState<BeneficiaryMonthlyActivity[]>([]);
  const [loading, setLoading] = useState(false);

  const yearMonth = format(currentMonth, 'yyyy-MM');
  const { records, setRecords } = useMonthlyActivityRecords(userData?.organizationId || undefined, yearMonth);
  const { beneficiaries: rawBeneficiaries } = useBeneficiaries(userData?.organizationId || undefined);
  const beneficiaries = rawBeneficiaries.filter(b => b.isActive);

  const [filterTypes, setFilterTypes] = useState<string[]>(['all']);

  // pending_review 기록 총 건수 (탭 뱃지용)
  const pendingReviewCount = records.filter(r => r.status !== 'completed' && r.status !== 'hidden').length;
  const [viewType, setViewType] = useState<'month' | 'week' | 'day'>('month');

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

  // 기록 입력 모달
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedClient, setSelectedClient] = useState('');

  // 공통 프로그램 변경 모달
  const [isCommonProgramModalOpen, setIsCommonProgramModalOpen] = useState(false);

  // 이용자 선택 팝오버
  const [popoverDate, setPopoverDate] = useState<string | null>(null);
  const [popoverAnchor, setPopoverAnchor] = useState<{ top: number; left: number } | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const popoverRef = useRef<HTMLDivElement>(null);

  // 직원 기록 팝오버
  const [staffPopover, setStaffPopover] = useState<StaffPopoverInfo | null>(null);
  // 달력 콘테이너 ref (팝오버 우측 경계 제한용)
  const calendarContainerRef = useRef<HTMLDivElement>(null);

  const fetchData = async () => {
    if (!userData?.organizationId) return;
    try {
      setLoading(true);
      const yearMonth = format(currentMonth, 'yyyy-MM');
      const [planData, voucherData, tmplData, monthlyActivitiesData] = await Promise.all([
        getActivityPlansByMonth(userData.organizationId, yearMonth),
        getVoucherPaymentsByYearMonth(userData.organizationId, yearMonth),
        getDailyPlanTemplates(userData.organizationId),
        getBeneficiaryMonthlyActivitiesByMonth(userData.organizationId, yearMonth)
      ]);
      
      setVoucherPayments(voucherData);
      setDailyPlanTemplatesData(tmplData);
      setMonthlyActivities(monthlyActivitiesData);

      const matchingData = await getClassMatchings(userData.organizationId, yearMonth);
      setClassMatchings(matchingData);

      const orgData = await getOrganization(userData.organizationId) as Organization;
      setOrgSettings({
        excludeWeekends: orgData?.excludeWeekends ?? true,
        excludeHolidays: orgData?.excludeHolidays ?? true,
        dailyPlanTemplate: orgData?.dailyPlanTemplate,
      });

      const empData = await getOrganizationMembers(userData.organizationId);
      setEmployees((empData as unknown as AppUser[]).filter(e => !e.disabledAt));

      const year = currentMonth.getFullYear();
      const [publicHolidays, customHolidays] = await Promise.all([
        fetchPublicHolidays(year),
        getCustomHolidays(userData.organizationId)
      ]);
      
      const holidayMap: Record<string, string> = { ...publicHolidays };
      customHolidays.forEach((h) => { holidayMap[h.date] = h.name; });
      setHolidays(holidayMap);

      planData.sort((a, b) => {
        if (a.startTime !== b.startTime) return (a.startTime || '').localeCompare(b.startTime || '');
        return (a.timeSlot || '').localeCompare(b.timeSlot || '');
      });

      setPlans(planData);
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

  useEffect(() => {
    if (focusMonth) {
      const parsedDate = parseISO(focusMonth + '-01');
      if (!isNaN(parsedDate.getTime()) && !isSameMonth(parsedDate, currentMonth)) {
        setCurrentMonth(parsedDate);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusMonth]);

  useEffect(() => {
    if (openModalDate && focusUserId && !isModalOpen) {
      setSelectedDate(openModalDate);
      setSelectedClient(focusUserId);
      setIsModalOpen(true);
      
      searchParams.delete('openDate');
      setSearchParams(searchParams, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openModalDate, focusUserId]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopoverDate(null);
      }
    };
    if (popoverDate) document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [popoverDate]);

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

  /** 월별 그룹(반) 목록 — classMatchings 기준 */
  const commonProgramGroups = useMemo(() => {
    return Array.from(
      new Set(classMatchings.map(m => m.group).filter((g): g is string => !!g))
    ).sort((a, b) => a.localeCompare(b));
  }, [classMatchings]);

  // 공통 프로그램(일정 삽입) 모달의 날짜 입력 범위 (로드된 월 = records 커버 범위)
  const commonProgramDateBounds = useMemo(() => ({
    min: format(startOfMonth(currentMonth), 'yyyy-MM-dd'),
    max: format(endOfMonth(currentMonth), 'yyyy-MM-dd'),
  }), [currentMonth]);

  /** 구성원의 그 날 계획틀 슬롯 해석 (시간 폴백용) */
  const resolveMemberSlots = (beneficiaryId: string, date: string) => {
    const tmplId = monthlyActivities.find(a => a.beneficiaryId === beneficiaryId)?.dailyPlanTemplateId;
    const tmpl = tmplId ? dailyPlanTemplatesData.find(t => t.id === tmplId) : undefined;
    const resolved = tmpl ?? dailyPlanTemplatesData[0];
    return resolved ? getSlotsForDate(resolved, date) : (orgSettings.dailyPlanTemplate ?? []);
  };

  /**
   * 한 구성원에 대한 일정 삽입/분할 계획 (firestore 미실행, 순수 계산).
   *
   * 그 날의 "실효 일정"을 기록(record) + 계획(plan) 슬롯으로 구성하고, 시간 창과 겹치는 블록을 쪼갠다.
   * - 단일 삽입 블록 [winStart, winEnd] = 프로그램 P (1건만 생성)
   * - 겹친 블록의 비겹침 잔여(앞/뒤)는 원 프로그램 유지:
   *   · 기록 블록 → 잔여로 update(첫 잔여)/create(나머지), 완전 포함이면 delete(삽입이 대체)
   *   · 계획 블록 → 잔여를 기록으로 생성(materialize)
   */
  const planMemberInsert = (beneficiaryId: string, group: string, date: string, winStart: string, winEnd: string, program: string) => {
    const slots = resolveMemberSlots(beneficiaryId, date);
    const memberRecords = records.filter(r =>
      r.date === date && r.beneficiaryId === beneficiaryId && r.status !== 'hidden' && r.timeSlot !== '기타'
    );
    const recordSlotNames = new Set(memberRecords.map(r => r.timeSlot).filter(Boolean));

    type Block =
      | { kind: 'record'; id: string; timeSlot: string; program: string; start: string; end: string }
      | { kind: 'plan'; timeSlot: string; program: string; start: string; end: string };
    const blocks: Block[] = [];

    for (const r of memberRecords) {
      const { start, end } = getRecordTimeRange(r, slots);
      if (!start || !end) continue;
      blocks.push({ kind: 'record', id: r.id, timeSlot: r.timeSlot || '', program: r.programCategory || '', start, end });
    }
    // 기록이 없는 계획틀 슬롯 → 계획 블록 (화면에 표시되는 계획 일정)
    for (const s of slots) {
      if (!s.name || recordSlotNames.has(s.name)) continue;
      const indiv = plans.find(p => p.date === date && p.timeSlot === s.name && p.clientId === beneficiaryId);
      const grp = plans.find(p => p.date === date && p.timeSlot === s.name && p.group === group && !p.clientId);
      let prog = indiv?.program || indiv?.planTitle || grp?.program || grp?.planTitle || '';
      if (!prog && s.name.includes('송영')) prog = '송영서비스';
      else if (!prog && s.name.includes('점심')) prog = '점심식사';
      const start = indiv?.startTime || grp?.startTime || s.startTime;
      const end = indiv?.endTime || grp?.endTime || s.endTime;
      if (!start || !end) continue;
      blocks.push({ kind: 'plan', timeSlot: s.name, program: prog, start, end });
    }

    const overlapping = blocks.filter(b => overlapsWindow({ start: b.start, end: b.end }, winStart, winEnd));

    const creates: RecordPiece[] = [];
    const updates: { id: string; piece: RecordPiece }[] = [];
    const deletes: string[] = [];

    // 단일 삽입 블록 (항상 1건)
    creates.push({ timeSlot: program, startTime: winStart, endTime: winEnd, programCategory: program });

    for (const b of overlapping) {
      const remainders = windowRemainders({ start: b.start, end: b.end }, winStart, winEnd);

      if (b.kind === 'record') {
        if (remainders.length === 0) {
          deletes.push(b.id); // 창에 완전 포함 → 삽입이 대체
        } else {
          const [first, ...rest] = remainders;
          updates.push({ id: b.id, piece: { timeSlot: b.timeSlot, startTime: first.startTime, endTime: first.endTime, programCategory: b.program } });
          rest.forEach(rm => creates.push({ timeSlot: b.timeSlot, startTime: rm.startTime, endTime: rm.endTime, programCategory: b.program }));
        }
      } else {
        // 계획 블록: 잔여를 기록으로 생성 (중간은 삽입 블록이 대체)
        remainders.forEach(rm => creates.push({ timeSlot: b.timeSlot, startTime: rm.startTime, endTime: rm.endTime, programCategory: b.program }));
      }
    }

    return { kind: overlapping.length === 0 ? ('create' as const) : ('split' as const), creates, updates, deletes, overlapCount: overlapping.length };
  };

  /** 일정 삽입 미리보기 — 반 구성원별 적용 결과 요약 */
  const getCommonProgramInsertPreview = (group: string, date: string, winStart: string, winEnd: string, program: string): CommonProgramInsertPreview[] => {
    if (!group || !date || !winStart || !winEnd || winStart >= winEnd) return [];
    const prog = program.trim() || '(프로그램)';
    return classMatchings
      .filter(m => m.group === group)
      .map(m => {
        const name = beneficiaries.find(b => b.id === m.beneficiaryId)?.name ?? '';
        const plan = planMemberInsert(m.beneficiaryId, group, date, winStart, winEnd, prog);
        const changes = plan.kind === 'create'
          ? [`신규 ${winStart}~${winEnd} ${prog}`]
          : [`${winStart}~${winEnd} ${prog} · ${plan.overlapCount}개 시간대 조정`];
        return { beneficiaryId: m.beneficiaryId, name, kind: plan.kind, changes };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  };

  /** 일정 삽입 핸들러 — 반 구성원 각자의 그 날 일정에 [start,end] 프로그램을 끼워넣고 겹친 기록은 분할 */
  const handleCommonProgramSubmit = async ({ date, group, startTime, endTime, program, reason }: CommonProgramChangeParams) => {
    if (!userData?.organizationId) return;
    const prog = program.trim();
    if (!startTime || !endTime || startTime >= endTime || !prog) {
      toast.error('시작·종료 시간과 프로그램명을 올바르게 입력하세요.');
      return;
    }
    try {
      const members = classMatchings.filter(m => m.group === group);
      if (members.length === 0) {
        toast.error('반 구성원이 없습니다.');
        return;
      }
      const orgId = userData.organizationId;
      const uid = userData.uid ?? '';

      // 낙관적 즉시 반영을 위해 쓰기 결과를 누적 (스냅샷과 id 기준 병합)
      const deletedIds: string[] = [];
      const updatedMap = new Map<string, Partial<ActivityRecord>>();
      const createdRecords: ActivityRecord[] = [];
      const nowIso = new Date().toISOString();

      for (const m of members) {
        const name = beneficiaries.find(b => b.id === m.beneficiaryId)?.name ?? '';
        const plan = planMemberInsert(m.beneficiaryId, group, date, startTime, endTime, prog);
        for (const id of plan.deletes) {
          await deleteActivityRecord(id);
          deletedIds.push(id);
        }
        for (const u of plan.updates) {
          const fields = {
            timeSlot: u.piece.timeSlot,
            startTime: u.piece.startTime,
            endTime: u.piece.endTime,
            programCategory: u.piece.programCategory,
            status: 'completed' as const,
          };
          await updateActivityRecord(u.id, fields);
          updatedMap.set(u.id, fields);
        }
        for (const c of plan.creates) {
          const data: ActivityRecordFormData = {
            date,
            beneficiaryId: m.beneficiaryId,
            beneficiaryName: name,
            timeSlot: c.timeSlot,
            programCategory: c.programCategory,
            startTime: c.startTime,
            endTime: c.endTime,
            status: 'completed',
            supportContent: '',
            paymentApproved: false,
            paymentModified: false,
          };
          const docId = await addActivityRecord(orgId, uid, data);
          createdRecords.push({ id: docId, orgId, createdBy: uid, createdAt: nowIso, updatedAt: nowIso, ...data } as ActivityRecord);
        }
      }

      // 로컬 records 즉시 갱신 (실시간 스냅샷 지연 대비, id 기준 병합으로 중복 방지)
      const deletedSet = new Set(deletedIds);
      setRecords(prev => {
        const map = new Map(prev.map(r => [r.id, r]));
        deletedSet.forEach(id => map.delete(id));
        updatedMap.forEach((fields, id) => {
          const ex = map.get(id);
          if (ex) map.set(id, { ...ex, ...fields });
        });
        createdRecords.forEach(r => map.set(r.id, r));
        return Array.from(map.values());
      });

      // 감사 로그 (실패해도 변경 자체는 이미 반영됨)
      try {
        await addProgramChangeLog(orgId, {
          date,
          yearMonth: date.slice(0, 7),
          group,
          timeSlots: [`${startTime}~${endTime}`],
          newProgram: prog,
          startTime,
          endTime,
          reason: reason ?? '',
          affectedCount: members.length,
          changedByUid: uid,
          changedByName: userData.name ?? '',
        });
      } catch (logErr) {
        logger.error('프로그램 변경 로그 기록 실패:', logErr);
      }

      toast.success(`${members.length}명에게 ${startTime}~${endTime} ${prog} 일정을 적용했습니다.`);
      setIsCommonProgramModalOpen(false);
      // records 실시간 리스너가 자동으로 갱신하므로 별도 fetch 불필요
    } catch (error) {
      logger.error('일정 삽입 오류:', error);
      toast.error('일정 적용에 실패했습니다.');
    }
  };

  /** 기존 기록에서 프로그램명 고유 목록 추출 (자동완성용) */
  const programNames = Array.from(
    new Set(records.filter(r => r.programCategory).map(r => r.programCategory))
  );

  const displayDays = useMemo(() => {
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
  }, [currentMonth, viewType, orgSettings.excludeWeekends]);

  const WEEKDAYS = orgSettings.excludeWeekends ? ['월', '화', '수', '목', '금'] : ['일', '월', '화', '수', '목', '금', '토'];
  const gridColsClass = orgSettings.excludeWeekends ? 'grid-cols-5' : 'grid-cols-7';
  const colsCount = orgSettings.excludeWeekends ? 5 : 7;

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

  const openModal = (dateStr: string, clientId: string) => {
    setSelectedDate(dateStr);
    setSelectedClient(clientId);
    setPopoverDate(null);
    setIsModalOpen(true);
  };

  const handleStaffRecordClick = (info: StaffPopoverInfo) => {
    let maxRight: number | undefined;
    if (calendarContainerRef.current) {
      maxRight = calendarContainerRef.current.getBoundingClientRect().right;
    }
    setStaffPopover(maxRight !== undefined ? { ...info, maxRight } as StaffPopoverInfo & { maxRight: number } : info);
    setSelectedDate(info.dateStr);
    setSelectedClient(info.clientId);
    setPopoverDate(null);
    setIsModalOpen(true);
  };

  const handlePopoverToggleConfirm = async (recordId: string, currentStatus: string) => {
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

  const handleCellClick = (e: React.MouseEvent<HTMLDivElement>, dateStr: string) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setPopoverDate(dateStr);
    setPopoverAnchor({ top: rect.bottom + window.scrollY + 4, left: rect.left + window.scrollX });
    setSearchTerm('');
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
    voucherPayments,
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
    programNames
  };
}
