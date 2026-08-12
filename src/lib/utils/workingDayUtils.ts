/**
 * workingDayUtils — 일정 설정 이력 기반 작업일 판단 유틸리티
 *
 * 특정 월(YYYY-MM)에 적용되는 일정 설정을 찾아 반환합니다.
 * effectiveFrom이 targetYearMonth 이하인 항목 중 가장 최근 것이 적용됩니다.
 */
import type { ScheduleSetting } from '../../types/scheduleSetting';

/**
 * 특정 월(YYYY-MM)에 적용되는 일정 설정을 반환합니다.
 * 이력이 없거나 해당 월보다 이른 이력이 없으면 null을 반환합니다.
 */
export function getEffectiveScheduleSetting(
    settings: ScheduleSetting[],
    yearMonth: string // "YYYY-MM"
): ScheduleSetting | null {
    const applicable = settings
        .filter(s => s.effectiveFrom <= yearMonth)
        .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));

    return applicable[0] ?? null;
}

/**
 * 현재 월에 적용되는 설정을 반환합니다.
 */
export function getCurrentEffectiveSetting(settings: ScheduleSetting[]): ScheduleSetting | null {
    const now = new Date();
    const currentYearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return getEffectiveScheduleSetting(settings, currentYearMonth);
}

/**
 * 특정 월에 적용될 주말·공휴일 제외 여부를 확정합니다.
 *
 * 설정 화면(주말·공휴일 설정 이력)은 `organizations/{orgId}/scheduleSettings` 서브컬렉션에
 * 쓰지만, 활동기록/활동계획 달력은 기관 문서의 레거시 평면 필드(`excludeWeekends`
 * ·`excludeHolidays`)를 읽어 왔다. 그 평면 필드를 바꾸는 UI 는 더 이상 없어서 이력을
 * "주말 포함" 으로 바꿔도 달력에 토·일이 나오지 않았다. 두 경로를 여기서 합친다.
 *
 * 우선순위: 해당 월에 유효한 이력 → 기관 문서 레거시 필드 → 기본값(둘 다 제외).
 *
 * @param settings 기관 일정 설정 이력
 * @param yearMonth "YYYY-MM"
 * @param fallback 기관 문서의 레거시 평면 필드 (이력이 없는 기관용)
 */
export function resolveExclusionSettings(
    settings: ScheduleSetting[],
    yearMonth: string,
    fallback?: { excludeWeekends?: boolean; excludeHolidays?: boolean } | null
): { excludeWeekends: boolean; excludeHolidays: boolean } {
    const setting = getEffectiveScheduleSetting(settings, yearMonth);
    if (setting) {
        return {
            excludeWeekends: setting.excludeWeekends,
            excludeHolidays: setting.excludeHolidays,
        };
    }
    return {
        excludeWeekends: fallback?.excludeWeekends ?? true,
        excludeHolidays: fallback?.excludeHolidays ?? true,
    };
}

/**
 * 특정 날짜(YYYY-MM-DD)가 설정 이력 기준으로 작업일인지 판단합니다.
 * @param dateStr - "YYYY-MM-DD" 형식의 날짜 문자열
 * @param settings - 기관 일정 설정 이력 (내림차순 정렬)
 * @param customHolidayDates - 기관 커스텀 휴일 날짜 목록 ("YYYY-MM-DD")
 * @param publicHolidayDates - 법정 공휴일 날짜 목록 ("YYYY-MM-DD")
 * @returns 작업일이면 true, 휴일이면 false
 */
export function isWorkingDay(
    dateStr: string,
    settings: ScheduleSetting[],
    customHolidayDates: string[],
    publicHolidayDates: string[]
): boolean {
    const yearMonth = dateStr.substring(0, 7); // "YYYY-MM"
    const setting = getEffectiveScheduleSetting(settings, yearMonth);

    // 이력이 없으면 기본값(주말/공휴일 제외)으로 처리
    const excludeWeekends = setting?.excludeWeekends ?? true;
    const excludeHolidays = setting?.excludeHolidays ?? true;

    const date = new Date(dateStr);
    const dayOfWeek = date.getDay(); // 0=일, 6=토

    // 주말 제외
    if (excludeWeekends && (dayOfWeek === 0 || dayOfWeek === 6)) {
        return false;
    }

    // 커스텀 휴일 제외 (설정과 무관하게 항상 적용)
    if (customHolidayDates.includes(dateStr)) {
        return false;
    }

    // 법정 공휴일 제외
    if (excludeHolidays && publicHolidayDates.includes(dateStr)) {
        return false;
    }

    return true;
}

/**
 * 특정 월의 작업일 목록을 반환합니다.
 */
export function getWorkingDaysInMonth(
    yearMonth: string,
    settings: ScheduleSetting[],
    customHolidayDates: string[],
    publicHolidayDates: string[]
): string[] {
    const [year, month] = yearMonth.split('-').map(Number);
    const daysInMonth = new Date(year, month, 0).getDate();
    const result: string[] = [];

    for (let day = 1; day <= daysInMonth; day++) {
        const dateStr = `${yearMonth}-${String(day).padStart(2, '0')}`;
        if (isWorkingDay(dateStr, settings, customHolidayDates, publicHolidayDates)) {
            result.push(dateStr);
        }
    }

    return result;
}
