/** 접속기록 점검 — 월 전체 요약 카드 4장 (필터와 무관) */
import { fmt } from '../../../lib/accessLogDisplay';

const CARD = 'glass-card p-4 text-center';

interface Props {
    totalCount: number;
    actorCount: number;
    exportPrintCount: number;
    newCount: number;
    knownCount: number;
}

export default function AccessLogSummaryCards({ totalCount, actorCount, exportPrintCount, newCount, knownCount }: Props) {
    return (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className={CARD}>
                <div className="text-xs text-surface-500">전체 기록</div>
                <div className="text-2xl font-bold text-surface-900 dark:text-surface-100">{fmt(totalCount)}</div>
            </div>
            <div className={CARD}>
                <div className="text-xs text-surface-500">접속한 사람</div>
                <div className="text-2xl font-bold text-surface-900 dark:text-surface-100">{fmt(actorCount)}</div>
            </div>
            <div className={CARD}>
                <div className="text-xs text-surface-500">다운로드·출력</div>
                <div className="text-2xl font-bold text-surface-900 dark:text-surface-100">
                    {fmt(exportPrintCount)}
                </div>
            </div>
            <div className={`${CARD} ${newCount > 0 ? 'ring-1 ring-amber-400' : ''}`}>
                <div className="text-xs text-surface-500">새로 확인할 기록</div>
                <div className={`text-2xl font-bold ${newCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-surface-900 dark:text-surface-100'}`}>
                    {fmt(newCount)}
                </div>
                {knownCount > 0 && (
                    <div className="text-xs text-surface-500 mt-1">이전 확인 패턴 {fmt(knownCount)}건 별도</div>
                )}
            </div>
        </div>
    );
}
