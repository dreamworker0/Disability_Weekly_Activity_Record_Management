/**
 * 활동 구성비 화면이 공유하는 표시 상수.
 *
 * 카드·누적 막대·월별 표·당사자별 표가 **같은 순서와 같은 색**을 써야 읽는 사람이
 * 네 갈래를 눈으로 이을 수 있다. 그래서 한 곳에 둔다.
 */

export const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

export type Mode = 'month' | 'period';


/** 카테고리 표시 정보 — 카드 · 누적 막대 · 표가 같은 순서·색을 쓰도록 한 곳에 둔다. */
export const CATEGORIES = [
    {
        key: 'internal' as const,
        label: '자체 내부',
        /** 기록지 요약표에 적힌 정식 항목명 (툴팁·설명용) */
        fullLabel: '자체 내부 프로그램 이용시간',
        barClass: 'bg-sky-500',
        dotClass: 'bg-sky-500',
        textClass: 'text-sky-600 dark:text-sky-400',
    },
    {
        key: 'external' as const,
        label: '자체 외부',
        fullLabel: '자체 외부 프로그램 이용시간',
        barClass: 'bg-emerald-500',
        dotClass: 'bg-emerald-500',
        textClass: 'text-emerald-600 dark:text-emerald-400',
    },
    {
        key: 'coop' as const,
        label: '협력기관',
        fullLabel: '협력기관 이용시간',
        barClass: 'bg-violet-500',
        dotClass: 'bg-violet-500',
        textClass: 'text-violet-600 dark:text-violet-400',
    },
    {
        key: 'trans' as const,
        label: '송영서비스',
        fullLabel: '송영서비스 이용시간',
        barClass: 'bg-amber-500',
        dotClass: 'bg-amber-500',
        textClass: 'text-amber-600 dark:text-amber-400',
    },
];

