/**
 * useMonthlyCalculations 의 거대 계산 로직(불일치 통계·월간 보고서 행 생성)을
 * 순수 함수로 분리한 모듈. 훅은 컨텍스트 객체를 만들어 이 함수들을 호출만 한다.
 * (로직은 기존 useMemo 본문을 그대로 옮긴 것으로 동작 변화 없음)
 */
import { format, isWeekend } from 'date-fns';
import { ko } from 'date-fns/locale';
import { calculateDurationHours, assignFundSources, type FlatSlot, type SlotCategory, type CitySplitSlot } from './utils';
import { getRecordTimeRange, getRecordDurationHours } from '../../lib/activityRecordTime';
import type { ActivityPlan } from '../../types/activityPlan';
import type { ActivityRecord } from '../../types/activityRecord';
import type { Beneficiary } from '../../types/beneficiary';
import type { User as AppUser } from '../../types/user';
import type { ClassMatching } from '../../types/classMatching';
import type { VoucherPayment } from '../../types/voucherPayment';
import type { BeneficiaryMonthlyActivity } from '../../types/beneficiaryMonthlyActivity';
import type { CityHoursSetting } from '../../types/cityHoursSetting';
import { getSlotsForDate, type DailyPlanTemplate } from '../../types/dailyPlanTemplate';
import { getBeneficiaryHoursForMonth } from '../../lib/beneficiaryUtils';

type TemplateSlot = { name: string; startTime: string; endTime: string };

export interface DiscrepancyContext {
  activeClients: Beneficiary[];
  vouchers: VoucherPayment[];
  clientMapByName: Map<string, Beneficiary>;
  matchingsByClient: Map<string, string>;
  daysInMonth: Date[];
  plansByDate: Map<string, ActivityPlan[]>;
  recordsByDate: Map<string, ActivityRecord[]>;
  holidays: Record<string, string>;
  activeTemplate: TemplateSlot[];
  dailyPlanTemplatesData?: any[];
  monthlyActivities: BeneficiaryMonthlyActivity[];
}

export interface ReportDataContext {
  daysInMonth: Date[];
  selectedClient: string;
  plansByDate: Map<string, ActivityPlan[]>;
  recordsByDate: Map<string, ActivityRecord[]>;
  holidays: Record<string, string>;
  activeTemplate: TemplateSlot[];
  matching: ClassMatching | undefined;
  assignedStaff: AppUser | undefined;
  getSlotCategory: (programName: string) => string;
  beneficiaries: Beneficiary[];
  dailyPlanTemplatesData?: any[];
  discrepancies: ReturnType<typeof computeDiscrepancies>;
  monthlyActivities: BeneficiaryMonthlyActivity[];
  cityHoursSettings: CityHoursSetting[];
  currentMonth: Date;
}

/** 이용자별 바우처-활동기록 불일치 통계 (기존 discrepancies useMemo 본문) */
export function computeDiscrepancies(ctx: DiscrepancyContext) {
  const {
    activeClients, vouchers, clientMapByName, matchingsByClient, daysInMonth,
    plansByDate, recordsByDate, holidays, activeTemplate, dailyPlanTemplatesData, monthlyActivities,
  } = ctx;
    const stats: Record<string, {
      match: number;
      mismatch: number;
      missingRecord: number;
      missingVoucher: number;
      missingPlan: number;
      firstMismatchDate?: string;
      firstMissingRecordDate?: string;
      firstMissingVoucherDate?: string;
      firstMissingPlanDate?: string;
      issueDates: string[];
      mismatchDates: string[];
      missingRecordDates: string[];
      missingVoucherDates: string[];
      missingPlanDates: string[];
    }> = {};
    activeClients.forEach(c => {
      stats[c.id] = { match: 0, mismatch: 0, missingRecord: 0, missingVoucher: 0, missingPlan: 0, issueDates: [], mismatchDates: [], missingRecordDates: [], missingVoucherDates: [], missingPlanDates: [] };
    });

    const map = new Map<string, { voucherHours: number, activityHours: number, clientId: string }>();

    vouchers.forEach(v => {
      let startDateStr = '';
      if (v.startTime) {
        const stStr = String(v.startTime).trim();
        const numVal = Number(stStr);
        if (!isNaN(numVal) && numVal > 20000) {
          const excelEpoch = new Date(Date.UTC(1899, 11, 30));
          const dt = new Date(excelEpoch.getTime() + numVal * 86400000);
          startDateStr = dt.toISOString().split('T')[0];
        } else {
          startDateStr = stStr.substring(0, 10).replace(/[\\/.]/g, '-');
        }
      }
      const isDate = /^\d{4}-\d{2}-\d{2}/.test(startDateStr);
      let dateKey = isDate ? startDateStr : (v.approvedAt ? String(v.approvedAt).substring(0, 10).replace(/[\\/.]/g, '-') : '');
      
      if (/^\d{8}$/.test(dateKey)) {
        dateKey = `${dateKey.slice(0, 4)}-${dateKey.slice(4, 6)}-${dateKey.slice(6, 8)}`;
      }
      
      const bName = String(v.beneficiaryName || '').replace(/\s/g, '');
      
      const c = clientMapByName.get(bName);
      if (!c) return;

      const key = `${dateKey}_${c.id}`;
      if (!map.has(key)) {
        map.set(key, { voucherHours: 0, activityHours: 0, clientId: c.id });
      }
      
      const vRecord = v as VoucherPayment & { usedHours?: number };
      const baseMins = Math.abs(vRecord.totalMinutes || (vRecord.usedHours ? vRecord.usedHours * 60 : 0));
      const baseHours = baseMins / 60;
      let hours = 0;
      if (v.paymentType === '정상결제' || v.paymentType === '소급결제') {
        hours += baseHours;
      } else if (v.paymentType === '승인취소' || v.paymentType === '매입취소') {
        hours -= baseHours;
      }
      if (v.serviceType === '인정결제') {
        hours -= baseHours;
      }
      map.get(key)!.voucherHours += hours;
    });

    activeClients.forEach(c => {
      const clientId = c.id;
      const groupName = matchingsByClient.get(clientId);

      daysInMonth.forEach(day => {
        const dateStr = format(day, 'yyyy-MM-dd');
        const key = `${dateStr}_${clientId}`;
        const dayPlans = plansByDate.get(dateStr) || [];
        const dayRecords = recordsByDate.get(dateStr) || [];
        const holidayName = holidays[dateStr];

        const hasRealRecord = dayRecords.some(r => r.beneficiaryId === clientId && r.status === 'completed') || 
                              dayPlans.some(p => p.clientId === clientId && (p.status === 'completed' || p.note));

        if ((isWeekend(day) || holidayName) && !hasRealRecord) return;

        let clientTemplate = activeTemplate;
        const beneficiaryActivity = monthlyActivities.find(m => m.beneficiaryId === clientId);
        if (beneficiaryActivity?.dailyPlanTemplateId && dailyPlanTemplatesData) {
          const customTemplate = dailyPlanTemplatesData.find((t: any) => t.id === beneficiaryActivity.dailyPlanTemplateId) as DailyPlanTemplate | undefined;
          if (customTemplate && customTemplate.slots) {
            clientTemplate = getSlotsForDate(customTemplate, day);
          }
        }

        let dailyTotal = 0;
        let hasMissingPlan = false;
        let hasNonAutoSlot = false;
        const consumedIds = new Set<string>();
        clientTemplate.forEach((slotInfo: { name: string, startTime: string, endTime: string }) => {
          const slot = slotInfo.name;
          const record = dayRecords.find(r => r.timeSlot === slot && r.beneficiaryId === clientId);
          const planRecord = dayPlans.find(p => p.timeSlot === slot && p.clientId === clientId);
          const groupPlan = dayPlans.find(p => p.timeSlot === slot && p.group === groupName && !p.clientId);

          if (record?.id) consumedIds.add(record.id);
          if (!record && !groupPlan && !planRecord) return;
          if (record?.status === 'hidden') return;

          const planProgram = groupPlan?.program || groupPlan?.planTitle || planRecord?.planTitle || '';
          const recordProgram = record?.programCategory || '';
          const isAutoNamed = slot.includes('송영') || slot.includes('점심');
          if (!isAutoNamed) {
            hasNonAutoSlot = true;
            if (!planProgram && !recordProgram) {
              hasMissingPlan = true;
            }
          }

          const planStartTime = groupPlan?.startTime || planRecord?.startTime || slotInfo.startTime;
          const planEndTime = groupPlan?.endTime || planRecord?.endTime || slotInfo.endTime;
          const recStartTime = record?.startTime || planStartTime;
          const recEndTime = record?.endTime || planEndTime;

          dailyTotal += calculateDurationHours(recStartTime, recEndTime);
        });

        // 템플릿 슬롯에 잡히지 않은 추가 기록(삽입/분할 조각)도 활동 시간에 가산
        dayRecords.forEach(r => {
          if (r.beneficiaryId !== clientId || r.status === 'hidden' || r.timeSlot === '기타') return;
          if (r.id && consumedIds.has(r.id)) return;
          dailyTotal += getRecordDurationHours(r, clientTemplate);
        });

        // 활동은 있는데(점심/송영 포함) 비자동 슬롯 계획이 전혀 없으면 계획미비
        if (dailyTotal > 0 && !hasNonAutoSlot) {
          hasMissingPlan = true;
        }

        if (hasMissingPlan) {
          stats[clientId].missingPlan++;
          if (!stats[clientId].firstMissingPlanDate) stats[clientId].firstMissingPlanDate = dateStr;
          if (!stats[clientId].issueDates.includes(dateStr)) stats[clientId].issueDates.push(dateStr);
          if (!stats[clientId].missingPlanDates.includes(dateStr)) stats[clientId].missingPlanDates.push(dateStr);
        }

        if (dailyTotal > 0) {
          if (!map.has(key)) {
            map.set(key, { voucherHours: 0, activityHours: 0, clientId });
          }
          map.get(key)!.activityHours += dailyTotal;
        }
      });
    });

    Array.from(map.entries()).forEach(([key, r]) => {
      const dateStr = key.split('_')[0];
      const diff = Math.abs(r.voucherHours - r.activityHours);
      if (r.voucherHours > 0 && r.activityHours === 0) {
        stats[r.clientId].missingRecord++;
        if (!stats[r.clientId].firstMissingRecordDate) stats[r.clientId].firstMissingRecordDate = dateStr;
        if (!stats[r.clientId].issueDates.includes(dateStr)) stats[r.clientId].issueDates.push(dateStr);
        if (!stats[r.clientId].missingRecordDates.includes(dateStr)) stats[r.clientId].missingRecordDates.push(dateStr);
      } else if (r.voucherHours === 0 && r.activityHours > 0) {
        stats[r.clientId].missingVoucher++;
        if (!stats[r.clientId].firstMissingVoucherDate) stats[r.clientId].firstMissingVoucherDate = dateStr;
        if (!stats[r.clientId].issueDates.includes(dateStr)) stats[r.clientId].issueDates.push(dateStr);
        if (!stats[r.clientId].missingVoucherDates.includes(dateStr)) stats[r.clientId].missingVoucherDates.push(dateStr);
      } else if (diff === 0) {
        stats[r.clientId].match++;
      } else {
        stats[r.clientId].mismatch++;
        if (!stats[r.clientId].firstMismatchDate) stats[r.clientId].firstMismatchDate = dateStr;
        if (!stats[r.clientId].issueDates.includes(dateStr)) stats[r.clientId].issueDates.push(dateStr);
        if (!stats[r.clientId].mismatchDates.includes(dateStr)) stats[r.clientId].mismatchDates.push(dateStr);
      }
    });

    Object.values(stats).forEach(stat => {
      stat.issueDates.sort();
      stat.mismatchDates.sort();
      stat.missingRecordDates.sort();
      stat.missingVoucherDates.sort();
      stat.missingPlanDates.sort();
    });

    return stats;
}

/** 선택된 이용자의 월간 보고서 행/합계 생성 (기존 reportData useMemo 본문) */
export function computeReportData(ctx: ReportDataContext) {
  const {
    daysInMonth, selectedClient, plansByDate, recordsByDate, holidays, activeTemplate,
    matching, assignedStaff, getSlotCategory, beneficiaries, dailyPlanTemplatesData,
    discrepancies, monthlyActivities, cityHoursSettings, currentMonth,
  } = ctx;
    let tPlanned = 0;
    let tInternal = 0;
    let tExternal = 0;
    let tCoop = 0;
    let tTrans = 0;

    const filteredDays = daysInMonth.filter(day => !isWeekend(day));

    const generatedRows = filteredDays.map(day => {
      const dateStr = format(day, 'yyyy-MM-dd');
      const dayPlans = plansByDate.get(dateStr) || [];
      const dayRecords = recordsByDate.get(dateStr) || [];

      // 명시적 결석(직원이 결석 등록) — timeSlot 없는 일 단위 기록.
      // 슬롯 매칭이 안 되므로 활동/계획 처리보다 먼저 (결) 사유로 표기하고 시간은 0으로 둔다.
      const absentRecord = dayRecords.find(r => r.beneficiaryId === selectedClient && r.status === 'absent');
      if (absentRecord) {
        return {
          date: day,
          dayStr: format(day, 'd'),
          dayOfWeek: format(day, 'EEE', { locale: ko }),
          provider: assignedStaff?.name || '',
          planText: '',
          recordText: '',
          noteText: `(결) ${absentRecord.specialNote || '결석'}`,
          dailyInternal: 0,
          dailyExternal: 0,
          dailyCoop: 0,
          dailyTrans: 0,
          flatPlanSlots: [] as FlatSlot[],
          flatRecordSlots: [] as FlatSlot[],
        };
      }

      const holidayName = holidays[dateStr];
      const hasRealRecord = dayRecords.some(r => r.beneficiaryId === selectedClient && r.status === 'completed') ||
                            dayPlans.some(p => p.clientId === selectedClient && (p.status === 'completed' || p.note));

      if (holidayName && !hasRealRecord) {
        return {
          date: day,
          dayStr: format(day, 'd'),
          dayOfWeek: format(day, 'EEE', { locale: ko }),
          provider: assignedStaff?.name || '',
          planText: '',
          recordText: '',
          noteText: `(결)${holidayName}`,
          dailyInternal: 0,
          dailyExternal: 0,
          dailyCoop: 0,
          dailyTrans: 0,
          flatPlanSlots: [] as FlatSlot[],
          flatRecordSlots: [] as FlatSlot[],
        };
      }
      let clientTemplate = activeTemplate;
      const selectedBeneficiaryActivity = monthlyActivities.find(m => m.beneficiaryId === selectedClient);
      if (selectedBeneficiaryActivity?.dailyPlanTemplateId && dailyPlanTemplatesData) {
        const customTemplate = dailyPlanTemplatesData.find((t: any) => t.id === selectedBeneficiaryActivity.dailyPlanTemplateId) as DailyPlanTemplate | undefined;
        if (customTemplate && customTemplate.slots) {
          clientTemplate = getSlotsForDate(customTemplate, day);
        }
      }
      
      const hasAnyPlanOrRecord = clientTemplate.some((slotInfo: any) => {
        const slot = slotInfo.name;
        return dayRecords.some(r => r.timeSlot === slot && r.beneficiaryId === selectedClient) ||
               dayPlans.some(p => p.timeSlot === slot && p.clientId === selectedClient) ||
               dayPlans.some(p => p.timeSlot === slot && p.group === matching?.group && !p.clientId);
      });

      const sortedSlots = clientTemplate.map((slotInfo: any) => {
        const slot = slotInfo.name;
        const record = dayRecords.find(r => r.timeSlot === slot && r.beneficiaryId === selectedClient);
        const planRecord = dayPlans.find(p => p.timeSlot === slot && p.clientId === selectedClient);
        const groupPlan = dayPlans.find(p => p.timeSlot === slot && p.group === matching?.group && !p.clientId);
        return { slot, slotInfo, record, planRecord, groupPlan };
      }).filter(s => s.record || s.planRecord || s.groupPlan || (hasAnyPlanOrRecord && (s.slot.includes('송영') || s.slot.includes('점심'))));

      const hiddenSlots = dayRecords.filter(r => r.beneficiaryId === selectedClient && r.status === 'hidden');
      const times = hiddenSlots.map(record => {
        const plan = dayPlans.find(p => p.timeSlot === record.timeSlot && p.clientId === selectedClient);
        const slotInfo = clientTemplate.find((t: any) => t.name === record.timeSlot);
        const defaultTime = slotInfo ? { start: slotInfo.startTime, end: slotInfo.endTime } : { start: '09:00', end: '10:00' };
        const startTime = (record.startTime?.includes(':') ? record.startTime : (plan?.startTime?.includes(':') ? plan.startTime : defaultTime.start)) || defaultTime.start;
        const endTime = (record.endTime?.includes(':') ? record.endTime : (plan?.endTime?.includes(':') ? plan.endTime : defaultTime.end)) || defaultTime.end;
        return { start: startTime, end: endTime };
      });
      
      times.sort((a, b) => a.start.localeCompare(b.start));
      const mergedTimes: {start: string, end: string}[] = [];
      times.forEach(t => {
        if (mergedTimes.length === 0) {
          mergedTimes.push(t);
        } else {
          const last = mergedTimes[mergedTimes.length - 1];
          if (t.start <= last.end) {
            if (t.end > last.end) last.end = t.end;
          } else {
            mergedTimes.push(t);
          }
        }
      });
      const hiddenSlotTimesStr = mergedTimes.map(t => `${t.start}~${t.end}`).join(', ');

      const dailyNoteRecord = dayRecords.find(r => r.timeSlot === '기타' && r.beneficiaryId === selectedClient);
      let noteText = dailyNoteRecord?.activityNote || '';
      
      if (!noteText && mergedTimes.length > 0) {
        noteText = `${hiddenSlotTimesStr} 미이용`;
      }

      if (dailyNoteRecord?.specialNote) {
        noteText = `[${dailyNoteRecord.specialNote}] ${noteText}`.trim();
      }
      const hasNote = !!(dailyNoteRecord?.activityNote || noteText);

      const planTexts: string[] = [];
      let recordTexts: string[] = [];
      
      let dailyInternal = 0;
      let dailyExternal = 0;
      let dailyCoop = 0;
      let dailyTrans = 0;
      let dailyPlannedTime = 0;

      let planInternal = 0;
      let planExternal = 0;
      let planCoop = 0;
      let planTrans = 0;

      const dayFlatPlanSlots: FlatSlot[] = [];
      const dayFlatRecordSlots: FlatSlot[] = [];

      sortedSlots.forEach(({ slot, slotInfo, record, planRecord, groupPlan }) => {
        const planStartTime = groupPlan?.startTime || planRecord?.startTime || slotInfo.startTime;
        const planEndTime = groupPlan?.endTime || planRecord?.endTime || slotInfo.endTime;
        let planProgram = groupPlan?.program || groupPlan?.planTitle || planRecord?.planTitle || '';
        
        if (!planProgram && slot.includes('송영')) {
          planProgram = '송영서비스';
        } else if (!planProgram && slot.includes('점심')) {
          planProgram = '점심식사';
        }
        
        const planTimeStr = (planStartTime && planEndTime) ? `${planStartTime}~${planEndTime}` : '';
        const planHours = calculateDurationHours(planStartTime, planEndTime);
        
        if (planTimeStr && planProgram) {
          planTexts.push(`${planTimeStr} ${planProgram}`);
          dailyPlannedTime += planHours;

          const cat = getSlotCategory(planProgram) as SlotCategory;
          if (cat === '송영') planTrans += planHours;
          else if (cat === '외부') planExternal += planHours;
          else if (cat === '협력') planCoop += planHours;
          else if (cat === '내부') planInternal += planHours;

          dayFlatPlanSlots.push({
            date: dateStr,
            dayStr: format(day, 'd'),
            dayOfWeek: format(day, 'EEE', { locale: ko }),
            provider: assignedStaff?.name || '',
            startTime: planStartTime,
            endTime: planEndTime,
            category: cat,
            program: planProgram,
            hours: planHours,
          });
        }

        if (record?.status === 'hidden') return;

        const recStartTime = record?.startTime || planStartTime;
        const recEndTime = record?.endTime || planEndTime;
        const recProgram = record?.programCategory || planProgram;
        
        const recTimeStr = (recStartTime && recEndTime) ? `${recStartTime}~${recEndTime}` : '';
        const recHours = calculateDurationHours(recStartTime, recEndTime);
        
        if (recTimeStr && recProgram) {
          recordTexts.push(`${recTimeStr} ${recProgram}`);

          const cat = getSlotCategory(recProgram) as SlotCategory;
          if (cat === '송영') dailyTrans += recHours;
          else if (cat === '외부') dailyExternal += recHours;
          else if (cat === '협력') dailyCoop += recHours;
          else if (cat === '내부') dailyInternal += recHours;

          dayFlatRecordSlots.push({
            date: dateStr,
            dayStr: format(day, 'd'),
            dayOfWeek: format(day, 'EEE', { locale: ko }),
            provider: record?.substituteStaffName || dailyNoteRecord?.substituteStaffName || assignedStaff?.name || '',
            startTime: recStartTime,
            endTime: recEndTime,
            category: cat,
            program: recProgram,
            hours: recHours,
          });
        }
      });

      // 템플릿 슬롯에 잡히지 않은 추가 기록(삽입/분할 조각)을 기록 측에 가산
      const consumedRecordIds = new Set(sortedSlots.map(s => s.record?.id).filter(Boolean) as string[]);
      const extraRecords = dayRecords.filter(r =>
        r.beneficiaryId === selectedClient && r.status !== 'hidden' && r.timeSlot !== '기타'
        && r.id && !consumedRecordIds.has(r.id)
      );
      extraRecords.forEach(r => {
        const { start, end } = getRecordTimeRange(r, clientTemplate);
        const program = r.programCategory || '';
        const hrs = calculateDurationHours(start, end);
        if (!start || !end || !program || hrs <= 0) return;
        recordTexts.push(`${start}~${end} ${program}`);
        const cat = getSlotCategory(program) as SlotCategory;
        if (cat === '송영') dailyTrans += hrs;
        else if (cat === '외부') dailyExternal += hrs;
        else if (cat === '협력') dailyCoop += hrs;
        else if (cat === '내부') dailyInternal += hrs;
        dayFlatRecordSlots.push({
          date: dateStr,
          dayStr: format(day, 'd'),
          dayOfWeek: format(day, 'EEE', { locale: ko }),
          provider: r.substituteStaffName || dailyNoteRecord?.substituteStaffName || assignedStaff?.name || '',
          startTime: start,
          endTime: end,
          category: cat,
          program,
          hours: hrs,
        });
      });

      const hasCustomRecord = dayRecords.some(r => r.beneficiaryId === selectedClient && (r.status === 'completed' || r.status === 'hidden'));

      if (!hasNote && !hasCustomRecord) {
        recordTexts = [...planTexts];
        dailyInternal = planInternal;
        dailyExternal = planExternal;
        dailyCoop = planCoop;
        dailyTrans = planTrans;
        dayFlatRecordSlots.length = 0;
        dayFlatRecordSlots.push(...dayFlatPlanSlots);
      }

      // 기록 텍스트를 시작 시간순으로 정렬 (기존 슬롯은 이미 시간순 → 변화 없음, 추가 기록만 제자리)
      recordTexts.sort((a, b) => a.slice(0, 5).localeCompare(b.slice(0, 5)));

      tInternal += dailyInternal;
      tExternal += dailyExternal;
      tCoop += dailyCoop;
      tTrans += dailyTrans;
      tPlanned += dailyPlannedTime;

      const clientStats = discrepancies[selectedClient];
      const hasIssue = clientStats ? clientStats.issueDates.includes(dateStr) : false;

      return {
        hasIssue,
        date: day,
        dayStr: format(day, 'd'),
        dayOfWeek: format(day, 'EEE', { locale: ko }),
        provider: dailyNoteRecord?.substituteStaffName || assignedStaff?.name || '',
        planText: planTexts.join('\n'),
        recordText: recordTexts.join('\n'),
        noteText: noteText,
        dailyInternal,
        dailyExternal,
        dailyCoop,
        dailyTrans,
        flatPlanSlots: dayFlatPlanSlots,
        flatRecordSlots: dayFlatRecordSlots,
      };
    });

    const tActivity = tInternal + tExternal + tCoop + tTrans;
    const pTime = tInternal + tExternal + tCoop;

    const currentMonthlyActivity = monthlyActivities.find(m => m.beneficiaryId === selectedClient);
    const reducedHoursReason = currentMonthlyActivity?.reducedHoursReason || '';

    // === 시비 적용자: 슬롯을 국비/시비로 분할 + 카테고리×재원 합계 산출 ===
    const selectedBeneficiary = beneficiaries.find(b => b.id === selectedClient);
    const ym = format(currentMonth, 'yyyy-MM');
    const capInfo = selectedBeneficiary
      ? getBeneficiaryHoursForMonth(selectedBeneficiary, ym)
      : { allottedHours: 132, cityHours: null, isActive: true };
    const nationalCap = capInfo.allottedHours;
    // 월별 '이번 달 시비 적용' 토글이 켜져 있으면, 기관 cityHoursSettings 이력에서
    // 현재 월에 적용되는 cityHours 값을 가져온다. 베네피셔리 고정 cityHours는 폴백.
    const cityToggleOn = !!currentMonthlyActivity?.cityHoursEnabled;
    const applicableCitySetting = cityHoursSettings
      .filter(s => s.effectiveFrom <= ym)
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
    const cityHours = cityToggleOn
      ? (applicableCitySetting?.cityHours ?? capInfo.cityHours)
      : undefined;
    let cityReportData: {
      rows: Array<{
        dayStr: string;
        dayOfWeek: string;
        provider: string;
        noteText: string;
        planSlots: CitySplitSlot[];
        recordSlots: CitySplitSlot[];
      }>;
      totals: Record<SlotCategory, { 합계: number; 국비: number; 시비: number }>;
      programTime: number;
      transTime: number;
      totalActivityTime: number;
      totalPlannedTime: number;
      allottedHours: number;
      cityHours: number;
      reducedHoursReason: string;
    } | null = null;

    if (cityHours != null && cityHours > 0) {
      const allPlan: FlatSlot[] = [];
      const allRecord: FlatSlot[] = [];
      generatedRows.forEach(r => {
        const pr = r as { flatPlanSlots?: FlatSlot[]; flatRecordSlots?: FlatSlot[] };
        if (pr.flatPlanSlots) allPlan.push(...pr.flatPlanSlots);
        if (pr.flatRecordSlots) allRecord.push(...pr.flatRecordSlots);
      });
      const splitPlan = assignFundSources(allPlan, nationalCap);
      const splitRecord = assignFundSources(allRecord, nationalCap);

      const cats: SlotCategory[] = ['내부', '외부', '협력', '송영'];
      const totals = cats.reduce((acc, c) => {
        acc[c] = { 합계: 0, 국비: 0, 시비: 0 };
        return acc;
      }, {} as Record<SlotCategory, { 합계: number; 국비: number; 시비: number }>);

      allRecord.forEach(s => {
        totals[s.category].합계 += s.hours;
      });
      splitRecord.forEach(daySlots => {
        daySlots.forEach(s => {
          if (s.fund === '국') totals[s.category].국비 += s.hours;
          else totals[s.category].시비 += s.hours;
        });
      });

      const cityRows = generatedRows.map(r => {
        const dateKey = r.date ? format(r.date, 'yyyy-MM-dd') : '';
        return {
          dayStr: r.dayStr || '',
          dayOfWeek: r.dayOfWeek || '',
          provider: r.provider || '',
          noteText: r.noteText || '',
          planSlots: splitPlan.get(dateKey) || [],
          recordSlots: splitRecord.get(dateKey) || [],
        };
      });

      const cityActivity = cats.reduce((s, c) => s + totals[c].합계, 0);
      cityReportData = {
        rows: cityRows,
        totals,
        programTime: totals.내부.합계 + totals.외부.합계 + totals.협력.합계,
        transTime: totals.송영.합계,
        totalActivityTime: cityActivity,
        totalPlannedTime: tPlanned,
        allottedHours: nationalCap,
        cityHours,
        reducedHoursReason,
      };
    }

    return {
      rows: generatedRows,
      totalPlannedTime: tPlanned,
      totalInternalTime: tInternal,
      totalExternalTime: tExternal,
      totalCoopTime: tCoop,
      totalTransTime: tTrans,
      totalActivityTime: tActivity,
      programTime: pTime,
      reducedHoursReason,
      cityReportData,
    };
}
