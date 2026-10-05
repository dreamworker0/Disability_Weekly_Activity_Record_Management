import { Search, X } from 'lucide-react';

/**
 * 기록 관리 탭 공통 검색·필터 막대.
 * 보기 수가 수십 개 수준이라 브라우저 기본 select 를 쓴다 — 키보드·화면낭독기 지원을 그대로 얻는다.
 */
export interface FilterSelectField {
    id: string;
    label: string;
    value: string;
    options: { value: string; label: string }[];
    onChange: (value: string) => void;
}

interface Props {
    search?: { id: string; label: string; placeholder: string; value: string; onChange: (value: string) => void };
    selects: FilterSelectField[];
    /** 필터가 하나라도 걸렸는가 — 초기화 버튼 표시 */
    active: boolean;
    onReset: () => void;
    /** 예: '1,535건 중 42건' */
    resultText?: string;
}

export default function LogFilterBar({ search, selects, active, onReset, resultText }: Props) {
    return (
        <div className="flex flex-wrap items-end gap-3" role="search" aria-label="기록 검색·필터">
            {search && (
                <div className="relative flex-1 min-w-[180px]">
                    <label htmlFor={search.id} className="sr-only">{search.label}</label>
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-surface-500 dark:text-surface-400" aria-hidden="true" />
                    <input
                        id={search.id}
                        type="search"
                        value={search.value}
                        onChange={(e) => search.onChange(e.target.value)}
                        placeholder={search.placeholder}
                        className="input w-full pl-9"
                    />
                </div>
            )}
            {selects.map(s => (
                <div key={s.id} className="flex flex-col gap-1 min-w-[130px]">
                    <label htmlFor={s.id} className="text-xs text-surface-500 dark:text-surface-400">{s.label}</label>
                    <select
                        id={s.id}
                        value={s.value}
                        onChange={(e) => s.onChange(e.target.value)}
                        className="input py-2"
                    >
                        <option value="">전체</option>
                        {s.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                </div>
            ))}
            {active && (
                <button
                    type="button"
                    onClick={onReset}
                    className="flex items-center gap-1 px-3 py-2 text-sm rounded-md border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-300 hover:bg-surface-50 dark:hover:bg-surface-800"
                    aria-label="검색·필터 초기화"
                >
                    <X className="w-4 h-4" aria-hidden="true" />
                    초기화
                </button>
            )}
            {resultText && (
                <span className="text-xs text-surface-600 dark:text-surface-400 self-center" aria-live="polite">{resultText}</span>
            )}
        </div>
    );
}
