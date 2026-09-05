/**
 * 월별 추이 표 — 기간 모드에서 두 달 이상을 조회했을 때만 의미가 있다.
 *
 * 그 판단(`monthly.length > 1`)은 호출부가 아니라 **여기** 안에 남겨 뒀다. 조건이 표와
 * 함께 움직여야 "표는 있는데 한 줄뿐" 같은 어정쩡한 화면이 안 생긴다.
 */
import {
    OUTSIDE_ACTIVITY_TARGET_RATIO,
    formatCompositionHours,
    meetsOutsideActivityTarget,
    type ActivityCompositionResult,
} from '../../../lib/activityComposition';
import { CATEGORIES } from './categories';

export default function MonthlyTrend({ monthly }: { monthly: ActivityCompositionResult['monthly'] }) {
    return (
        <>
            {monthly.length > 1 && (
                <div className="overflow-x-auto">
                    <p className="text-xs font-semibold text-surface-500 dark:text-surface-400 mb-2">월별 추이</p>
                    <table className="w-full text-sm" aria-label="월별 활동 구성비 추이">
                        <thead>
                            <tr className="border-b border-surface-200 dark:border-surface-700 text-surface-500 dark:text-surface-400">
                                <th scope="col" className="text-left font-semibold py-2 px-3">월</th>
                                <th scope="col" className="text-right font-semibold py-2 px-3 whitespace-nowrap">총 활동시간</th>
                                {CATEGORIES.map(c => (
                                    <th key={c.key} scope="col" className="text-right font-semibold py-2 px-3 whitespace-nowrap">{c.label}</th>
                                ))}
                                <th scope="col" className="text-right font-semibold py-2 px-3 whitespace-nowrap">외부활동 계</th>
                            </tr>
                        </thead>
                        <tbody>
                            {monthly.map(m => {
                                const met = meetsOutsideActivityTarget(m.ratios);
                                return (
                                    <tr key={m.yearMonth} className="border-b border-surface-100 dark:border-surface-800 hover:bg-surface-50 dark:hover:bg-surface-800/50">
                                        <td className="py-2 px-3 text-surface-800 dark:text-surface-100 whitespace-nowrap">
                                            {Number(m.yearMonth.slice(5, 7))}월
                                        </td>
                                        <td className="py-2 px-3 text-right tabular-nums text-surface-600 dark:text-surface-300">
                                            {formatCompositionHours(m.hours.total)}
                                        </td>
                                        {CATEGORIES.map(c => (
                                            <td key={c.key} className="py-2 px-3 text-right tabular-nums text-surface-600 dark:text-surface-300">
                                                {m.ratios[c.key]}%
                                            </td>
                                        ))}
                                        <td
                                            className={`py-2 px-3 text-right tabular-nums font-semibold ${
                                                m.hours.total <= 0
                                                    ? 'text-surface-300 dark:text-surface-600'
                                                    : met
                                                        ? 'text-emerald-700 dark:text-emerald-300'
                                                        : 'text-red-700 dark:text-red-300'
                                            }`}
                                            title={m.hours.total <= 0 ? '활동시간 없음' : `외부활동 계 ${m.ratios.outside}% / 기준 ${OUTSIDE_ACTIVITY_TARGET_RATIO}%`}
                                        >
                                            {m.hours.total <= 0 ? '—' : `${met ? '✓' : '✗'} ${m.ratios.outside}%`}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}

        </>
    );
}
