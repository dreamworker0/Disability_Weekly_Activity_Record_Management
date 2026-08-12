/**
 * useActivityCalendarView — 활동기록 화면의 달력 뷰 상태/파생값.
 *
 * 현재 월(currentMonth)과 뷰 타입(month/week/day), 표시할 날짜 목록과 그리드 메타,
 * 월/주/일 이동 핸들러를 담당한다. URL의 month 파라미터(focusMonth)와 동기화한다.
 *
 * useActivityRecordManager 에서 분리한 응집 단위 — 동작은 동일하다.
 */
import { useState, useEffect, useMemo } from 'react';
import {
  format, addMonths, subMonths, startOfMonth, endOfMonth, startOfWeek, endOfWeek,
  eachDayOfInterval, isSameMonth, parseISO, addWeeks, subWeeks, addDays, subDays,
} from 'date-fns';

export type ActivityCalendarViewType = 'month' | 'week' | 'day';

/** 표시 중인 월("YYYY-MM")에 적용될 주말·공휴일 제외 여부를 돌려주는 해석기 */
export type ExclusionResolver = (yearMonth: string) => {
  excludeWeekends: boolean;
  excludeHolidays: boolean;
};

/**
 * @param resolveExclusion 표시 중인 월에 적용될 주말·공휴일 제외 설정 해석기.
 *   주말 제외 여부는 currentMonth 에 따라 달라질 수 있으므로(월별 설정 이력),
 *   호출 측에서 boolean 을 미리 계산해 넘기면 순환이 생긴다 — 해석기를 받아
 *   이 훅이 자기 currentMonth 로 확정한다.
 */
export function useActivityCalendarView(
  focusMonth: string | null,
  resolveExclusion: ExclusionResolver,
) {
  const [currentMonth, setCurrentMonth] = useState(() => {
    if (focusMonth) {
      const parsedDate = parseISO(focusMonth + '-01');
      if (!isNaN(parsedDate.getTime())) {
        return parsedDate;
      }
    }
    return new Date();
  });
  const [viewType, setViewType] = useState<ActivityCalendarViewType>('month');

  // URL month 파라미터가 바뀌면 현재 월을 동기화한다.
  useEffect(() => {
    if (focusMonth) {
      const parsedDate = parseISO(focusMonth + '-01');
      if (!isNaN(parsedDate.getTime()) && !isSameMonth(parsedDate, currentMonth)) {
        setCurrentMonth(parsedDate);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusMonth]);

  // 표시 중인 월 기준으로 확정한 제외 설정 — 월을 넘기면 함께 갱신된다.
  const { excludeWeekends, excludeHolidays } = useMemo(
    () => resolveExclusion(format(currentMonth, 'yyyy-MM')),
    [resolveExclusion, currentMonth]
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
      if (excludeWeekends) {
        const dayOfWeek = day.getDay();
        return dayOfWeek !== 0 && dayOfWeek !== 6;
      }
      return true;
    });
  }, [currentMonth, viewType, excludeWeekends]);

  const WEEKDAYS = excludeWeekends ? ['월', '화', '수', '목', '금'] : ['일', '월', '화', '수', '목', '금', '토'];
  const gridColsClass = excludeWeekends ? 'grid-cols-5' : 'grid-cols-7';
  const colsCount = excludeWeekends ? 5 : 7;

  // 공통 프로그램(일정 삽입) 모달의 날짜 입력 범위 (로드된 월 = records 커버 범위)
  const commonProgramDateBounds = useMemo(() => ({
    min: format(startOfMonth(currentMonth), 'yyyy-MM-dd'),
    max: format(endOfMonth(currentMonth), 'yyyy-MM-dd'),
  }), [currentMonth]);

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

  return {
    excludeWeekends,
    excludeHolidays,
    currentMonth,
    setCurrentMonth,
    viewType,
    setViewType,
    displayDays,
    WEEKDAYS,
    gridColsClass,
    colsCount,
    commonProgramDateBounds,
    handlePrevMonth,
    handleNextMonth,
  };
}
