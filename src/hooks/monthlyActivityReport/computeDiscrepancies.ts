import { format, isWeekend } from 'date-fns';
import { calculateDurationHours } from './utils';
import { getRecordDurationHours } from '../../lib/activityRecordTime';
import type { ActivityPlan } from '../../types/activityPlan';
import type { ActivityRecord } from '../../types/activityRecord';
import type { Beneficiary } from '../../types/beneficiary';
import type { BeneficiaryMonthlyActivity } from '../../types/beneficiaryMonthlyActivity';
import { getSlotsForDate, type DailyPlanTemplate } from '../../types/dailyPlanTemplate';
import type { VoucherPayment } from '../../types/voucherPayment';
import { isLegacyGroupPlanOf, isPlanForBeneficiary, isPlanOwnedBy } from '../../lib/activityPlanOwnership';
import { resolveVoucherServiceDate } from '../../utils/voucherParserUtils';
import { computeVoucherComparisonHours } from './voucherCalculations';
import type { DiscrepanciesByClient } from './types';

type TemplateSlot = { name: string; startTime: string; endTime: string };

export interface DiscrepancyContext {
  activeClients: Beneficiary[];
  clientMapByName: Map<string, Beneficiary>;
  matchingsByClient: Map<string, string>;
  daysInMonth: Date[];
  plansByDate: Map<string, ActivityPlan[]>;
  recordsByDate: Map<string, ActivityRecord[]>;
  holidays: Record<string, string>;
  activeTemplate: TemplateSlot[];
  dailyPlanTemplatesData?: DailyPlanTemplate[];
  monthlyActivities: BeneficiaryMonthlyActivity[];
  /** 바우처 결제 내역 (활동 기록지 대조용). P열 시작시간 날짜로 매칭한다. */
  vouchers?: VoucherPayment[];
  /** 결제누락 판정 시 미래 날짜 제외 기준일. 미지정 시 호출 시점 현재. (테스트 주입용) */
  today?: Date;
}

/** 이용자별 바우처-활동기록 불일치 통계 (기존 discrepancies useMemo 본문) */
export function computeDiscrepancies(ctx: DiscrepancyContext): DiscrepanciesByClient {
  const {
    activeClients, clientMapByName, matchingsByClient, daysInMonth,
    plansByDate, recordsByDate, holidays, activeTemplate, dailyPlanTemplatesData, monthlyActivities,
    vouchers = [], today,
  } = ctx;
  // 결제누락 판정에서 오늘 이후(아직 결제가 일어나지 않은) 계획일을 제외하는 기준.
  const todayStr = format(today ?? new Date(), 'yyyy-MM-dd');

  // 바우처 결제 시간을 (서비스일자 P열 × 이용자)별로 합산한다.
  // 활동 기록지 대조 기준 날짜는 A열(승인일시)이 아니라 P열(시작시간)이다.
  // 합산은 computeVoucherComparisonHours 로 — 월 합계와 같은 규칙. 취소 행은 원결제 행 자체라
  // 제외만 하고, 그 뒤의 재결제(정상/소급) 행은 그대로 센다 (ADR-0021).
  const vouchersByKey = new Map<string, VoucherPayment[]>();
  vouchers.forEach(v => {
    const serviceDate = resolveVoucherServiceDate(v.startTime, v.approvedAt);
    if (!/^\d{4}-\d{2}-\d{2}/.test(serviceDate)) return;
    const client = clientMapByName.get(String(v.beneficiaryName || '').replace(/\s/g, ''));
    if (!client) return;
    const key = `${serviceDate}_${client.id}`;
    const arr = vouchersByKey.get(key);
    if (arr) arr.push(v); else vouchersByKey.set(key, [v]);
  });
  const voucherHoursByKey = new Map<string, number>();
  vouchersByKey.forEach((arr, key) => {
    voucherHoursByKey.set(key, computeVoucherComparisonHours(arr));
  });
  const stats: DiscrepanciesByClient = {};
  activeClients.forEach(c => {
    stats[c.id] = { match: 0, mismatch: 0, missingRecord: 0, missingVoucher: 0, missingPlan: 0, issueDates: [], mismatchDates: [], missingRecordDates: [], missingVoucherDates: [], missingPlanDates: [] };
  });

  const map = new Map<string, { plannedHours: number, activityHours: number, voucherHours: number, clientId: string, isAbsent: boolean }>();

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
                            dayPlans.some(p => isPlanOwnedBy(p, clientId) && (p.status === 'completed' || p.note));
      // 결석 등록일은 결제누락 대상에서 제외한다 (computeDailyRow 의 결석 판정과 동일 기준).
      const isAbsentDay = dayRecords.some(r => r.beneficiaryId === clientId && r.status === 'absent');

      if ((isWeekend(day) || holidayName) && !hasRealRecord) return;

      let clientTemplate = activeTemplate;
      const beneficiaryActivity = monthlyActivities.find(m => m.beneficiaryId === clientId);
      if (beneficiaryActivity?.dailyPlanTemplateId && dailyPlanTemplatesData) {
        const customTemplate = dailyPlanTemplatesData.find(t => t.id === beneficiaryActivity.dailyPlanTemplateId);
        if (customTemplate && customTemplate.slots) {
          clientTemplate = getSlotsForDate(customTemplate, day);
        }
      }

      let dailyTotal = 0;
      let dailyPlanTotal = 0;
      let hasMissingPlan = false;
      let hasNonAutoSlot = false;
      const consumedIds = new Set<string>();
      clientTemplate.forEach((slotInfo: { name: string, startTime: string, endTime: string }) => {
        const slot = slotInfo.name;
        const record = dayRecords.find(r => r.timeSlot === slot && r.beneficiaryId === clientId);
        const planRecord = dayPlans.find(p => p.timeSlot === slot && isPlanOwnedBy(p, clientId));
        const groupPlan = dayPlans.find(p => p.timeSlot === slot && isLegacyGroupPlanOf(p, groupName));

        if (record?.id) consumedIds.add(record.id);
        if (!record && !groupPlan && !planRecord) return;
        // hidden = '시간별 미이용' 자동 기록. 계획도 없으면 활동·계획 모두 없는 슬롯이므로 건너뛴다.
        // 단, 계획(group/개별)이 있으면 아래 '계획 있음' 판정을 반드시 거쳐야 한다 —
        // 송영만 이용한 날처럼 프로그램 슬롯이 미이용(hidden)이어도 계획은 존재하므로,
        // 여기서 조기 return 하면 hasNonAutoSlot 이 안 잡혀 거짓 계획미비(line 335)가 발생한다.
        const isHidden = record?.status === 'hidden';
        if (isHidden && !groupPlan && !planRecord) return;

        // 개별(1:1) 계획은 program 에, 구버전은 planTitle 에 프로그램명을 담는다 — 둘 다 인정.
        const planProgram = groupPlan?.program || groupPlan?.planTitle || planRecord?.program || planRecord?.planTitle || '';
        const isAutoNamed = slot.includes('송영') || slot.includes('점심');
        if (!isAutoNamed) {
          hasNonAutoSlot = true;
          // 정책: 비자동 슬롯에 계획(group/개별 plan)이 없으면 계획미비(빨강)로 본다.
          // 기록만 있고 계획이 없는 경우(기록 프로그램 유무와 무관)도 포함한다 —
          // off-template 요일(line 188~)의 '기록만 있으면 빨강' 정책과 동일 기준.
          if (!planProgram) {
            hasMissingPlan = true;
          }
        }

        // 시간 집계는 hidden(미이용) 슬롯을 제외한다 — 계획·활동시간 모두 미가산(기존 수치 동작 보존).
        if (isHidden) return;

        const planStartTime = groupPlan?.startTime || planRecord?.startTime || slotInfo.startTime;
        const planEndTime = groupPlan?.endTime || planRecord?.endTime || slotInfo.endTime;
        const recStartTime = record?.startTime || planStartTime;
        const recEndTime = record?.endTime || planEndTime;

        if (planProgram) {
          dailyPlanTotal += calculateDurationHours(planStartTime, planEndTime);
        }
        if (record?.status === 'completed') {
          dailyTotal += calculateDurationHours(recStartTime, recEndTime);
        }
      });

      // 템플릿 슬롯에 잡히지 않은 추가 기록(삽입/분할 조각)도 활동 시간에 가산
      dayRecords.forEach(r => {
        if (r.beneficiaryId !== clientId || r.status === 'hidden' || r.timeSlot === '기타') return;
        if (r.id && consumedIds.has(r.id)) return;
        dailyTotal += getRecordDurationHours(r, clientTemplate);
      });

      // 템플릿 밖 슬롯에 입력된 계획(계획틀 없는 요일의 ad-hoc 계획)도 '비자동 슬롯 계획 있음'으로 인정한다.
      // 이로써 계획을 입력하면 아래 계획미비(빨강) 판정이 해소된다. 기록만 있고 계획이 없는 날은
      // 여기서 잡히지 않으므로 계획미비가 그대로 유지된다(템플릿 슬롯은 위 루프에서 이미 처리).
      const templateSlotNames = new Set(clientTemplate.map(s => s.name));
      dayPlans.forEach(p => {
        if (!p.timeSlot || templateSlotNames.has(p.timeSlot)) return;
        const isClientPlan = isPlanForBeneficiary(p, clientId, groupName);
        if (!isClientPlan) return;
        const program = p.program || p.planTitle || '';
        if (!program) return;
        if (!p.timeSlot.includes('송영') && !p.timeSlot.includes('점심')) {
          hasNonAutoSlot = true;
        }
        if (p.startTime && p.endTime) {
          dailyPlanTotal += calculateDurationHours(p.startTime, p.endTime);
        }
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

      if (dailyTotal > 0 || dailyPlanTotal > 0) {
        if (!map.has(key)) {
          map.set(key, { plannedHours: 0, activityHours: 0, voucherHours: 0, clientId, isAbsent: false });
        }
        map.get(key)!.activityHours += dailyTotal;
        map.get(key)!.plannedHours += dailyPlanTotal;
        map.get(key)!.voucherHours = voucherHoursByKey.get(key) ?? 0;
        map.get(key)!.isAbsent = isAbsentDay;
      }
    });
  });

  // 시간다름: 바우처 결제 시간(P열 일자별 합산)을 기준으로 대조한다.
  // 활동기록이 있으면 기록 시간, 없으면 계획 시간을 결제 시간과 비교한다.
  // 바우처 미업로드 달은 검사하지 않는다(일지누락·결제누락과 동일 정책).
  const voucherUploaded = vouchers.length > 0;
  Array.from(map.entries()).forEach(([key, r]) => {
    const dateStr = key.split('_')[0];
    // 결제누락: 계획 또는 기록이 있는 날인데 그 서비스일자(P열)에 결제가 없으면 누락으로 본다.
    // 활동기록이 없어 계획만 있는 날도 포함한다(시간다름과 동일 정책 — 미리보기 양식엔
    // 계획이 기록 자리에 표시되므로 결제 없으면 빨강으로 강조). 단, 결석 등록일과
    // 오늘 이후(아직 결제 전) 미래 날짜는 제외한다. 바우처 미업로드 달은 점검하지 않는다.
    const isMissingVoucher =
      voucherUploaded
      && (r.activityHours > 0 || r.plannedHours > 0)
      && r.voucherHours <= 0
      && !r.isAbsent
      && dateStr <= todayStr;

    if (voucherUploaded && r.voucherHours > 0) {
      const base = r.activityHours > 0 ? r.activityHours : r.plannedHours;
      if (Math.abs(base - r.voucherHours) < 1 / 120) {
        // 30초(1/120h) 미만 차이는 일치로 본다 — 10분=1/6h 같은 비십진 분수를 누적
        // 가산하면 합이 수학적으로 같아도 1ULP(≈1.1e-16) 오차가 생겨, 직접 비교(===0)
        // 시 거짓 불일치가 발생한다. 실제 불일치는 최소 5분 단위라 30초 허용은 안전.
        stats[r.clientId].match++;
      } else {
        stats[r.clientId].mismatch++;
        if (!stats[r.clientId].firstMismatchDate) stats[r.clientId].firstMismatchDate = dateStr;
        if (!stats[r.clientId].issueDates.includes(dateStr)) stats[r.clientId].issueDates.push(dateStr);
        if (!stats[r.clientId].mismatchDates.includes(dateStr)) stats[r.clientId].mismatchDates.push(dateStr);
      }
    } else if (!isMissingVoucher) {
      // 미업로드 달이거나 결제누락에 해당하지 않으면 일치로 집계.
      // 단, 결제누락으로 잡히는 날은 match 에 넣지 않는다.
      stats[r.clientId].match++;
    }

    if (isMissingVoucher) {
      stats[r.clientId].missingVoucher++;
      if (!stats[r.clientId].firstMissingVoucherDate) stats[r.clientId].firstMissingVoucherDate = dateStr;
      if (!stats[r.clientId].issueDates.includes(dateStr)) stats[r.clientId].issueDates.push(dateStr);
      if (!stats[r.clientId].missingVoucherDates.includes(dateStr)) stats[r.clientId].missingVoucherDates.push(dateStr);
    }
  });

  // 바우처 역대조: 결제(P열 시작시간 일자)는 있는데 그 날짜에 계획·활동기록이 전혀 없으면 일지누락.
  // 위 map 은 계획·기록이 있는 날만 담으므로, 결제만 있는 날은 여기서 따로 잡아야 한다.
  const monthPrefix = daysInMonth.length > 0 ? format(daysInMonth[0], 'yyyy-MM') : '';
  voucherHoursByKey.forEach((hours, key) => {
    if (hours <= 0) return; // 취소·인정결제로 상쇄된 날은 제외
    const dateStr = key.slice(0, 10);
    const clientId = key.slice(11);
    if (!dateStr.startsWith(monthPrefix)) return;
    const entry = map.get(key);
    if (entry && (entry.plannedHours > 0 || entry.activityHours > 0)) return;
    const stat = stats[clientId];
    if (!stat) return;
    stat.missingRecord++;
    if (!stat.issueDates.includes(dateStr)) stat.issueDates.push(dateStr);
    if (!stat.missingRecordDates.includes(dateStr)) stat.missingRecordDates.push(dateStr);
  });

  Object.values(stats).forEach(stat => {
    stat.issueDates.sort();
    stat.mismatchDates.sort();
    stat.missingRecordDates.sort();
    stat.missingVoucherDates.sort();
    stat.missingPlanDates.sort();
    // 역대조는 바우처 배열 순서로 쌓이므로 정렬 후 가장 이른 날짜로 확정
    if (stat.missingRecordDates.length > 0) stat.firstMissingRecordDate = stat.missingRecordDates[0];
  });

  return stats;
}
