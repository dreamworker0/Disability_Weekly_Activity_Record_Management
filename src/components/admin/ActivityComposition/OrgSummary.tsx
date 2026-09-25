/**
 * 기관 전체 구성비 — 총 활동시간, 누적 막대, 범례, 외부활동 기준 막대, 카테고리 카드.
 */
import {
    OUTSIDE_ACTIVITY_TARGET_RATIO,
    formatCompositionHours,
    type ActivityCompositionHours,
    type ActivityCompositionRatios,
} from '../../../lib/activityComposition';
import { CATEGORIES } from './categories';
import { RatioCard, CompositionBar, OutsideTargetBar, OutsideTargetBadge } from './parts';

interface Props {
    hours: ActivityCompositionHours;
    ratios: ActivityCompositionRatios;
    /** 집계에 든 당사자 수 — 총 활동시간 옆에 함께 보여준다. */
    beneficiaryCount: number;
}

export default function OrgSummary({ hours, ratios, beneficiaryCount }: Props) {
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-xs text-surface-500 dark:text-surface-400">
                    총 활동시간{' '}
                    <strong className="text-surface-700 dark:text-surface-200 tabular-nums">
                        {formatCompositionHours(hours.total)}시간
                    </strong>
                    <span className="ml-1 text-surface-500 dark:text-surface-400">({beneficiaryCount}명)</span>
                </p>
            </div>
            <CompositionBar ratios={ratios} />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {CATEGORIES.map(c => (
                    <span key={c.key} className="inline-flex items-center gap-1.5 text-xs text-surface-500 dark:text-surface-400">
                        <span className={`w-2.5 h-2.5 rounded-sm ${c.dotClass}`} aria-hidden="true" />
                        {c.label}
                    </span>
                ))}
            </div>
            <div className="pt-1 space-y-1">
                <div className="flex items-baseline justify-between text-xs text-surface-500 dark:text-surface-400">
                    <span>외부활동 계 (자체 외부 + 협력기관)</span>
                    <span className="text-surface-500 dark:text-surface-400">점선 = 지침 기준 {OUTSIDE_ACTIVITY_TARGET_RATIO}%</span>
                </div>
                <OutsideTargetBar ratios={ratios} />
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                {CATEGORIES.map(c => (
                    <RatioCard
                        key={c.key}
                        label={c.label}
                        fullLabel={c.fullLabel}
                        hours={hours[c.key]}
                        ratio={ratios[c.key]}
                        textClass={c.textClass}
                        dotClass={c.dotClass}
                    />
                ))}
                <OutsideTargetBadge hours={hours} ratios={ratios} />
            </div>
        </div>
    );
}
