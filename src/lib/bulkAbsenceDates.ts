import { eachDayOfInterval, format, isWeekend, parseISO } from 'date-fns';
import type { ActivityRecord } from '../types/activityRecord';

/** 연속 결석 등록 대상 날짜 계산 결과 */
export interface BulkAbsenceTargetInfo {
  /** 주말/공휴일을 제외한 전체 평일 날짜 문자열(yyyy-MM-dd) */
  allWeekdays: string[];
  /** 주말/공휴일을 제외한 평일 Date 객체 목록 */
  weekdays: Date[];
  /** 이미 기록(completed/pending_review/absent)이 있어 건너뛰는 날짜 */
  datesWithExisting: string[];
  /** 기존 기록이 없어 실제로 결석 등록될 날짜 */
  newDates: string[];
  /** 기간 내 전체 일수(주말/공휴일 포함) */
  totalDays: number;
  /** 평일에서 제외된 주말/공휴일 일수 */
  weekendCount: number;
}

/**
 * 연속 결석 등록 화면에서 시작/종료일·공휴일·기존 기록을 입력받아
 * "실제 결석 처리할 평일 날짜"를 계산한다(React/Firestore 의존 없는 순수 함수).
 *
 * - 시작일/종료일이 비었거나 시작 > 종료면 null 을 반환한다.
 * - 주말(isWeekend) 과 holidays 에 등록된 날짜는 평일에서 제외한다.
 * - 해당 당사자에게 completed/pending_review/absent 상태 기록이 이미 있는 평일은
 *   datesWithExisting 으로 분류하고 나머지를 newDates 로 분류한다.
 *
 * BulkAbsenceModal 의 targetInfo useMemo 인라인 로직을 분리한 것으로 동작은 동일하다.
 */
export function computeBulkAbsenceTargetInfo(
  startDate: string,
  endDate: string,
  holidays: Record<string, string>,
  records: ActivityRecord[],
  beneficiaryId: string,
): BulkAbsenceTargetInfo | null {
  if (!startDate || !endDate || startDate > endDate) return null;

  const allDays = eachDayOfInterval({
    start: parseISO(startDate),
    end: parseISO(endDate),
  });

  const weekdays = allDays.filter(d => !isWeekend(d) && !holidays[format(d, 'yyyy-MM-dd')]);
  const weekdayStrings = weekdays.map(d => format(d, 'yyyy-MM-dd'));

  // 기존 기록 확인
  const datesWithExisting = weekdayStrings.filter(dateStr =>
    records.some(r =>
      r.beneficiaryId === beneficiaryId &&
      r.date === dateStr &&
      (r.status === 'completed' || r.status === 'pending_review' || r.status === 'absent')
    )
  );

  const newDates = weekdayStrings.filter(d => !datesWithExisting.includes(d));

  return {
    allWeekdays: weekdayStrings,
    weekdays,
    datesWithExisting,
    newDates,
    totalDays: allDays.length,
    weekendCount: allDays.length - weekdays.length,
  };
}
