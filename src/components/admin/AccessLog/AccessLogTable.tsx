/** 접속기록 점검 — 기록 목록 표 + 페이지 이동 (같은 분에 같은 작업은 한 줄로 묶인 그룹 단위) */
import {
    ACTION_LABEL,
    ANOMALY_HINT,
    ANOMALY_LABEL,
    RESOURCE_LABEL,
    ROLE_LABEL,
    SCREEN_LABEL,
    type AccessLogGroup,
} from '../../../lib/accessLogReview';
import { describeTarget, fmt, formatAt } from '../../../lib/accessLogDisplay';

interface Props {
    /** 현재 페이지에 그릴 그룹 */
    pagedGroups: AccessLogGroup[];
    /** 전체 그룹 수(페이지 범위 표시용) */
    groupCount: number;
    /** 필터·보기 범위를 적용한 뒤 남은 기록 수 */
    visibleCount: number;
    /** 월 전체 기록 수 — 0 이면 '기록 없음' 문구 */
    logCount: number;
    filterActive: boolean;
    /** 새로 확인할 기록 id — 이 밖의 징후 줄은 '확인된 패턴'으로 표시 */
    newIds: Set<string>;
    names: Record<string, string>;
    roles: Record<string, string>;
    beneficiaryNames: Record<string, string>;
    page: number;
    totalPages: number;
    pageSize: number;
    onPageChange: (updater: (p: number) => number) => void;
}

export default function AccessLogTable({
    pagedGroups, groupCount, visibleCount, logCount, filterActive, newIds,
    names, roles, beneficiaryNames, page, totalPages, pageSize, onPageChange,
}: Props) {
    return (
        <div className="overflow-x-auto">
            {visibleCount === 0 ? (
                <div className="p-10 text-center text-surface-500">
                    {logCount === 0
                        ? '해당 월의 접속기록이 없습니다.'
                        : filterActive ? '조건에 맞는 기록이 없습니다.' : '확인이 필요한 기록이 없습니다.'}
                </div>
            ) : (
                <table className="w-full text-sm text-left">
                    <thead className="text-xs text-surface-500 dark:text-surface-400 uppercase bg-surface-50 dark:bg-surface-800/50">
                        <tr>
                            <th scope="col" className="px-3 py-3">시각</th>
                            <th scope="col" className="px-3 py-3">계정</th>
                            <th scope="col" className="px-3 py-3">수행업무</th>
                            <th scope="col" className="px-3 py-3">대상</th>
                            <th scope="col" className="px-3 py-3">화면</th>
                            <th scope="col" className="px-3 py-3">확인</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                        {pagedGroups.map(group => {
                            const log = group.first;
                            const kinds = group.anomalies.length > 0 ? group.anomalies : undefined;
                            const isKnownRow = !!kinds && group.logs.every(l => !newIds.has(l.id));
                            const target = describeTarget(group, beneficiaryNames, names);
                            const role = roles[log.actorUid] || log.actorRole;
                            return (
                                <tr
                                    key={group.id}
                                    className={kinds && !isKnownRow ? 'bg-amber-50/60 dark:bg-amber-900/10' : 'hover:bg-surface-50 dark:hover:bg-surface-800/50'}
                                >
                                    <td className="px-3 py-2 whitespace-nowrap">{formatAt(log.at)}</td>
                                    <td className="px-3 py-2">
                                        <div className="font-medium text-surface-900 dark:text-surface-100">
                                            {names[log.actorUid] || (log.actorRole === 'system' ? '시스템' : log.actorUid.slice(0, 8))}
                                        </div>
                                        <div className="text-xs text-surface-500">{ROLE_LABEL[role] ?? ''}</div>
                                    </td>
                                    <td className="px-3 py-2 whitespace-nowrap">
                                        {ACTION_LABEL[log.action] ?? log.action}
                                        <span className="block text-xs text-surface-500">{RESOURCE_LABEL[log.resource] ?? log.resource}</span>
                                    </td>
                                    <td className="px-3 py-2 max-w-xs truncate" title={target}>
                                        {target}
                                    </td>
                                    <td className="px-3 py-2 text-xs text-surface-500">{SCREEN_LABEL[log.screen] ?? (log.screen || '-')}</td>
                                    <td className="px-3 py-2">
                                        {kinds && (
                                            <div className="flex flex-wrap gap-1">
                                                {kinds.map(kind => (
                                                    <span
                                                        key={kind}
                                                        title={isKnownRow ? '이전에 정상 패턴으로 확인한 기록' : ANOMALY_HINT[kind]}
                                                        className={`px-2 py-0.5 rounded-full text-xs ${isKnownRow
                                                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200'
                                                            : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200'}`}
                                                    >
                                                        {ANOMALY_LABEL[kind]}{isKnownRow ? ' · 확인된 패턴' : ''}
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            )}
            {totalPages > 1 && (
                <nav className="flex items-center justify-between gap-2 px-3 py-3 border-t border-surface-100 dark:border-surface-800 text-sm" aria-label="접속기록 페이지">
                    <span className="text-surface-500">
                        {fmt(groupCount)}줄 중 {fmt((page - 1) * pageSize + 1)}–{fmt(Math.min(page * pageSize, groupCount))}
                    </span>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => onPageChange(p => Math.max(1, p - 1))}
                            disabled={page === 1}
                            className="px-3 py-1 rounded-md border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-300 disabled:opacity-40"
                            aria-label="이전 페이지"
                        >
                            이전
                        </button>
                        <span className="text-surface-600 dark:text-surface-300" aria-live="polite">{fmt(page)} / {fmt(totalPages)}</span>
                        <button
                            type="button"
                            onClick={() => onPageChange(p => Math.min(totalPages, p + 1))}
                            disabled={page === totalPages}
                            className="px-3 py-1 rounded-md border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-300 disabled:opacity-40"
                            aria-label="다음 페이지"
                        >
                            다음
                        </button>
                    </div>
                </nav>
            )}
        </div>
    );
}
