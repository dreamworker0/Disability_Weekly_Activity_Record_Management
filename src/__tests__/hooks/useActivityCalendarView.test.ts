import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useActivityCalendarView } from '../../hooks/activityRecord/useActivityCalendarView';
import { resolveExclusionSettings } from '../../lib/utils/workingDayUtils';
import type { ScheduleSetting } from '../../types/scheduleSetting';

/**
 * 회귀 방지: 설정 화면의 "주말 포함"(scheduleSettings 이력)이 달력에 반영되지 않던 버그.
 * 달력은 표시 중인 월을 스스로 알고 있으므로, boolean 이 아니라 해석기를 받아 확정한다.
 */

const includeWeekendsFrom = (effectiveFrom: string): ScheduleSetting => ({
    id: `include-${effectiveFrom}`,
    effectiveFrom,
    excludeWeekends: false,
    excludeHolidays: false,
});

describe('useActivityCalendarView — 주말 포함/제외 확정', () => {
    it('이력이 없으면 기본값(주말 제외)으로 평일 5칸만 그린다', () => {
        const { result } = renderHook(() =>
            useActivityCalendarView('2025-03', ym => resolveExclusionSettings([], ym))
        );

        expect(result.current.excludeWeekends).toBe(true);
        expect(result.current.WEEKDAYS).toEqual(['월', '화', '수', '목', '금']);
        expect(result.current.colsCount).toBe(5);
        expect(result.current.gridColsClass).toBe('grid-cols-5');
        expect(result.current.displayDays.some(d => d.getDay() === 0 || d.getDay() === 6)).toBe(false);
    });

    it('설정 이력이 주말 포함이면 토·일 칸이 실제로 나온다', () => {
        const settings = [includeWeekendsFrom('2025-01')];
        const { result } = renderHook(() =>
            useActivityCalendarView('2025-03', ym => resolveExclusionSettings(settings, ym))
        );

        expect(result.current.excludeWeekends).toBe(false);
        expect(result.current.WEEKDAYS).toEqual(['일', '월', '화', '수', '목', '금', '토']);
        expect(result.current.colsCount).toBe(7);
        expect(result.current.gridColsClass).toBe('grid-cols-7');
        expect(result.current.displayDays.some(d => d.getDay() === 6)).toBe(true);
        expect(result.current.displayDays.some(d => d.getDay() === 0)).toBe(true);
    });

    it('기관 문서 레거시 필드만 있는 기관도 주말 포함이 반영된다', () => {
        const { result } = renderHook(() =>
            useActivityCalendarView('2025-03', ym =>
                resolveExclusionSettings([], ym, { excludeWeekends: false, excludeHolidays: false })
            )
        );

        expect(result.current.excludeWeekends).toBe(false);
        expect(result.current.excludeHolidays).toBe(false);
        expect(result.current.colsCount).toBe(7);
    });

    it('이력 적용 시작 월 이전으로 이동하면 다시 주말 제외로 돌아간다', () => {
        // 2025-03 부터 주말 포함 → 2025-02 는 이력 미적용(기본값 주말 제외)
        const settings = [includeWeekendsFrom('2025-03')];
        const { result } = renderHook(() =>
            useActivityCalendarView('2025-03', ym => resolveExclusionSettings(settings, ym))
        );

        expect(result.current.excludeWeekends).toBe(false);
        expect(result.current.colsCount).toBe(7);

        act(() => { result.current.handlePrevMonth(); });

        expect(result.current.excludeWeekends).toBe(true);
        expect(result.current.colsCount).toBe(5);
        expect(result.current.displayDays.some(d => d.getDay() === 0 || d.getDay() === 6)).toBe(false);
    });
});
