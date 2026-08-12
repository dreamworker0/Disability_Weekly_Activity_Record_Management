import { describe, it, expect } from 'vitest';
import {
    getEffectiveScheduleSetting,
    getCurrentEffectiveSetting,
    isWorkingDay,
    getWorkingDaysInMonth,
    resolveExclusionSettings,
} from '../../lib/utils/workingDayUtils';
import type { ScheduleSetting } from '../../types/scheduleSetting';

// ─────────────────────────────────────────────
// 공통 픽스처
// ─────────────────────────────────────────────

/** 주말·공휴일 제외 설정 (기본값) */
const weekdayOnly: ScheduleSetting = {
    id: 's1',
    effectiveFrom: '2024-01',
    excludeWeekends: true,
    excludeHolidays: true,
};

/** 주말·공휴일 포함 설정 */
const allDays: ScheduleSetting = {
    id: 's2',
    effectiveFrom: '2025-01',
    excludeWeekends: false,
    excludeHolidays: false,
};

/** 주말만 포함, 공휴일 제외 설정 */
const weekendAllowed: ScheduleSetting = {
    id: 's3',
    effectiveFrom: '2024-06',
    excludeWeekends: false,
    excludeHolidays: true,
};

// ─────────────────────────────────────────────
// getEffectiveScheduleSetting
// ─────────────────────────────────────────────

describe('getEffectiveScheduleSetting', () => {
    it('이력이 없으면 null을 반환한다', () => {
        expect(getEffectiveScheduleSetting([], '2025-03')).toBeNull();
    });

    it('targetYearMonth보다 이른 이력만 있어도 null을 반환한다', () => {
        const result = getEffectiveScheduleSetting([weekdayOnly], '2023-12');
        expect(result).toBeNull();
    });

    it('정확히 같은 달(effectiveFrom === targetYearMonth)에 적용된다', () => {
        const result = getEffectiveScheduleSetting([weekdayOnly], '2024-01');
        expect(result?.id).toBe('s1');
    });

    it('이력이 여러 개일 때 가장 최신 설정이 선택된다', () => {
        // weekdayOnly: 2024-01, allDays: 2025-01 → 2025-03 조회 시 allDays
        const result = getEffectiveScheduleSetting([weekdayOnly, allDays], '2025-03');
        expect(result?.id).toBe('s2');
    });

    it('정확히 경계에 있는 달은 이전 설정이 선택된다', () => {
        // weekdayOnly: 2024-01, weekendAllowed: 2024-06 → 2024-05 조회 시 weekdayOnly
        const result = getEffectiveScheduleSetting([weekdayOnly, weekendAllowed], '2024-05');
        expect(result?.id).toBe('s1');
    });

    it('입력 배열 순서(오름차순/내림차순)에 무관하게 동일한 결과를 반환한다', () => {
        const asc = getEffectiveScheduleSetting([weekdayOnly, weekendAllowed, allDays], '2025-06');
        const desc = getEffectiveScheduleSetting([allDays, weekendAllowed, weekdayOnly], '2025-06');
        expect(asc?.id).toBe(desc?.id);
    });
});

// ─────────────────────────────────────────────
// getCurrentEffectiveSetting
// ─────────────────────────────────────────────

describe('getCurrentEffectiveSetting', () => {
    it('이력이 없으면 null을 반환한다', () => {
        expect(getCurrentEffectiveSetting([])).toBeNull();
    });

    it('현재 달에 적용 가능한 설정이 있으면 반환한다', () => {
        // 1900-01부터 적용되는 설정은 언제 실행해도 항상 해당
        const always: ScheduleSetting = { id: 'always', effectiveFrom: '1900-01', excludeWeekends: true, excludeHolidays: true };
        const result = getCurrentEffectiveSetting([always]);
        expect(result?.id).toBe('always');
    });
});

// ─────────────────────────────────────────────
// isWorkingDay
// ─────────────────────────────────────────────

describe('isWorkingDay', () => {
    // 2025-02-01 = 토요일, 2025-02-02 = 일요일, 2025-02-03 = 월요일
    const SAT = '2025-02-01';
    const SUN = '2025-02-02';
    const MON = '2025-02-03';
    const WED = '2025-01-01'; // 2025-01-01 = 수요일 (공휴일: 신정)

    describe('주말 제외 설정 (excludeWeekends: true)', () => {
        it('토요일은 false를 반환한다', () => {
            expect(isWorkingDay(SAT, [weekdayOnly], [], [])).toBe(false);
        });

        it('일요일은 false를 반환한다', () => {
            expect(isWorkingDay(SUN, [weekdayOnly], [], [])).toBe(false);
        });

        it('월요일은 true를 반환한다', () => {
            expect(isWorkingDay(MON, [weekdayOnly], [], [])).toBe(true);
        });
    });

    describe('주말 포함 설정 (excludeWeekends: false)', () => {
        it('토요일도 true를 반환한다', () => {
            expect(isWorkingDay(SAT, [allDays], [], [])).toBe(true);
        });

        it('일요일도 true를 반환한다', () => {
            expect(isWorkingDay(SUN, [allDays], [], [])).toBe(true);
        });
    });

    describe('커스텀 휴일 처리', () => {
        it('커스텀 휴일은 excludeWeekends 설정과 무관하게 항상 false를 반환한다', () => {
            // allDays 설정(주말 포함)이더라도 커스텀 휴일이면 false
            expect(isWorkingDay(MON, [allDays], [MON], [])).toBe(false);
        });

        it('커스텀 휴일 목록에 없는 날은 영향받지 않는다', () => {
            expect(isWorkingDay(MON, [allDays], ['2025-12-31'], [])).toBe(true);
        });
    });

    describe('법정 공휴일 처리', () => {
        it('excludeHolidays: true이고 공휴일이면 false를 반환한다', () => {
            expect(isWorkingDay(WED, [weekdayOnly], [], [WED])).toBe(false);
        });

        it('excludeHolidays: false이면 공휴일이어도 true를 반환한다 (주말 아닐 때)', () => {
            expect(isWorkingDay(WED, [allDays], [], [WED])).toBe(true);
        });
    });

    describe('이력 없는 경우 기본값 동작', () => {
        it('이력이 없으면 기본값(주말·공휴일 제외)으로 처리된다', () => {
            expect(isWorkingDay(SAT, [], [], [])).toBe(false); // 토요일
            expect(isWorkingDay(MON, [], [], [])).toBe(true);  // 월요일
        });
    });
});

// ─────────────────────────────────────────────
// getWorkingDaysInMonth
// ─────────────────────────────────────────────

describe('getWorkingDaysInMonth', () => {
    describe('2025년 2월 (28일 / 윤년 아님)', () => {
        it('주말 제외 설정: 반환 배열이 28일을 초과하지 않는다', () => {
            const days = getWorkingDaysInMonth('2025-02', [weekdayOnly], [], []);
            expect(days.length).toBeLessThanOrEqual(28);
        });

        it('주말 제외 설정: 반환 날짜가 모두 "2025-02-"로 시작한다', () => {
            const days = getWorkingDaysInMonth('2025-02', [weekdayOnly], [], []);
            expect(days.every(d => d.startsWith('2025-02-'))).toBe(true);
        });

        it('주말 제외 설정: 토·일이 포함되지 않는다', () => {
            const days = getWorkingDaysInMonth('2025-02', [weekdayOnly], [], []);
            const hasWeekend = days.some(d => {
                const day = new Date(d).getDay();
                return day === 0 || day === 6;
            });
            expect(hasWeekend).toBe(false);
        });

        it('주말 포함 설정: 정확히 28일을 반환한다', () => {
            const days = getWorkingDaysInMonth('2025-02', [allDays], [], []);
            expect(days.length).toBe(28);
        });
    });

    describe('2024년 2월 (29일 / 윤년)', () => {
        it('주말 포함 설정: 정확히 29일을 반환한다', () => {
            const leapAllDays: ScheduleSetting = { id: 'leap', effectiveFrom: '2024-01', excludeWeekends: false, excludeHolidays: false };
            const days = getWorkingDaysInMonth('2024-02', [leapAllDays], [], []);
            expect(days.length).toBe(29);
        });
    });

    describe('커스텀 휴일 제외', () => {
        it('커스텀 휴일이 있으면 그 날을 제외한 목록을 반환한다', () => {
            // 2025-02-03(월요일)을 커스텀 휴일로 지정
            const customHoliday = '2025-02-03';
            const days = getWorkingDaysInMonth('2025-02', [weekdayOnly], [customHoliday], []);
            expect(days).not.toContain(customHoliday);
        });
    });

    describe('반환 배열 형식', () => {
        it('반환 날짜는 "YYYY-MM-DD" 형식이다', () => {
            const days = getWorkingDaysInMonth('2025-03', [weekdayOnly], [], []);
            const isValidFormat = days.every(d => /^\d{4}-\d{2}-\d{2}$/.test(d));
            expect(isValidFormat).toBe(true);
        });

        it('반환 날짜는 오름차순으로 정렬되어 있다', () => {
            const days = getWorkingDaysInMonth('2025-03', [weekdayOnly], [], []);
            const sorted = [...days].sort();
            expect(days).toEqual(sorted);
        });
    });
});

// ─────────────────────────────────────────────
// resolveExclusionSettings
//
// 설정 화면은 scheduleSettings 이력에, 달력은 기관 문서 평면 필드에 의존해 있어서
// "주말 포함" 으로 바꿔도 달력에 토·일이 나오지 않던 회귀를 막는다.
// ─────────────────────────────────────────────

describe('resolveExclusionSettings', () => {
    it('해당 월에 유효한 이력이 있으면 이력 값을 쓴다 (기관 문서 폴백보다 우선)', () => {
        const result = resolveExclusionSettings([allDays], '2025-03', {
            excludeWeekends: true,
            excludeHolidays: true,
        });
        expect(result).toEqual({ excludeWeekends: false, excludeHolidays: false });
    });

    it('설정 화면에서 주말 포함으로 바꾸면 달력도 주말을 포함한다', () => {
        // 기관 문서 평면 필드는 옛 값(주말 제외) 그대로여도 이력이 이긴다.
        const result = resolveExclusionSettings([weekendAllowed], '2024-07', {
            excludeWeekends: true,
        });
        expect(result.excludeWeekends).toBe(false);
        expect(result.excludeHolidays).toBe(true);
    });

    it('이력이 비어 있으면 기관 문서 평면 필드로 폴백한다', () => {
        const result = resolveExclusionSettings([], '2025-03', {
            excludeWeekends: false,
            excludeHolidays: false,
        });
        expect(result).toEqual({ excludeWeekends: false, excludeHolidays: false });
    });

    it('해당 월보다 이른 이력이 없으면 기관 문서 평면 필드로 폴백한다', () => {
        const result = resolveExclusionSettings([allDays], '2024-12', {
            excludeWeekends: false,
        });
        expect(result.excludeWeekends).toBe(false);
        expect(result.excludeHolidays).toBe(true); // 폴백에 없으면 기본값(제외)
    });

    it('이력도 폴백도 없으면 기본값(주말·공휴일 모두 제외)이다', () => {
        expect(resolveExclusionSettings([], '2025-03')).toEqual({
            excludeWeekends: true,
            excludeHolidays: true,
        });
        expect(resolveExclusionSettings([], '2025-03', null)).toEqual({
            excludeWeekends: true,
            excludeHolidays: true,
        });
        expect(resolveExclusionSettings([], '2025-03', {})).toEqual({
            excludeWeekends: true,
            excludeHolidays: true,
        });
    });

    it('이력이 여러 개면 해당 월에 가장 가까운(최신) 이력이 적용된다', () => {
        const settings = [weekdayOnly, weekendAllowed, allDays];
        expect(resolveExclusionSettings(settings, '2024-03').excludeWeekends).toBe(true);   // weekdayOnly
        expect(resolveExclusionSettings(settings, '2024-08').excludeWeekends).toBe(false);  // weekendAllowed
        expect(resolveExclusionSettings(settings, '2025-06').excludeHolidays).toBe(false);  // allDays
    });
});
