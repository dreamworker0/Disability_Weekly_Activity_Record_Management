/**
 * computeReportData 단위 테스트 — 월간 합계/행 생성 래퍼.
 *
 * monthlyReportRegression.test.ts 의 스냅샷·추가기록·결석 케이스는 중복하지 않고,
 * 빠져 있던 규칙을 검증한다:
 *  - 주말 행 제외(월 전체에서 평일만 출력)
 *  - 담당자명 폴백(등록 직원 → 미등록 담당자명 staffNameOverride)
 *  - 합계 항등식: totalActivityTime = 내부+외부+협력+송영, programTime 은 송영 제외
 *  - reducedHoursReason 패스스루, 시비 미적용 시 cityReportData=null
 */
import { describe, it, expect } from 'vitest';
import { computeReportData } from '../../../hooks/monthlyActivityReport/monthlyReportCalculations';
import { DEFAULT_TEMPLATE } from '../../../hooks/monthlyActivityReport/utils';

const FRI = '2026-06-05';
const SAT = '2026-06-06';
const SUN = '2026-06-07';
const MON = '2026-06-08';
const days = [FRI, SAT, SUN, MON].map(d => new Date(`${d}T00:00:00`));

const getSlotCategory = (p: string) =>
  p.includes('송영') ? '송영' : p.includes('외부') ? '외부' : p.includes('협력') ? '협력' : '내부';

const b1 = { id: 'b1', name: '홍길동', isActive: true };

/* eslint-disable @typescript-eslint/no-explicit-any */
function makeCtx(over: Record<string, unknown> = {}): any {
  return {
    daysInMonth: days,
    selectedClient: 'b1',
    plansByDate: new Map<string, any[]>(),
    recordsByDate: new Map<string, any[]>(),
    holidays: {},
    activeTemplate: DEFAULT_TEMPLATE,
    matching: { group: 'A반', beneficiaryId: 'b1' },
    assignedStaff: { name: '김선생' },
    getSlotCategory,
    beneficiaries: [b1],
    dailyPlanTemplatesData: [],
    discrepancies: {},
    monthlyActivities: [],
    cityHoursSettings: [],
    currentMonth: new Date('2026-06-01T00:00:00'),
    ...over,
  };
}

const groupPlan = (date: string, timeSlot: string, program: string, startTime: string, endTime: string) =>
  ({ id: `p-${date}-${timeSlot}`, date, timeSlot, group: 'A반', program, startTime, endTime });

describe('computeReportData — 주말 행 제외', () => {
  it('주말은 행에서 제외되고 평일만 날짜순으로 출력된다', () => {
    const report = computeReportData(makeCtx());
    expect(report.rows.map(r => r.dayStr)).toEqual(['5', '8']);
  });

  it('주말에 완료 기록이 있어도 행으로 출력되지 않는다 — 의도 확인 필요', () => {
    // 주의(의심 지점): computeDiscrepancies 는 주말이라도 완료 기록이 있으면 집계하는데,
    // computeReportData 는 isWeekend 로 무조건 걸러서 토요일 활동이 기록지에 보이지 않고
    // 시간 합계에서도 빠진다. 주말 운영(토요 프로그램) 기관이라면 정산 누락 가능성.
    const report = computeReportData(makeCtx({
      plansByDate: new Map([[SAT, [groupPlan(SAT, '오전', '미술', '09:30', '12:00')]]]),
      recordsByDate: new Map([[SAT, [
        { id: 'r1', beneficiaryId: 'b1', date: SAT, timeSlot: '오전', programCategory: '미술', status: 'completed', startTime: '09:30', endTime: '12:00' },
      ]]]),
    }));
    expect(report.rows.map(r => r.dayStr)).toEqual(['5', '8']);
    expect(report.totalActivityTime).toBe(0); // 토요일 2.5h 가 합계에 반영되지 않음
  });
});

describe('computeReportData — 담당자명 폴백', () => {
  it('등록 직원이 없으면 반편성의 미등록 담당자명을 쓴다', () => {
    const report = computeReportData(makeCtx({
      assignedStaff: undefined,
      matching: { group: 'A반', beneficiaryId: 'b1', staffNameOverride: '퇴사직원' },
    }));
    expect(report.rows[0].provider).toBe('퇴사직원');
  });

  it('둘 다 없으면 빈 문자열', () => {
    const report = computeReportData(makeCtx({ assignedStaff: undefined, matching: { group: 'A반' } }));
    expect(report.rows[0].provider).toBe('');
  });
});

describe('computeReportData — 합계 항등식', () => {
  it('totalActivityTime = 내부+외부+협력+송영, programTime 은 송영 제외', () => {
    const report = computeReportData(makeCtx({
      plansByDate: new Map([
        [FRI, [
          groupPlan(FRI, '오전송영', '오전송영서비스', '09:00', '09:30'), // 송영 0.5
          groupPlan(FRI, '오전', '외부활동', '09:30', '12:00'),           // 외부 2.5
        ]],
        [MON, [
          groupPlan(MON, '오후1', '협력활동', '13:00', '15:00'),          // 협력 2
          groupPlan(MON, '오후2', '미술', '15:00', '17:30'),              // 내부 2.5
        ]],
      ]),
    }));
    expect(report.totalTransTime).toBe(0.5);
    expect(report.totalExternalTime).toBe(2.5);
    expect(report.totalCoopTime).toBe(2);
    expect(report.totalInternalTime).toBe(2.5);
    expect(report.totalActivityTime).toBe(7.5);
    expect(report.programTime).toBe(7);  // 송영 0.5 제외
    expect(report.totalPlannedTime).toBe(7.5);
  });
});

describe('computeReportData — 부가 정보', () => {
  it('reducedHoursReason 을 월별 활동 설정에서 그대로 전달한다', () => {
    const report = computeReportData(makeCtx({
      monthlyActivities: [{ beneficiaryId: 'b1', reducedHoursReason: '입원으로 인한 축소' }],
    }));
    expect(report.reducedHoursReason).toBe('입원으로 인한 축소');
  });

  it('시비 미적용 이용자는 cityReportData 가 null 이다', () => {
    const report = computeReportData(makeCtx());
    expect(report.cityReportData).toBeNull();
  });
});
