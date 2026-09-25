/**
 * 활동 구성비의 작은 표시 조각들 — 카드 한 장, 누적 막대, 기준 막대, 기준 배지.
 *
 * 상태가 없고 받은 값만 그린다. 기관 전체 요약과 (앞으로 필요해지면) 당사자별 상세가
 * 같은 조각을 쓰도록 따로 뒀다.
 */
import {
    OUTSIDE_ACTIVITY_TARGET_RATIO,
    formatCompositionHours,
    meetsOutsideActivityTarget,
    type ActivityCompositionHours,
    type ActivityCompositionRatios,
} from '../../../lib/activityComposition';
import { CATEGORIES } from './categories';

/** 카테고리별 비율 카드 한 장 */
export function RatioCard({
    label, fullLabel, hours, ratio, textClass, dotClass,
}: {
    label: string;
    fullLabel: string;
    hours: number;
    ratio: number;
    textClass: string;
    dotClass: string;
}) {
    return (
        <div className="rounded-lg border border-surface-200 dark:border-surface-700 p-4 flex flex-col gap-1">
            <p className="text-xs font-semibold text-surface-500 dark:text-surface-400 flex items-center gap-1.5" title={fullLabel}>
                <span className={`w-2.5 h-2.5 rounded-sm ${dotClass}`} aria-hidden="true" />
                {label}
            </p>
            <p className={`text-2xl font-bold tabular-nums ${textClass}`}>{ratio}%</p>
            <p className="text-xs text-surface-500 dark:text-surface-400 tabular-nums">{formatCompositionHours(hours)}시간</p>
        </div>
    );
}

/**
 * 네 카테고리 누적 막대.
 *
 * 막대는 시각 보조라 세그먼트는 스크린리더에서 숨기고, 같은 내용을 aria-label 한 줄로 읽어
 * 준다 (수치 자체는 옆 카드·표에도 그대로 있다).
 *
 * 여기에 30% 기준선을 겹치지 않는다 — 누적 순서가 내부·외부·협력·송영이라 오른쪽 30% 구간은
 * 송영까지 포함해 버린다. 기준 판정은 아래 OutsideTargetBar 가 외부+협력만으로 따로 그린다.
 */
export function CompositionBar({ ratios }: { ratios: ActivityCompositionRatios }) {
    const label = CATEGORIES.map(c => `${c.label} ${ratios[c.key]}%`).join(', ');
    return (
        <div
            className="h-6 w-full rounded-md overflow-hidden bg-surface-100 dark:bg-surface-800 flex"
            role="img"
            aria-label={`활동 구성비 — ${label}`}
        >
            {CATEGORIES.map(c => (
                ratios[c.key] > 0 && (
                    <div
                        key={c.key}
                        className={`${c.barClass} h-full`}
                        style={{ width: `${ratios[c.key]}%` }}
                        aria-hidden="true"
                    />
                )
            ))}
        </div>
    );
}

/** 외부활동 계(자체 외부 + 협력기관)가 기준선을 넘었는지 한 줄로 보여주는 막대 */
export function OutsideTargetBar({ ratios }: { ratios: ActivityCompositionRatios }) {
    const met = meetsOutsideActivityTarget(ratios);
    return (
        <div
            className="relative h-3 w-full rounded-full overflow-hidden bg-surface-100 dark:bg-surface-800"
            role="img"
            aria-label={`외부활동 계 ${ratios.outside}% — 기준 ${OUTSIDE_ACTIVITY_TARGET_RATIO}% ${met ? '충족' : '미달'}`}
        >
            <div
                className={`h-full ${met ? 'bg-emerald-500' : 'bg-red-500'}`}
                // 100% 를 넘는 값은 없지만, 반올림 오차로 넘쳐도 막대가 깨지지 않게 상한을 둔다.
                style={{ width: `${Math.min(100, ratios.outside)}%` }}
                aria-hidden="true"
            />
            <div
                className="absolute top-0 bottom-0 border-l-2 border-dashed border-surface-900/70 dark:border-white/80"
                style={{ left: `${OUTSIDE_ACTIVITY_TARGET_RATIO}%` }}
                aria-hidden="true"
            />
        </div>
    );
}

/** 외부활동 계(자체 외부 + 협력기관) 기준 충족 배지 */
export function OutsideTargetBadge({ hours, ratios }: { hours: ActivityCompositionHours; ratios: ActivityCompositionRatios }) {
    const met = meetsOutsideActivityTarget(ratios);
    const outsideHours = hours.external + hours.coop;
    const shortfall = hours.total > 0
        ? Math.max(0, (hours.total * OUTSIDE_ACTIVITY_TARGET_RATIO) / 100 - outsideHours)
        : 0;
    return (
        <div
            className={`rounded-lg p-4 flex flex-col gap-1 border ${
                met
                    ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-900/20'
                    : 'border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-900/20'
            }`}
            role="status"
        >
            <p className="text-xs font-semibold text-surface-600 dark:text-surface-300">
                외부활동 계 (자체 외부 + 협력기관)
            </p>
            <p className={`text-2xl font-bold tabular-nums ${met ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`}>
                {ratios.outside}%
                <span className="ml-2 text-xs font-semibold align-middle">
                    {met ? '기준 충족' : '기준 미달'}
                </span>
            </p>
            <p className="text-xs text-surface-500 dark:text-surface-400 tabular-nums">
                {formatCompositionHours(outsideHours)}시간 · 지침 기준 {OUTSIDE_ACTIVITY_TARGET_RATIO}%
                {!met && hours.total > 0 && (
                    <> · <strong className="text-red-600 dark:text-red-300">{formatCompositionHours(shortfall)}시간 부족</strong></>
                )}
            </p>
        </div>
    );
}
