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
 *
 * ## 이 파일이 담는 것
 *
 * 상태와 배치뿐이다. 표시 조각은 형제 파일로 나눠 뒀다 — 예전에는 한 파일 523줄에
 * 컨트롤·요약·월별표·당사자표·각주가 모두 들어 있어, 표 하나를 고치려면 전부를 스크롤해야 했다.
 */
import { useMemo, useState } from 'react';
import { useActivityCompositionRange, MAX_COMPOSITION_MONTHS } from '../../../hooks/useActivityCompositionRange';
import { buildMonthRange } from '../../../lib/programPerformance';
import {
    meetsOutsideActivityTarget,
    type ActivityCompositionResult,
} from '../../../lib/activityComposition';
import type { Mode } from './categories';
import PeriodControls from './PeriodControls';
import OrgSummary from './OrgSummary';
import MonthlyTrend from './MonthlyTrend';
import BeneficiaryTable from './BeneficiaryTable';
import CompositionNotes from './CompositionNotes';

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
                    <p className="text-xs text-surface-500 dark:text-surface-400">
                        {periodLabel} · 월간 활동 기록지 요약표와 같은 기준 (분모 = 총 활동시간)
                    </p>
                </div>

                <PeriodControls
                    mode={mode}
                    setMode={setMode}
                    year={year}
                    setYear={setYear}
                    startMonth={startMonth}
                    setStartMonth={setStartMonth}
                    endMonth={endMonth}
                    setEndMonth={setEndMonth}
                    yearOptions={yearOptions}
                />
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
                <p className="text-sm text-surface-500 dark:text-surface-400 py-12 text-center">
                    {periodLabel}에 집계된 활동시간이 없습니다.
                    <br />
                    <span className="text-xs">활동계획·활동기록이 입력되면 구성비가 자동으로 산출됩니다.</span>
                </p>
            ) : (
                <>
                    <OrgSummary hours={hours} ratios={ratios} beneficiaryCount={byBeneficiary.length} />
                    <MonthlyTrend monthly={monthly} />
                    <BeneficiaryTable
                        byBeneficiary={byBeneficiary}
                        hours={hours}
                        ratios={ratios}
                        belowTargetCount={belowTargetCount}
                    />
                    <CompositionNotes />
                </>
            )}
        </div>
    );
}
