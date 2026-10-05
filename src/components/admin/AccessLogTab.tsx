/**
 * AccessLogTab — 접속기록 점검 화면 (ADR-0006 Phase 3).
 *
 * 이 화면의 목적은 "로그를 보여주는 것"이 아니라 **점검을 가능하게 하는 것**이다.
 * 고시 제8조 2항이 요구하는 것은 기록 보관이 아니라 점검이고, 감사에서 실제로 요구받는 것은
 * 로그가 아니라 **점검했다는 기록**이다. 그래서 이상징후를 먼저 골라 주고,
 * 점검 결과를 남기는 칸을 같은 화면에 둔다.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ShieldCheck, Wand2 } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';
import { useConfirm } from '../../hooks/useConfirm';
import {
    getAccessLogsByMonth, getAuditReviews, addAuditReview,
    getKnownPatterns, addKnownPattern, deleteKnownPattern,
} from '../../lib/firestore/accessLogs';
import { getOrganizationMembers, getBeneficiaries } from '../../lib/firestore';
import type { AccessLog, AuditKnownPattern, AuditReview } from '../../schemas/accessLog';
import { CONFIRM_PLACEHOLDER, buildReviewDraft, splitAnomalies } from '../../lib/auditReviewAssist';
import AnomalyReviewPanel from './AnomalyReviewPanel';
import {
    ACTION_LABEL,
    ANOMALY_HINT,
    ANOMALY_LABEL,
    DENY_REASON_LABEL,
    RESOURCE_LABEL,
    ROLE_LABEL,
    SCREEN_LABEL,
    describeChangedFields,
    detectAnomalies,
    groupAccessLogs,
    summarizeAccessLogs,
    type AccessLogGroup,
    type AnomalyKind,
} from '../../lib/accessLogReview';
import { logger } from '../../lib/logger';
import LogFilterBar from './LogFilterBar';
import {
    EMPTY_ACCESS_FILTER,
    filterAccessLogs,
    isFilterActive,
    uniqueSorted,
    type AccessLogFilter,
} from '../../lib/logFilters';

interface Props {
    /** 상위(LogManager)가 관리하는 조회 월 'YYYY-MM' */
    yearMonth: string;
}

const CARD = 'glass-card p-4 text-center';
/** 한 페이지 줄 수 — 한 달치가 10만 건을 넘기도 해서 전부 그리면 브라우저가 멈춘다 */
const PAGE_SIZE = 50;

const fmt = (n: number) => n.toLocaleString('ko-KR');

function formatAt(iso: string): string {
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return '-';
    // 서버·브라우저 시간대와 무관하게 KST 로 고정해 보여준다 — 점검 기준 시간대가 흔들리면 안 된다.
    const kst = new Date(ms + 9 * 60 * 60 * 1000);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${p(kst.getUTCMonth() + 1)}/${p(kst.getUTCDate())} ${p(kst.getUTCHours())}:${p(kst.getUTCMinutes())}`;
}

/** 이름 목록을 '곽준용, 김용선 외 3명' 꼴로 */
function summarizeNames(list: string[]): string {
    if (list.length <= 2) return list.join(', ');
    return `${list.slice(0, 2).join(', ')} 외 ${fmt(list.length - 2)}명`;
}

/**
 * 처리 대상을 한 줄로 — 식별자·필드명 대신 사람이 읽을 수 있는 말로.
 * 정보주체는 로그에 ID 로만 있으므로(개인정보 값 미기록 원칙) 여기서 이름을 붙인다.
 */
function describeTarget(
    group: AccessLogGroup,
    beneficiaryNames: Record<string, string>,
    memberNames: Record<string, string>,
): string {
    const log = group.first;
    if (log.action === 'loginDenied') return DENY_REASON_LABEL[log.denyReason] ?? DENY_REASON_LABEL.unknown;
    if (log.action === 'login' || log.action === 'logout') return log.ip ? `IP ${log.ip}` : '-';

    const parts: string[] = [];
    if (group.logs.length > 1) parts.push(`${fmt(group.logs.length)}건`);

    const nameDict = log.resource === 'users' ? memberNames : beneficiaryNames;
    const subjectNames = new Set<string>();
    let unknownSubjects = 0;
    let bulkSubjects = 0;
    for (const l of group.logs) {
        // 일괄 요약 기록의 subjectCount 는 문서 건수라 '명'으로 세지 않는다 (건수는 queryCond 에 있다)
        bulkSubjects += l.subjectIds.length === 0 && !l.isBulk ? l.subjectCount : 0;
        for (const id of l.subjectIds) {
            const name = nameDict[id];
            if (name) subjectNames.add(name);
            else unknownSubjects += 1;
        }
    }
    const who: string[] = [];
    if (subjectNames.size > 0) who.push(summarizeNames([...subjectNames]));
    if (unknownSubjects > 0 && subjectNames.size === 0) who.push(`${log.resource === 'users' ? '직원' : '이용자'} ${fmt(unknownSubjects)}명`);
    if (bulkSubjects > 0) who.push(`${fmt(bulkSubjects)}명`);
    if (who.length > 0) parts.push(who.join(' · '));

    if (log.queryCond) parts.push(log.queryCond);
    if (log.action === 'update') {
        const fields = describeChangedFields([...new Set(group.logs.flatMap(l => l.changedFields))]);
        if (fields) parts.push(`변경 항목: ${fields}`);
    }
    return parts.join(' · ') || '-';
}

export default function AccessLogTab({ yearMonth }: Props) {
    const { userData } = useAuth();
    const { showToast } = useToast();
    const orgId = userData?.organizationId;

    const [logs, setLogs] = useState<AccessLog[]>([]);
    const [totalCount, setTotalCount] = useState(0);
    const [excludedThemeCount, setExcludedThemeCount] = useState(0);
    const [reviews, setReviews] = useState<AuditReview[]>([]);
    const [patterns, setPatterns] = useState<AuditKnownPattern[]>([]);
    const { confirm } = useConfirm();
    const canManagePatterns = userData?.role === 'admin';
    const [names, setNames] = useState<Record<string, string>>({});
    const [roles, setRoles] = useState<Record<string, string>>({});
    const [beneficiaryNames, setBeneficiaryNames] = useState<Record<string, string>>({});
    const [loading, setLoading] = useState(true);
    const [onlyAnomaly, setOnlyAnomaly] = useState(false);
    const [filter, setFilter] = useState<AccessLogFilter>(EMPTY_ACCESS_FILTER);
    const [page, setPage] = useState(1);
    const [note, setNote] = useState('');
    const [actionTaken, setActionTaken] = useState('');
    const [saving, setSaving] = useState(false);

    const load = useCallback(async () => {
        if (!orgId) return;
        setLoading(true);
        try {
            const [monthly, reviewRows, members, beneficiaries, patternRows] = await Promise.all([
                getAccessLogsByMonth(orgId, yearMonth),
                getAuditReviews(orgId),
                // 로그에는 UID 만 있다(개인정보 값을 로그에 담지 않기 때문). 이름은 여기서 붙인다.
                getOrganizationMembers(orgId).catch(() => []),
                getBeneficiaries(orgId).catch(() => []),
                // 정상 패턴을 못 읽어도 점검은 된다 — 모든 징후가 "새로 확인할 것"으로 보일 뿐이다
                getKnownPatterns(orgId).catch(() => [] as AuditKnownPattern[]),
            ]);
            setLogs(monthly.logs);
            setPatterns(patternRows);
            setTotalCount(monthly.totalCount);
            setExcludedThemeCount(monthly.excludedThemeCount);
            setReviews(reviewRows);
            setPage(1);
            const map: Record<string, string> = {};
            const roleMap: Record<string, string> = {};
            for (const m of members as { id?: string; name?: string; email?: string; role?: string }[]) {
                if (!m.id) continue;
                map[m.id] = m.name || m.email || m.id;
                if (m.role) roleMap[m.id] = m.role;
            }
            setNames(map);
            setRoles(roleMap);
            const benMap: Record<string, string> = {};
            for (const b of beneficiaries) {
                if (b.id && b.name) benMap[b.id] = b.name;
            }
            setBeneficiaryNames(benMap);
        } catch (err) {
            logger.error('[AccessLogTab] 접속기록 조회 실패:', err);
            showToast('접속기록을 불러오지 못했습니다.', 'error');
        } finally {
            setLoading(false);
        }
    }, [orgId, yearMonth, showToast]);

    useEffect(() => { load(); }, [load]);

    const anomalies = useMemo(() => detectAnomalies(logs), [logs]);
    const summary = useMemo(() => summarizeAccessLogs(logs, anomalies), [logs, anomalies]);
    // 필터는 **보는 범위만** 좁힌다. 위 요약·이상징후 집계는 월 전체 기준 그대로다(점검은 전수 확인).
    const split = useMemo(() => splitAnomalies(logs, anomalies, patterns), [logs, anomalies, patterns]);
    const nameOf = useCallback(
        (uid: string) => names[uid] || (uid.startsWith('system') ? '시스템' : uid.slice(0, 8)),
        [names],
    );
    const visibleLogs = useMemo(() => {
        // '새로 확인할 기록만' — 이전에 확인한 정상 패턴은 빼고 본다
        const base = onlyAnomaly ? logs.filter(l => split.newIds.has(l.id)) : logs;
        return filterAccessLogs(base, filter);
    }, [logs, split, onlyAnomaly, filter]);
    const filterOptions = useMemo(() => {
        const actorIds = [...new Set(logs.map(l => l.actorUid).filter(Boolean))];
        const label = (uid: string) => names[uid] || (uid.startsWith('system') ? '시스템' : uid.slice(0, 8));
        return {
            actors: actorIds.map(uid => ({ value: uid, label: label(uid) })).sort((a, b) => a.label.localeCompare(b.label, 'ko')),
            actions: uniqueSorted(logs.map(l => l.action)).map(a => ({ value: a, label: ACTION_LABEL[a] ?? a })),
            resources: uniqueSorted(logs.map(l => l.resource)).map(r => ({ value: r, label: RESOURCE_LABEL[r] ?? r })),
        };
    }, [logs, names]);
    const updateFilter = (patch: Partial<AccessLogFilter>) => {
        setFilter(f => ({ ...f, ...patch }));
        setPage(1);
    };
    const groups = useMemo(() => groupAccessLogs(visibleLogs, anomalies), [visibleLogs, anomalies]);
    const totalPages = Math.max(1, Math.ceil(groups.length / PAGE_SIZE));
    const pagedGroups = useMemo(
        () => groups.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
        [groups, page],
    );

    const reviewForMonth = reviews.find(r => r.targetYearMonth === yearMonth);
    const draft = useMemo(
        () => buildReviewDraft({ yearMonth, totalCount, logs, anomalies, patterns, nameOf }),
        [yearMonth, totalCount, logs, anomalies, patterns, nameOf],
    );

    const handleAddPattern = async (kind: AnomalyKind, actorUid: string, patternNote: string) => {
        if (!orgId || !userData) return;
        try {
            await addKnownPattern(orgId, {
                kind,
                actorUid,
                note: patternNote,
                createdBy: userData.id,
                createdByName: userData.name || userData.email || userData.id,
            });
            setPatterns(await getKnownPatterns(orgId));
            showToast(`${nameOf(actorUid)}의 ${ANOMALY_LABEL[kind]}을 정상 패턴으로 표시했습니다.`, 'success');
        } catch (err) {
            logger.error('[AccessLogTab] 정상 패턴 저장 실패:', err);
            showToast('정상 패턴을 저장하지 못했습니다.', 'error');
        }
    };

    const handleRemovePattern = async (pattern: AuditKnownPattern) => {
        if (!orgId) return;
        const ok = await confirm({
            title: '정상 패턴 해제',
            message: `${nameOf(pattern.actorUid)}의 심야 접속을 다시 '새로 확인할 기록'으로 되돌릴까요?`,
            confirmColor: 'warning',
        });
        if (!ok) return;
        try {
            await deleteKnownPattern(orgId, pattern.id);
            setPatterns(await getKnownPatterns(orgId));
        } catch (err) {
            logger.error('[AccessLogTab] 정상 패턴 해제 실패:', err);
            showToast('정상 패턴을 해제하지 못했습니다.', 'error');
        }
    };

    const fillDraft = () => {
        setNote(draft.note);
        setActionTaken(draft.actionTaken === '해당 없음' ? '' : draft.actionTaken);
        if (draft.needsInput) {
            showToast(`초안의 "${CONFIRM_PLACEHOLDER}" 부분을 확인한 내용으로 바꿔 주세요.`, 'info');
        }
    };

    const saveReview = async (reviewNote: string, reviewAction: string) => {
        if (!orgId || !userData) return;
        setSaving(true);
        try {
            await addAuditReview(orgId, {
                targetYearMonth: yearMonth,
                reviewedBy: userData.id,
                reviewedByName: userData.name || userData.email || userData.id,
                logCount: totalCount,
                anomalyCount: summary.anomalyCount,
                note: reviewNote,
                actionTaken: reviewAction || '해당 없음',
            });
            setNote('');
            setActionTaken('');
            showToast('점검 기록을 남겼습니다.', 'success');
            await load();
        } catch (err) {
            logger.error('[AccessLogTab] 점검 기록 저장 실패:', err);
            showToast('점검 기록 저장에 실패했습니다.', 'error');
        } finally {
            setSaving(false);
        }
    };

    const handleSaveReview = async () => {
        if (!note.trim()) {
            showToast('점검 소견을 입력해 주세요. 무엇을 확인했는지가 기록의 핵심입니다.', 'warning');
            return;
        }
        if (note.includes(CONFIRM_PLACEHOLDER)) {
            showToast(`"${CONFIRM_PLACEHOLDER}" 부분을 실제로 확인한 내용으로 바꿔 주세요.`, 'warning');
            return;
        }
        await saveReview(note.trim(), actionTaken.trim());
    };

    /** 새로 확인할 것이 없을 때 — 초안을 보여 주고 확인 한 번으로 남긴다 (기록은 고칠 수 없으므로 확인을 받는다) */
    const handleQuickReview = async () => {
        const ok = await confirm({
            title: `${yearMonth} 점검 기록 남기기`,
            message: `다음 내용으로 점검 기록을 남깁니다. 남긴 뒤에는 수정·삭제할 수 없습니다.\n\n${draft.note}`,
        });
        if (ok) await saveReview(draft.note, '');
    };

    if (loading) {
        return <div className="p-10 text-center text-surface-500">접속기록을 불러오는 중입니다...</div>;
    }

    return (
        <div className="p-4 space-y-6">
            {/* 요약 */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className={CARD}>
                    <div className="text-xs text-surface-500">전체 기록</div>
                    <div className="text-2xl font-bold text-surface-900 dark:text-surface-100">{fmt(totalCount)}</div>
                </div>
                <div className={CARD}>
                    <div className="text-xs text-surface-500">접속한 사람</div>
                    <div className="text-2xl font-bold text-surface-900 dark:text-surface-100">{fmt(summary.actorCount)}</div>
                </div>
                <div className={CARD}>
                    <div className="text-xs text-surface-500">다운로드·출력</div>
                    <div className="text-2xl font-bold text-surface-900 dark:text-surface-100">
                        {fmt((summary.byAction.export ?? 0) + (summary.byAction.print ?? 0))}
                    </div>
                </div>
                <div className={`${CARD} ${split.newIds.size > 0 ? 'ring-1 ring-amber-400' : ''}`}>
                    <div className="text-xs text-surface-500">새로 확인할 기록</div>
                    <div className={`text-2xl font-bold ${split.newIds.size > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-surface-900 dark:text-surface-100'}`}>
                        {fmt(split.newIds.size)}
                    </div>
                    {split.knownIds.size > 0 && (
                        <div className="text-xs text-surface-500 mt-1">이전 확인 패턴 {fmt(split.knownIds.size)}건 별도</div>
                    )}
                </div>
            </div>

            {excludedThemeCount > 0 && (
                <p className="text-xs text-surface-600 dark:text-surface-400 rounded-lg bg-surface-50 dark:bg-surface-800/50 px-3 py-2" role="note">
                    화면 설정(다크 모드) 자동 저장 기록 <strong>{fmt(excludedThemeCount)}건</strong>은 개인정보 처리가 아니어서
                    목록과 확인 필요 집계에서 제외했습니다. 원본 기록은 보관 기간 동안 그대로 보존됩니다.
                </p>
            )}

            {/* 이상징후 안내 */}
            {summary.anomalyCount > 0 && (
                <AnomalyReviewPanel
                    logs={logs}
                    anomalies={anomalies}
                    patterns={patterns}
                    newCount={split.newIds.size}
                    knownCount={split.knownIds.size}
                    nameOf={nameOf}
                    canManagePatterns={canManagePatterns}
                    onAddPattern={handleAddPattern}
                    onRemovePattern={handleRemovePattern}
                />
            )}

            <LogFilterBar
                selects={[
                    { id: 'access-filter-actor', label: '계정', value: filter.actorUid, options: filterOptions.actors, onChange: actorUid => updateFilter({ actorUid }) },
                    { id: 'access-filter-action', label: '수행업무', value: filter.action, options: filterOptions.actions, onChange: action => updateFilter({ action }) },
                    { id: 'access-filter-resource', label: '자료', value: filter.resource, options: filterOptions.resources, onChange: resource => updateFilter({ resource }) },
                ]}
                active={isFilterActive(filter)}
                onReset={() => updateFilter(EMPTY_ACCESS_FILTER)}
                resultText={isFilterActive(filter) ? '위 요약·확인 필요 건수는 필터와 무관하게 월 전체 기준입니다.' : undefined}
            />

            <div className="flex items-center justify-between gap-3 flex-wrap">
                <label className="flex items-center gap-2 text-sm text-surface-700 dark:text-surface-300">
                    <input
                        type="checkbox"
                        checked={onlyAnomaly}
                        onChange={(e) => { setOnlyAnomaly(e.target.checked); setPage(1); }}
                        className="w-4 h-4"
                        aria-label="새로 확인할 기록만 보기"
                    />
                    새로 확인할 기록만 보기
                </label>
                <span className="text-xs text-surface-500">
                    {fmt(visibleLogs.length)}건 · 같은 분에 같은 작업은 한 줄로 묶어 {fmt(groups.length)}줄 · 시각은 한국 시간(KST) 기준
                </span>
            </div>

            {/* 기록 목록 */}
            <div className="overflow-x-auto">
                {visibleLogs.length === 0 ? (
                    <div className="p-10 text-center text-surface-500">
                        {logs.length === 0
                            ? '해당 월의 접속기록이 없습니다.'
                            : isFilterActive(filter) ? '조건에 맞는 기록이 없습니다.' : '확인이 필요한 기록이 없습니다.'}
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
                                const isKnownRow = !!kinds && group.logs.every(l => !split.newIds.has(l.id));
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
                            {fmt(groups.length)}줄 중 {fmt((page - 1) * PAGE_SIZE + 1)}–{fmt(Math.min(page * PAGE_SIZE, groups.length))}
                        </span>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setPage(p => Math.max(1, p - 1))}
                                disabled={page === 1}
                                className="px-3 py-1 rounded-md border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-300 disabled:opacity-40"
                                aria-label="이전 페이지"
                            >
                                이전
                            </button>
                            <span className="text-surface-600 dark:text-surface-300" aria-live="polite">{fmt(page)} / {fmt(totalPages)}</span>
                            <button
                                type="button"
                                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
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

            {/* 점검 기록 — 감사에서 실제로 요구받는 것 */}
            <div className="glass-card p-5 space-y-3">
                <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-primary-600" aria-hidden="true" />
                    <h3 className="font-semibold text-surface-900 dark:text-surface-100">{yearMonth} 점검 기록</h3>
                </div>
                <p className="text-xs text-surface-500">
                    점검 기록은 <strong>남긴 뒤 수정·삭제할 수 없습니다.</strong> 무엇을 확인했고 어떤 조치를 했는지 사실대로 적어 주세요.
                </p>

                {reviewForMonth && (
                    <div className="rounded-lg bg-surface-50 dark:bg-surface-800/50 p-3 text-sm">
                        <div className="text-surface-700 dark:text-surface-300">
                            이미 점검함 — {reviewForMonth.reviewedByName} · 기록 {reviewForMonth.logCount}건 / 확인 필요 {reviewForMonth.anomalyCount}건
                        </div>
                        <div className="text-surface-600 dark:text-surface-400 mt-1">소견: {reviewForMonth.note}</div>
                        <div className="text-surface-600 dark:text-surface-400">조치: {reviewForMonth.actionTaken}</div>
                    </div>
                )}

                {!reviewForMonth && logs.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                        {!draft.needsInput && (
                            <button
                                type="button"
                                onClick={handleQuickReview}
                                disabled={saving}
                                className="btn-primary flex items-center gap-1"
                                aria-label="새로 확인할 기록이 없으므로 초안대로 점검 기록 남기기"
                            >
                                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                                {split.newIds.size === 0 && split.knownIds.size === 0 ? '이상 없음으로 점검 기록 남기기' : '초안대로 점검 기록 남기기'}
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={fillDraft}
                            className="flex items-center gap-1 px-3 py-2 text-sm rounded-md border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-300 hover:bg-surface-50 dark:hover:bg-surface-800"
                            aria-label="점검 소견 초안 만들기"
                        >
                            <Wand2 className="w-4 h-4" aria-hidden="true" />
                            점검 초안 만들기
                        </button>
                        <span className="text-xs text-surface-600 dark:text-surface-400">
                            {draft.needsInput
                                ? `새로 확인할 기록이 있어 초안에 "${CONFIRM_PLACEHOLDER}" 자리가 생깁니다. 확인한 내용을 채운 뒤 남겨 주세요.`
                                : '새로 확인할 기록이 없어 초안 그대로 바로 남길 수 있습니다.'}
                        </span>
                    </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block">
                        <span className="text-xs text-surface-500">점검 소견 (필수)</span>
                        <textarea
                            value={note}
                            onChange={(e) => setNote(e.target.value)}
                            rows={2}
                            className="input w-full mt-1"
                            placeholder="예: 심야 접속 2건은 야간 근무자 본인 확인 완료. 그 외 특이사항 없음."
                            aria-label="점검 소견"
                        />
                    </label>
                    <label className="block">
                        <span className="text-xs text-surface-500">조치 내용 (없으면 비워 두세요)</span>
                        <textarea
                            value={actionTaken}
                            onChange={(e) => setActionTaken(e.target.value)}
                            rows={2}
                            className="input w-full mt-1"
                            placeholder="예: 퇴사자 계정 1건 권한 회수"
                            aria-label="조치 내용"
                        />
                    </label>
                </div>

                <button
                    onClick={handleSaveReview}
                    disabled={saving}
                    className="btn-primary"
                    aria-label="점검 기록 남기기"
                >
                    {saving ? '저장 중…' : '점검 기록 남기기'}
                </button>

                {reviews.length > 0 && (
                    <details className="text-sm">
                        <summary className="cursor-pointer text-surface-600 dark:text-surface-400">지난 점검 이력 {reviews.length}건</summary>
                        <ul className="mt-2 space-y-1 text-xs text-surface-600 dark:text-surface-400">
                            {reviews.map(r => (
                                <li key={r.id}>
                                    <strong>{r.targetYearMonth}</strong> · {r.reviewedByName} · 확인 필요 {r.anomalyCount}건 · {r.actionTaken}
                                </li>
                            ))}
                        </ul>
                    </details>
                )}
            </div>
        </div>
    );
}
