/**
 * useMonthSelection — 반 편성 화면의 연·월 선택.
 *
 * `useClassMatchingManager` 에서 떼어낸 조각이다. 다른 상태에 의존하지 않는 순수한
 * 월 이동 로직이라 따로 두면 본 훅에서 그만큼이 사라진다.
 *
 * `yearMonth`(`YYYY-MM`)는 Firestore 문서 키이므로 **월을 2자리로 채우는 규칙이 정본**이다 —
 * 호출부에서 각자 만들면 `2026-9` 같은 값이 섞여 조회가 빗나간다.
 */
import { useState } from 'react';

export interface MonthSelection {
    selectedYear: number;
    selectedMonth: number;
    /** Firestore 조회 키 — `YYYY-MM` (월은 2자리) */
    yearMonth: string;
    setSelectedYear: (year: number) => void;
    setSelectedMonth: (month: number) => void;
    prevMonth: () => void;
    nextMonth: () => void;
    /** `YYYY-MM` 문자열로 한 번에 지정한다 (월 선택 드롭다운용) */
    setYearMonth: (ym: string) => void;
}

export function useMonthSelection(): MonthSelection {
    const today = new Date();
    const [selectedYear, setSelectedYear] = useState(today.getFullYear());
    const [selectedMonth, setSelectedMonth] = useState(today.getMonth() + 1);
    const yearMonth = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;

    const prevMonth = () => {
        if (selectedMonth === 1) {
            setSelectedYear(y => y - 1);
            setSelectedMonth(12);
        } else {
            setSelectedMonth(m => m - 1);
        }
    };

    const nextMonth = () => {
        if (selectedMonth === 12) {
            setSelectedYear(y => y + 1);
            setSelectedMonth(1);
        } else {
            setSelectedMonth(m => m + 1);
        }
    };

    const setYearMonth = (ym: string) => {
        const [y, m] = ym.split('-');
        setSelectedYear(Number(y));
        setSelectedMonth(Number(m));
    };

    return {
        selectedYear,
        selectedMonth,
        yearMonth,
        setSelectedYear,
        setSelectedMonth,
        prevMonth,
        nextMonth,
        setYearMonth,
    };
}
