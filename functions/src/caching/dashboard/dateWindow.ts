/**
 * 대시보드 집계가 쓰는 시간 창(window) — "지금"을 한 번만 읽어 모든 단계가 같은 기준을 본다.
 *
 * 쪼개기 전에는 `buildDashboardStats` 안에서 `new Date()` 를 부르고 그 파생값을
 * 지역 변수로 들고 다녔다. 단계별 파일로 나누면 각자 `new Date()` 를 부르고 싶어지는데,
 * 그러면 자정 직전 실행에서 단계마다 다른 날짜를 보게 된다 — 재현되지 않는 어긋남이다.
 */
export interface DateWindow {
    now: Date;
    year: number;
    month: number;
    prevYear: number;
    prevMonth: number;
    /** 30일 창의 시작(오늘 포함 30일). */
    thirtyDaysAgo: Date;
    /** 7일 창의 시작(오늘 포함 7일). */
    sevenDaysAgo: Date;
}

export function makeDateWindow(now: Date = new Date()): DateWindow {
    const year = now.getFullYear();
    const month = now.getMonth();
    return {
        now,
        year,
        month,
        prevMonth: month === 0 ? 11 : month - 1,
        prevYear: month === 0 ? year - 1 : year,
        thirtyDaysAgo: new Date(year, month, now.getDate() - 29),
        sevenDaysAgo: new Date(year, month, now.getDate() - 6),
    };
}
