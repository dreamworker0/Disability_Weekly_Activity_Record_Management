/**
 * AccessLogTab — 접속기록 점검 화면 (ADR-0006 Phase 3).
 *
 * 이 화면의 목적은 "로그를 보여주는 것"이 아니라 **점검을 가능하게 하는 것**이다.
 * 고시 제8조 2항이 요구하는 것은 기록 보관이 아니라 점검이고, 감사에서 실제로 요구받는 것은
 * 로그가 아니라 **점검했다는 기록**이다. 그래서 이상징후를 먼저 골라 주고,
 * 점검 결과를 남기는 칸을 같은 화면에 둔다.
 *
 * 구성: 조회·상태·저장은 useAccessLogReview, 표시용 문구는 lib/accessLogDisplay,
 * 화면 조각은 ./AccessLog/ (요약 카드 · 기록 표 · 점검 기록).
 */
import { useAccessLogReview, ACCESS_LOG_PAGE_SIZE } from '../../hooks/useAccessLogReview';
import { fmt } from '../../lib/accessLogDisplay';
import { isFilterActive, EMPTY_ACCESS_FILTER } from '../../lib/logFilters';
import AnomalyReviewPanel from './AnomalyReviewPanel';
import LogFilterBar from './LogFilterBar';
import AccessLogSummaryCards from './AccessLog/AccessLogSummaryCards';
import AccessLogTable from './AccessLog/AccessLogTable';
import AuditReviewSection from './AccessLog/AuditReviewSection';

interface Props {
    /** 상위(LogManager)가 관리하는 조회 월 'YYYY-MM' */
    yearMonth: string;
}

export default function AccessLogTab({ yearMonth }: Props) {
    const r = useAccessLogReview(yearMonth);

    if (r.loading) {
        return <div className="p-10 text-center text-surface-500">접속기록을 불러오는 중입니다...</div>;
    }

    const filterActive = isFilterActive(r.filter);

    return (
        <div className="p-4 space-y-6">
            {/* 요약 */}
            <AccessLogSummaryCards
                totalCount={r.totalCount}
                actorCount={r.summary.actorCount}
                exportPrintCount={(r.summary.byAction.export ?? 0) + (r.summary.byAction.print ?? 0)}
                newCount={r.split.newIds.size}
                knownCount={r.split.knownIds.size}
            />

            {r.excludedThemeCount > 0 && (
                <p className="text-xs text-surface-600 dark:text-surface-400 rounded-lg bg-surface-50 dark:bg-surface-800/50 px-3 py-2" role="note">
                    화면 설정(다크 모드) 자동 저장 기록 <strong>{fmt(r.excludedThemeCount)}건</strong>은 개인정보 처리가 아니어서
                    목록과 확인 필요 집계에서 제외했습니다. 원본 기록은 보관 기간 동안 그대로 보존됩니다.
                </p>
            )}

            {/* 이상징후 안내 */}
            {r.summary.anomalyCount > 0 && (
                <AnomalyReviewPanel
                    logs={r.logs}
                    anomalies={r.anomalies}
                    patterns={r.patterns}
                    newCount={r.split.newIds.size}
                    knownCount={r.split.knownIds.size}
                    nameOf={r.nameOf}
                    canManagePatterns={r.canManagePatterns}
                    onAddPattern={r.handleAddPattern}
                    onRemovePattern={r.handleRemovePattern}
                />
            )}

            <LogFilterBar
                selects={[
                    { id: 'access-filter-actor', label: '계정', value: r.filter.actorUid, options: r.filterOptions.actors, onChange: actorUid => r.updateFilter({ actorUid }) },
                    { id: 'access-filter-action', label: '수행업무', value: r.filter.action, options: r.filterOptions.actions, onChange: action => r.updateFilter({ action }) },
                    { id: 'access-filter-resource', label: '자료', value: r.filter.resource, options: r.filterOptions.resources, onChange: resource => r.updateFilter({ resource }) },
                ]}
                active={filterActive}
                onReset={() => r.updateFilter(EMPTY_ACCESS_FILTER)}
                resultText={filterActive ? '위 요약·확인 필요 건수는 필터와 무관하게 월 전체 기준입니다.' : undefined}
            />

            <div className="flex items-center justify-between gap-3 flex-wrap">
                <label className="flex items-center gap-2 text-sm text-surface-700 dark:text-surface-300">
                    <input
                        type="checkbox"
                        checked={r.onlyAnomaly}
                        onChange={(e) => r.setOnlyAnomaly(e.target.checked)}
                        className="w-4 h-4"
                        aria-label="새로 확인할 기록만 보기"
                    />
                    새로 확인할 기록만 보기
                </label>
                <span className="text-xs text-surface-500">
                    {fmt(r.visibleLogs.length)}건 · 같은 분에 같은 작업은 한 줄로 묶어 {fmt(r.groups.length)}줄 · 시각은 한국 시간(KST) 기준
                </span>
            </div>

            {/* 기록 목록 */}
            <AccessLogTable
                pagedGroups={r.pagedGroups}
                groupCount={r.groups.length}
                visibleCount={r.visibleLogs.length}
                logCount={r.logs.length}
                filterActive={filterActive}
                newIds={r.split.newIds}
                names={r.names}
                roles={r.roles}
                beneficiaryNames={r.beneficiaryNames}
                page={r.page}
                totalPages={r.totalPages}
                pageSize={ACCESS_LOG_PAGE_SIZE}
                onPageChange={r.setPage}
            />

            {/* 점검 기록 — 감사에서 실제로 요구받는 것 */}
            <AuditReviewSection
                yearMonth={yearMonth}
                reviewForMonth={r.reviewForMonth}
                reviews={r.reviews}
                hasLogs={r.logs.length > 0}
                draftNeedsInput={r.draft.needsInput}
                noAnomalies={r.split.newIds.size === 0 && r.split.knownIds.size === 0}
                note={r.note}
                onNoteChange={r.setNote}
                actionTaken={r.actionTaken}
                onActionTakenChange={r.setActionTaken}
                saving={r.saving}
                onQuickReview={r.handleQuickReview}
                onFillDraft={r.fillDraft}
                onSave={r.handleSaveReview}
            />
        </div>
    );
}
