/**
 * ActivityCompositionSection — 활동 구성비(내부 · 외부 · 협력기관 · 송영) 섹션.
 *
 * 사용 화면: 활동 분석 통계 → 활동 분석 탭 (ActivityAnalysisTab)
 *
 * 월간 활동 기록지 출력화면 상단 요약표에만 있던 네 갈래 비율을, 기관 전체·당사자별로 모아
 * 보여준다. 지도·점검에서 외부활동 비율과 협력기관 이용 비율을 확인하므로, 이용자별 출력물을
 * 전부 열어 손으로 더하지 않고도 월별 기준 충족 여부를 상시 점검할 수 있게 하는 것이 목적이다.
 *
 * ## 두 가지 조회 모드
 *  - **월별**: 부모(활동 분석 탭)가 고른 기준 월. `useAnalyticsDashboard` 가 활동시간을 집계할
 *    때 카테고리별 값까지 이미 구해 두므로 **Firestore 추가 조회가 없다.**
 *  - **기간**: 연도 + 시작월~종료월. 이때만 `useActivityCompositionRange` 가 달마다 읽는다.
 *
 * 분모는 기록지 요약표와 같은 **총 활동시간**이다 (`lib/activityComposition` 문서 주석 참고).
 */
import { useMemo, useState } from 'react';
import { useActivityCompositionRange, MAX_COMPOSITION_MONTHS } from '../../hooks/useActivityCompositionRange';
import { buildMonthRange } from '../../lib/programPerformance';
import {
    OUTSIDE_ACTIVITY_TARGET_RATIO,
    formatCompositionHours,
    meetsOutsideActivityTarget,
    type ActivityCompositionHours,
    type ActivityCompositionRatios,
    type ActivityCompositionResult,
} from '../../lib/activityComposition';

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

type Mode = 'month' | 'period';

/** 카테고리 표시 정보 — 카드 · 누적 막대 · 표가 같은 순서·색을 쓰도록 한 곳에 둔다. */
const CATEGORIES = [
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

/** 카테고리별 비율 카드 한 장 */
function RatioCard({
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
            <p className="text-xs text-surface-400 tabular-nums">{formatCompositionHours(hours)}시간</p>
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
function CompositionBar({ ratios }: { ratios: ActivityCompositionRatios }) {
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
function OutsideTargetBar({ ratios }: { ratios: ActivityCompositionRatios }) {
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
function OutsideTargetBadge({ hours, ratios }: { hours: ActivityCompositionHours; ratios: ActivityCompositionRatios }) {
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

interface ActivityCompositionSectionProps {
    orgId: string;
    /** 부모(활동 분석 탭)가 고른 기준 월 'YYYY-MM' */
    yearMonth: string;
    /** 기준 월 구성비 — useAnalyticsDashboard 가 추가 조회 없이 내주는 값 */
    monthResult: ActivityCompositionResult;
    /** 기준 월 데이터 로딩 여부 (부모의 로딩 상태) */
    monthLoading: boolean;
}

export default function ActivityCompositionSection({
    orgId, yearMonth, monthResult, monthLoading,
}: ActivityCompositionSectionProps) {
    const [mode, setMode] = useState<Mode>('month');

    // 기간 모드 기본값: 기준 월이 속한 연도의 1월 ~ 기준 월.
    const baseYear = Number(yearMonth.slice(0, 4));
    const baseMonth = Number(yearMonth.slice(5, 7));
    const [year, setYear] = useState(baseYear);
    const [startMonth, setStartMonth] = useState(1);
    const [endMonth, setEndMonth] = useState(baseMonth);

    // 월 모드에서는 빈 배열을 넘겨 Firestore 를 읽지 않는다 (훅 안에서 조회를 건너뛴다).
    const rangeMonths = useMemo(
        () => (mode === 'period' ? buildMonthRange(year, startMonth, endMonth) : []),
        [mode, year, startMonth, endMonth],
    );
    const { result: rangeResult, loading: rangeLoading, error: rangeError, refetch } =
        useActivityCompositionRange(orgId, rangeMonths);

    const isPeriod = mode === 'period';
    const result = isPeriod ? rangeResult : monthResult;
    const loading = isPeriod ? rangeLoading : monthLoading;

    const from = Math.min(startMonth, endMonth);
    const to = Math.max(startMonth, endMonth);
    const periodLabel = isPeriod
        ? (from === to ? `${year}년 ${from}월` : `${year}년 ${from}월 ~ ${to}월`)
        : `${baseYear}년 ${baseMonth}월`;
    const overLimit = isPeriod && to - from + 1 > MAX_COMPOSITION_MONTHS;

    const { hours, ratios, byBeneficiary, monthly } = result;
    const belowTargetCount = byBeneficiary.filter(b => !meetsOutsideActivityTarget(b.ratios)).length;

    const yearOptions = useMemo(() => {
        // 기준 월 연도를 포함한 최근 5개 연도 (지난 연도 실적 조회 대비)
        const latest = Math.max(baseYear, new Date().getFullYear());
        return Array.from({ length: 5 }, (_, i) => latest - i);
    }, [baseYear]);

    return (
        <div className="glass-card p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                <div className="flex flex-col gap-0.5">
                    <h2 className="text-sm font-bold text-surface-700 dark:text-surface-200 uppercase tracking-wide">
                        📊 활동 구성비 (내부 · 외부 · 협력기관)
                    </h2>
                    <p className="text-xs text-surface-400">
                        {periodLabel} · 월간 활동 기록지 요약표와 같은 기준 (분모 = 총 활동시간)
                    </p>
                </div>

                {/* ── 조회 모드 ─────────────────────────────────────────── */}
                <div className="flex flex-wrap items-end gap-3">
                    <div
                        role="group"
                        aria-label="활동 구성비 조회 기간 단위"
                        className="inline-flex p-1 bg-surface-100 dark:bg-surface-800 rounded-lg"
                    >
                        {([['month', '월별'], ['period', '기간']] as const).map(([key, label]) => (
                            <button
                                key={key}
                                type="button"
                                aria-pressed={mode === key}
                                aria-label={key === 'month' ? '기준 월 구성비 보기' : '기간 구성비 보기'}
                                onClick={() => setMode(key)}
                                className={`px-4 py-1.5 rounded-md text-xs font-medium transition-colors ${
                                    mode === key
                                        ? 'bg-white dark:bg-surface-700 text-primary-600 dark:text-primary-400 shadow'
                                        : 'text-surface-500 dark:text-surface-400 hover:text-surface-700 dark:text-surface-400 dark:hover:text-surface-200'
                                }`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>

                    {isPeriod && (
                        <div className="flex flex-wrap items-end gap-2">
                            <div className="flex flex-col gap-1">
                                <label htmlFor="composition-year" className="text-xs font-semibold text-surface-500 dark:text-surface-400">연도</label>
                                <select
                                    id="composition-year"
                                    className="input w-28 py-1.5 text-sm"
                                    value={year}
                                    onChange={e => setYear(Number(e.target.value))}
                                >
                                    {yearOptions.map(y => <option key={y} value={y}>{y}년</option>)}
                                </select>
                            </div>
                            <div className="flex flex-col gap-1">
                                <label htmlFor="composition-start-month" className="text-xs font-semibold text-surface-500 dark:text-surface-400">시작 월</label>
                                <select
                                    id="composition-start-month"
                                    className="input w-24 py-1.5 text-sm"
                                    value={startMonth}
                                    onChange={e => setStartMonth(Number(e.target.value))}
                                >
                                    {MONTHS.map(m => <option key={m} value={m}>{m}월</option>)}
                                </select>
                            </div>
                            <div className="flex flex-col gap-1">
                                <label htmlFor="composition-end-month" className="text-xs font-semibold text-surface-500 dark:text-surface-400">종료 월</label>
                                <select
                                    id="composition-end-month"
                                    className="input w-24 py-1.5 text-sm"
                                    value={endMonth}
                                    onChange={e => setEndMonth(Number(e.target.value))}
                                >
                                    {MONTHS.map(m => <option key={m} value={m}>{m}월</option>)}
                                </select>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {overLimit && (
                <p className="text-xs text-orange-600 dark:text-orange-400" role="status">
                    한 번에 조회할 수 있는 기간은 최대 {MAX_COMPOSITION_MONTHS}개월입니다 —
                    앞 {MAX_COMPOSITION_MONTHS}개월({from}월부터)만 집계했습니다.
                </p>
            )}

            {loading ? (
                <div className="flex justify-center py-20">
                    <div className="w-8 h-8 spinner" />
                </div>
            ) : rangeError && isPeriod ? (
                // 실패를 '활동 없음'으로 오표시하지 않고 재시도를 유도한다.
                <div role="alert" className="flex flex-col items-center gap-3 py-12 text-center">
                    <p className="text-sm text-red-600 dark:text-red-300">
                        기간 활동 구성비를 불러오지 못했습니다. 네트워크 상태를 확인한 뒤 다시 시도해 주세요.
                    </p>
                    <button type="button" onClick={() => refetch()} className="btn-secondary" aria-label="기간 활동 구성비 다시 불러오기">
                        다시 시도
                    </button>
                </div>
            ) : hours.total <= 0 ? (
                <p className="text-sm text-surface-400 py-12 text-center">
                    {periodLabel}에 집계된 활동시간이 없습니다.
                    <br />
                    <span className="text-xs">활동계획·활동기록이 입력되면 구성비가 자동으로 산출됩니다.</span>
                </p>
            ) : (
                <>
                    {/* ── 기관 전체 구성비 ───────────────────────────────── */}
                    <div className="space-y-3">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <p className="text-xs text-surface-500 dark:text-surface-400">
                                총 활동시간{' '}
                                <strong className="text-surface-700 dark:text-surface-200 tabular-nums">
                                    {formatCompositionHours(hours.total)}시간
                                </strong>
                                <span className="ml-1 text-surface-400">({byBeneficiary.length}명)</span>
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
                                <span className="text-surface-400">점선 = 지침 기준 {OUTSIDE_ACTIVITY_TARGET_RATIO}%</span>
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

                    {/* ── 월별 추이 (기간 모드에서 두 달 이상일 때만) ───────── */}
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

                    {/* ── 당사자별 구성비 ───────────────────────────────── */}
                    <div className="overflow-x-auto">
                        <p className="text-xs font-semibold text-surface-500 dark:text-surface-400 mb-2">
                            당사자별 구성비
                            <span className="ml-1.5 font-normal text-surface-400">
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
                                                    <span className="ml-1 text-xs text-surface-400">({formatCompositionHours(b.hours[c.key])})</span>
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

                    <div className="text-xs text-surface-400 leading-relaxed space-y-1">
                        <p>
                            · 비율은 월간 활동 기록지 출력화면의 요약표와 <strong>같은 계산기·같은 반올림</strong>을 씁니다 —
                            분모는 총 활동시간(내부+외부+협력+송영)이고, 활동기록이 없는 날은 계획을 기록으로 보고
                            결석일은 0으로 셉니다. 정수 반올림이라 네 비율의 합이 99% 또는 101%가 될 수 있습니다.
                        </p>
                        <p>
                            · 사업지침의 외부활동 기준은 <strong>월 급여시간</strong> 대비 비율입니다. 이 표의
                            ‘기준 충족’ 표시는 기록지 출력물과 수치를 일치시키기 위해 <strong>총 활동시간</strong>을
                            분모로 판정하므로, 급여시간을 다 쓰지 못한 달에는 지침 기준보다 느슨하게 나올 수 있습니다.
                        </p>
                        <p>
                            · 협력기관 이용 프로그램은 프로그램명에 <strong>(협)</strong> 표시가 있거나 프로그램 분류표의
                            대분류가 ‘협력 / 타기관(협력)’인 경우 집계됩니다. 비율이 예상과 다르면 프로그램 관리에서
                            분류를 확인해 주세요.
                        </p>
                    </div>
                </>
            )}
        </div>
    );
}
