/**
 * computeActivityBreakdownByBeneficiary — 통계 활동 구성비의 집계기.
 *
 * 이 테스트가 지키는 계약은 하나다: **기록지(computeReportData)와 카테고리별 시간이 같아야
 * 한다.** 통계가 활동기록만 단순 합산하던 시절 같은 달·같은 사람의 활동시간이 기록지와 갈렸고
 * (2026-06 김종호: 기록지 190.0h vs 통계 19h), 그 결과 시비 정산에서 통째로 빠졌다. 총합은
 * 이미 같은 함수로 통일했지만, 구성비는 카테고리별로 갈릴 수 있어 여기서 네 갈래를 모두 묶어
 * 비교한다.
 */
import { describe, it, expect } from 'vitest';
import {
  computeActivityBreakdownByBeneficiary,
  computeActivityHoursByBeneficiary,
  computeReportData,
} from '../../../hooks/monthlyActivityReport/monthlyReportCalculations';
import { DEFAULT_TEMPLATE } from '../../../hooks/monthlyActivityReport/utils';

const MON = '2026-06-01';
const TUE = '2026-06-02';
const days = [MON, TUE].map(d => new Date(`${d}T00:00:00`));

const getSlotCategory = (p: string) =>
  p.includes('송영') ? '송영' : p.includes('(협)') ? '협력' : p.includes('외부') ? '외부' : '내부';

const b1 = { id: 'b1', name: '김선영', isActive: true };
const b2 = { id: 'b2', name: '주중호', isActive: true };
const beneficiaries = [b1, b2] as never[];
const classMatchings = [
  { beneficiaryId: 'b1', group: 'A반' },
  { beneficiaryId: 'b2', group: 'B반' },
] as never[];

const plan = (date: string, timeSlot: string, group: string, program: string, startTime: string, endTime: string) =>
  ({ id: `p-${date}-${timeSlot}-${group}`, date, timeSlot, group, program, startTime, endTime });

const record = (date: string, timeSlot: string, beneficiaryId: string, program: string, startTime: string, endTime: string) =>
  ({ id: `r-${date}-${timeSlot}-${beneficiaryId}`, beneficiaryId, date, timeSlot, programCategory: program, status: 'completed', startTime, endTime });

/** A반(b1) 은 내부·협력·송영, B반(b2) 은 외부만 이용한 이틀치 계획·기록 */
const plansByDate = new Map<string, unknown[]>([
  [MON, [
    plan(MON, '오전', 'A반', '미술', '09:30', '12:00'),
    plan(MON, '오후1', 'A반', '지역사회 나들이 (협)행복센터', '13:00', '15:00'),
    plan(MON, '오전', 'B반', '외부 체육활동', '09:30', '11:30'),
  ]],
  [TUE, [
    plan(TUE, '오전', 'A반', '음악', '09:30', '12:00'),
    plan(TUE, '송영', 'A반', '송영', '08:30', '09:30'),
  ]],
]);

const recordsByDate = new Map<string, unknown[]>([
  [MON, [
    record(MON, '오전', 'b1', '미술', '09:30', '12:00'),
    record(MON, '오후1', 'b1', '지역사회 나들이 (협)행복센터', '13:00', '15:00'),
    record(MON, '오전', 'b2', '외부 체육활동', '09:30', '11:30'),
  ]],
  // 화요일은 활동기록이 없다 — 기록지는 이런 날 계획을 기록으로 간주해 가산한다.
  [TUE, []],
]);

function multiCtx(): never {
  return {
    beneficiaries,
    classMatchings,
    daysInMonth: days,
    plansByDate,
    recordsByDate,
    holidays: {},
    activeTemplate: DEFAULT_TEMPLATE,
    getSlotCategory,
    dailyPlanTemplatesData: [],
    monthlyActivities: [],
  } as never;
}

/** 같은 입력으로 기록지 한 명분을 계산한다 */
function reportFor(selectedClient: string, group: string) {
  return computeReportData({
    daysInMonth: days,
    selectedClient,
    plansByDate,
    recordsByDate,
    holidays: {},
    activeTemplate: DEFAULT_TEMPLATE,
    matching: { group, beneficiaryId: selectedClient },
    assignedStaff: { name: '조아진' },
    getSlotCategory,
    beneficiaries,
    dailyPlanTemplatesData: [],
    discrepancies: {},
    monthlyActivities: [],
    cityHoursSettings: [],
    currentMonth: new Date(`${MON}T00:00:00`),
  } as never);
}

describe('computeActivityBreakdownByBeneficiary', () => {
  it('카테고리별 시간이 기록지(computeReportData)와 정확히 일치한다', () => {
    const breakdown = computeActivityBreakdownByBeneficiary(multiCtx());

    ([['b1', 'A반'], ['b2', 'B반']] as const).forEach(([id, group]) => {
      const report = reportFor(id, group);
      const hours = breakdown.get(id)!;
      expect(hours.internal).toBe(report.totalInternalTime);
      expect(hours.external).toBe(report.totalExternalTime);
      expect(hours.coop).toBe(report.totalCoopTime);
      expect(hours.trans).toBe(report.totalTransTime);
      expect(hours.total).toBe(report.totalActivityTime);
    });
  });

  it('총합은 네 카테고리의 합이다', () => {
    computeActivityBreakdownByBeneficiary(multiCtx()).forEach(h => {
      expect(h.total).toBeCloseTo(h.internal + h.external + h.coop + h.trans, 10);
    });
  });

  it('활동기록이 없는 날의 계획도 기록지와 같은 규칙으로 가산한다', () => {
    // 화요일은 기록이 없고 계획(내부 2.5h + 송영 1h)만 있다 — 기록지는 이를 기록으로 본다.
    const b1Hours = computeActivityBreakdownByBeneficiary(multiCtx()).get('b1')!;
    expect(b1Hours.internal).toBe(5);   // 월 미술 2.5h + 화 음악 2.5h
    expect(b1Hours.coop).toBe(2);       // 월 (협)행복센터 2h
    expect(b1Hours.trans).toBe(1);      // 화 송영 1h
    expect(b1Hours.external).toBe(0);
  });

  it('반이 다른 당사자에게 남의 그룹 계획을 섞어 넣지 않는다', () => {
    const b2Hours = computeActivityBreakdownByBeneficiary(multiCtx()).get('b2')!;
    expect(b2Hours.external).toBe(2);   // B반 외부 체육활동 2h 만
    expect(b2Hours.internal).toBe(0);
    expect(b2Hours.coop).toBe(0);
  });

  it('computeActivityHoursByBeneficiary 는 같은 집계의 총합만 돌려준다', () => {
    const breakdown = computeActivityBreakdownByBeneficiary(multiCtx());
    const totals = computeActivityHoursByBeneficiary(multiCtx());
    expect([...totals.keys()].sort()).toEqual([...breakdown.keys()].sort());
    totals.forEach((total, id) => {
      expect(total).toBe(breakdown.get(id)!.total);
    });
  });
});
