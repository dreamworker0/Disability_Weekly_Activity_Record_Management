import React, { useMemo } from 'react';

interface Props {
    cohortRetention: {
        months: number;
        cohorts: { cohort: string; size: number; rates: (number | null)[] }[];
    };
}

/** 유지율에 따른 셀 배경 — 진할수록 잘 남아 있다. */
function cellClass(rate: number): string {
    if (rate >= 80) return 'bg-emerald-600 text-white';
    if (rate >= 60) return 'bg-emerald-500/80 text-white';
    if (rate >= 40) return 'bg-amber-500/80 text-white';
    if (rate >= 20) return 'bg-orange-500/80 text-white';
    return 'bg-red-500/80 text-white';
}

/**
 * 기관 코호트 리텐션 — 승인 월별로, N개월 뒤에도 활동기록을 남긴 기관 비율.
 *
 * 누적 기관 수는 한 번 오르면 내려가지 않아 "가입은 했는데 안 쓴다"를 못 잡는다.
 * 이 표는 그 이탈을 승인 시기별로 분리해 보여준다 — 최근 코호트의 M+1 이 예전보다
 * 낮아지고 있으면 온보딩이 나빠지고 있다는 뜻이다.
 */
function ChartCohortRetention({ cohortRetention }: Props) {
    const content = useMemo(() => {
        const { months, cohorts } = cohortRetention;
        const header = (
            <>
                <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200 mb-1">
                    📉 기관 코호트 리텐션
                </h2>
                <p className="text-xs text-surface-500 dark:text-surface-400 mb-4">
                    승인된 달을 기준으로, N개월 뒤에도 활동기록을 남긴 기관 비율 (빈칸은 아직 오지 않은 달)
                </p>
            </>
        );

        if (!cohorts.length) {
            return (
                <div className="glass-card p-5">
                    {header}
                    <div className="flex flex-col items-center justify-center py-12 text-surface-500 dark:text-surface-400">
                        승인된 기관이 아직 없습니다.
                    </div>
                </div>
            );
        }

        return (
            <div className="glass-card p-5">
                {header}
                <div className="overflow-x-auto">
                    <table className="w-full text-sm border-separate border-spacing-1">
                        <caption className="sr-only">
                            승인 월별 기관 코호트의 경과 개월 수별 활동 유지율
                        </caption>
                        <thead>
                            <tr>
                                <th scope="col" className="text-left text-xs font-medium text-surface-500 dark:text-surface-400 px-2">
                                    승인 월
                                </th>
                                <th scope="col" className="text-right text-xs font-medium text-surface-500 dark:text-surface-400 px-2">
                                    기관 수
                                </th>
                                {Array.from({ length: months }, (_, i) => (
                                    <th
                                        key={i}
                                        scope="col"
                                        className="text-center text-xs font-medium text-surface-500 dark:text-surface-400 px-2 whitespace-nowrap"
                                    >
                                        {i === 0 ? '당월' : `+${i}개월`}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {cohorts.map(({ cohort, size, rates }) => (
                                <tr key={cohort}>
                                    <th
                                        scope="row"
                                        className="text-left font-medium text-surface-700 dark:text-surface-300 px-2 whitespace-nowrap"
                                    >
                                        {cohort}
                                    </th>
                                    <td className="text-right text-surface-500 dark:text-surface-400 px-2">
                                        {size}
                                    </td>
                                    {Array.from({ length: months }, (_, i) => {
                                        const rate = rates[i];
                                        if (rate === null || rate === undefined) {
                                            return (
                                                <td
                                                    key={i}
                                                    className="text-center text-surface-300 dark:text-surface-600"
                                                    aria-label="아직 오지 않은 달"
                                                >
                                                    –
                                                </td>
                                            );
                                        }
                                        return (
                                            <td key={i} className="p-0">
                                                <div
                                                    className={`rounded px-2 py-1.5 text-center text-xs font-semibold ${cellClass(rate)}`}
                                                    title={`${cohort} 승인 기관의 ${i === 0 ? '당월' : `${i}개월 뒤`} 유지율 ${rate}%`}
                                                >
                                                    {rate}%
                                                </div>
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        );
    }, [cohortRetention]);

    return content;
}

export default React.memo(ChartCohortRetention);
