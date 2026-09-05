/**
 * 조회 기간 컨트롤 — 월별/기간 토글과 연도·시작월·종료월 선택.
 *
 * 상태는 부모가 들고 있다. 여기서 들면 모드를 바꿀 때마다 기간 선택이 초기화돼,
 * "기간으로 봤다가 월별로 갔다가 다시 기간" 이 매번 처음부터가 된다.
 */
import { MONTHS, type Mode } from './categories';

interface Props {
    mode: Mode;
    setMode: (mode: Mode) => void;
    year: number;
    setYear: (year: number) => void;
    startMonth: number;
    setStartMonth: (month: number) => void;
    endMonth: number;
    setEndMonth: (month: number) => void;
    yearOptions: number[];
}

export default function PeriodControls({
    mode, setMode, year, setYear, startMonth, setStartMonth, endMonth, setEndMonth, yearOptions,
}: Props) {
    const isPeriod = mode === 'period';
    // ── 조회 모드 ───────────────────────────────────────────────
    return (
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
    );
}
