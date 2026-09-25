/**
 * 당사자별 구성비 표 — 외부활동 비율이 낮은 순. 기준 미달 행은 배경으로 표시한다.
 *
 * 이 화면의 목적이 "이용자별 출력물을 전부 열어 손으로 더하지 않는 것"이라, 지도·점검에서
 * 바로 쓸 수 있도록 합계행(tfoot)까지 갖춘다.
 */
import {
    OUTSIDE_ACTIVITY_TARGET_RATIO,
    formatCompositionHours,
    meetsOutsideActivityTarget,
    type ActivityCompositionHours,
    type ActivityCompositionRatios,
    type ActivityCompositionResult,
} from '../../../lib/activityComposition';
import { CATEGORIES } from './categories';

interface Props {
    byBeneficiary: ActivityCompositionResult['byBeneficiary'];
    hours: ActivityCompositionHours;
    ratios: ActivityCompositionRatios;
    /** 기준 미달 인원 수 — 제목 옆 강조에 쓴다. */
    belowTargetCount: number;
}

export default function BeneficiaryTable({ byBeneficiary, hours, ratios, belowTargetCount }: Props) {
    return (
        <div className="overflow-x-auto">
            <p className="text-xs font-semibold text-surface-500 dark:text-surface-400 mb-2">
                당사자별 구성비
                <span className="ml-1.5 font-normal text-surface-500 dark:text-surface-400">
                    외부활동 비율이 낮은 순
                    {belowTargetCount > 0 && (
                        <> · <strong className="text-red-600 dark:text-red-300">{belowTargetCount}명 기준 미달</strong></>
                    )}
                </span>
            </p>
            <table className="w-full text-sm" aria-label="당사자별 활동 구성비 및 외부활동 기준 충족 여부">
                <thead>
                    <tr className="border-b border-surface-200 dark:border-surface-700 text-surface-500 dark:text-surface-400">
                        <th scope="col" className="text-left font-semibold py-2 px-3">당사자명</th>
                        <th scope="col" className="text-right font-semibold py-2 px-3 whitespace-nowrap">총 활동시간</th>
                        {CATEGORIES.map(c => (
                            <th key={c.key} scope="col" className="text-right font-semibold py-2 px-3 whitespace-nowrap" title={c.fullLabel}>
                                {c.label}
                            </th>
                        ))}
                        <th scope="col" className="text-right font-semibold py-2 px-3 whitespace-nowrap">외부활동 계</th>
                    </tr>
                </thead>
                <tbody>
                    {byBeneficiary.map(b => {
                        const met = meetsOutsideActivityTarget(b.ratios);
                        return (
                            <tr
                                key={b.beneficiaryId}
                                className={`border-b border-surface-100 dark:border-surface-800 hover:bg-surface-50 dark:hover:bg-surface-800/50 ${
                                    met ? '' : 'bg-red-50/60 dark:bg-red-900/10'
                                }`}
                            >
                                <td className="py-2 px-3 text-surface-800 dark:text-surface-100 whitespace-nowrap">{b.beneficiaryName}</td>
                                <td className="py-2 px-3 text-right tabular-nums text-surface-600 dark:text-surface-300">
                                    {formatCompositionHours(b.hours.total)}
                                </td>
                                {CATEGORIES.map(c => (
                                    <td key={c.key} className="py-2 px-3 text-right tabular-nums text-surface-600 dark:text-surface-300">
                                        {b.ratios[c.key]}%
                                        <span className="ml-1 text-xs text-surface-500 dark:text-surface-400">({formatCompositionHours(b.hours[c.key])})</span>
                                    </td>
                                ))}
                                <td
                                    className={`py-2 px-3 text-right tabular-nums font-semibold ${
                                        met ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'
                                    }`}
                                    title={`외부활동 계 ${b.ratios.outside}% / 기준 ${OUTSIDE_ACTIVITY_TARGET_RATIO}%`}
                                >
                                    {met ? '✓' : '✗'} {b.ratios.outside}%
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
                <tfoot>
                    <tr className="border-t-2 border-surface-300 dark:border-surface-600 font-bold text-surface-900 dark:text-surface-50">
                        <td className="py-2 px-3">합계</td>
                        <td className="py-2 px-3 text-right tabular-nums">{formatCompositionHours(hours.total)}</td>
                        {CATEGORIES.map(c => (
                            <td key={c.key} className="py-2 px-3 text-right tabular-nums">{ratios[c.key]}%</td>
                        ))}
                        <td className="py-2 px-3 text-right tabular-nums">{ratios.outside}%</td>
                    </tr>
                </tfoot>
            </table>
        </div>
    );
}
