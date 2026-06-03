/**
 * 회귀 안전망 (Phase 0): 활동기록 "시간 기반" 전환 전/후 월별정산·바우처 집계 결과가
 * 동일해야 함을 스냅샷으로 고정한다. Phase 1 에서 슬롯 기반 합산을 기록-시간 합산으로
 * 바꾼 뒤에도 이 스냅샷이 그대로 통과해야 정산 정확성이 보장된다.
 *
 * 데이터는 합성이지만 핵심 경로를 모두 포함한다:
 *  - 명시적 시간이 있는 기록 / 시간이 없어 템플릿 폴백되는 기록
 *  - hidden 기록(집계 제외) / '기타' 일일 메모
 *  - 그룹 계획 + 개인 계획
 *  - 정상결제 바우처(매칭/불일치) / 기록 없는 날의 바우처(missingRecord)
 */
import { describe, it, expect } from 'vitest';
import { computeDiscrepancies, computeReportData } from '../../hooks/monthlyActivityReport/monthlyReportCalculations';
import { DEFAULT_TEMPLATE } from '../../hooks/monthlyActivityReport/utils';

const D1 = '2026-06-01'; // 월
const D2 = '2026-06-02'; // 화
const days = [new Date(`${D1}T00:00:00`), new Date(`${D2}T00:00:00`)];

const b1: any = { id: 'b1', name: '홍길동', orgId: 'org1', isActive: true };

const recordsByDate = new Map<string, any[]>([
  [D1, [
    { id: 'r1', beneficiaryId: 'b1', beneficiaryName: '홍길동', date: D1, timeSlot: '오전', startTime: '09:30', endTime: '12:00', programCategory: '미술', status: 'completed' },
    { id: 'r2', beneficiaryId: 'b1', beneficiaryName: '홍길동', date: D1, timeSlot: '오후1', startTime: null, endTime: null, programCategory: '체육', status: 'completed' },
    { id: 'r3', beneficiaryId: 'b1', beneficiaryName: '홍길동', date: D1, timeSlot: '오후2', startTime: null, endTime: null, programCategory: '', status: 'hidden' },
    { id: 'r4', beneficiaryId: 'b1', beneficiaryName: '홍길동', date: D1, timeSlot: '기타', programCategory: '', status: 'completed', activityNote: '특이사항 메모' },
  ]],
  [D2, []],
]);

const plansByDate = new Map<string, any[]>([
  [D1, [
    { id: 'p1', date: D1, timeSlot: '오전', group: 'A반', program: '계획미술', startTime: '09:30', endTime: '12:00' },
    { id: 'p2', date: D1, timeSlot: '오후1', clientId: 'b1', program: '계획체육', startTime: '13:00', endTime: '15:00' },
  ]],
]);

const vouchers: any[] = [
  { id: 'v1', beneficiaryName: '홍길동', startTime: D1, totalMinutes: 270, paymentType: '정상결제', approvedAt: D1 }, // 4.5h = 오전(2.5)+오후1(2)
  { id: 'v2', beneficiaryName: '홍길동', startTime: D2, totalMinutes: 120, paymentType: '정상결제', approvedAt: D2 }, // 기록 없음 → missingRecord
];

const discrepancyCtx: any = {
  activeClients: [b1],
  vouchers,
  clientMapByName: new Map([['홍길동', b1]]),
  matchingsByClient: new Map([['b1', 'A반']]),
  daysInMonth: days,
  plansByDate,
  recordsByDate,
  holidays: {},
  activeTemplate: DEFAULT_TEMPLATE,
  dailyPlanTemplatesData: [],
  monthlyActivities: [],
};

const getSlotCategory = (program: string) => (program.includes('송영') ? '송영' : '내부');

describe('월별정산·바우처 회귀 스냅샷', () => {
  it('computeDiscrepancies 출력 고정', () => {
    const stats = computeDiscrepancies(discrepancyCtx);
    expect(stats).toMatchSnapshot();
  });

  it('템플릿 슬롯에 없는 추가 기록(삽입/분할 조각)이 시간순 위치로 가산된다', () => {
    // 기존 데이터 + 15:00~16:00 영화(템플릿에 없는 슬롯) 추가
    const extraRecords = new Map<string, any[]>([
      [D1, [
        ...(recordsByDate.get(D1) || []),
        { id: 'r5', beneficiaryId: 'b1', beneficiaryName: '홍길동', date: D1, timeSlot: '특별활동', startTime: '15:00', endTime: '16:00', programCategory: '영화', status: 'completed' },
      ]],
      [D2, []],
    ]);
    const reportCtx: any = {
      daysInMonth: days,
      selectedClient: 'b1',
      plansByDate,
      recordsByDate: extraRecords,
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
      currentMonth: new Date(`${D1}T00:00:00`),
    };
    const report = computeReportData(reportCtx);
    const d1 = report.rows[0] as any;
    // 추가 기록이 시간순(체육 13:00 → 영화 15:00 → 오후송영 17:30) 위치에 삽입
    expect(d1.recordText.split('\n')).toEqual([
      '09:00~09:30 송영서비스',
      '09:30~12:00 미술',
      '12:00~13:00 점심식사',
      '13:00~15:00 체육',
      '15:00~16:00 영화',
      '17:30~18:00 송영서비스',
    ]);
    // 총 활동시간이 기존(6.5h) + 추가(1h) = 7.5h
    expect(report.totalActivityTime).toBe(7.5);
    expect(d1.dailyInternal).toBe(6.5); // 5.5 + 영화 1h(내부)
  });

  it('computeReportData 출력 고정 (합계/행)', () => {
    const discrepancies = computeDiscrepancies(discrepancyCtx);
    const reportCtx: any = {
      daysInMonth: days,
      selectedClient: 'b1',
      plansByDate,
      recordsByDate,
      holidays: {},
      activeTemplate: DEFAULT_TEMPLATE,
      matching: { group: 'A반', beneficiaryId: 'b1' },
      assignedStaff: { name: '김선생' },
      getSlotCategory,
      beneficiaries: [b1],
      dailyPlanTemplatesData: [],
      discrepancies,
      monthlyActivities: [],
      cityHoursSettings: [],
      currentMonth: new Date(`${D1}T00:00:00`),
    };
    const report = computeReportData(reportCtx);
    // 합계(시간) 위주로 고정 — 정산 정확성의 핵심
    expect({
      totalPlannedTime: report.totalPlannedTime,
      totalInternalTime: report.totalInternalTime,
      totalExternalTime: report.totalExternalTime,
      totalCoopTime: report.totalCoopTime,
      totalTransTime: report.totalTransTime,
      totalActivityTime: report.totalActivityTime,
      programTime: report.programTime,
      rows: report.rows.map((r: any) => ({
        dayStr: r.dayStr,
        planText: r.planText,
        recordText: r.recordText,
        noteText: r.noteText,
        dailyInternal: r.dailyInternal,
        dailyExternal: r.dailyExternal,
        dailyCoop: r.dailyCoop,
        dailyTrans: r.dailyTrans,
      })),
    }).toMatchSnapshot();
  });

  it('명시적 결석 기록이 있는 날은 (결) 사유로 표기되고 활동시간은 0이다', () => {
    const absentRecords = new Map<string, any[]>([
      [D1, recordsByDate.get(D1) || []],
      [D2, [
        { id: 'ra', beneficiaryId: 'b1', beneficiaryName: '홍길동', date: D2, programCategory: '', status: 'absent', specialNote: '병결 - 감기' },
      ]],
    ]);
    const reportCtx: any = {
      daysInMonth: days,
      selectedClient: 'b1',
      plansByDate,
      recordsByDate: absentRecords,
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
      currentMonth: new Date(`${D1}T00:00:00`),
    };
    const report = computeReportData(reportCtx);
    const d2row = report.rows.find((r: any) => r.dayStr === '2') as any;
    expect(d2row.noteText).toBe('(결) 병결 - 감기');
    expect(d2row.planText).toBe('');
    expect(d2row.recordText).toBe('');
    expect(d2row.dailyInternal).toBe(0);
    expect(d2row.dailyExternal).toBe(0);
    expect(d2row.dailyCoop).toBe(0);
    expect(d2row.dailyTrans).toBe(0);
  });
});
