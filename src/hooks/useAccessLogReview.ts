/**
 * useAccessLogReview — 접속기록 점검 화면(AccessLogTab)의 조회·상태·점검 기록 로직 (ADR-0006 Phase 3).
 * AccessLogTab 에서 추출했다. 화면은 이 훅이 돌려주는 값으로 그리기만 한다.
 *
 * 필터는 **보는 범위만** 좁힌다 — 요약·이상징후 집계는 월 전체 기준 그대로다(점검은 전수 확인).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from './useAuth';
import { useToast } from './useToast';
import { useConfirm } from './useConfirm';
import {
    getAccessLogsByMonth, getAuditReviews, addAuditReview,
    getKnownPatterns, addKnownPattern, deleteKnownPattern,
} from '../lib/firestore/accessLogs';
import { getOrganizationMembers, getBeneficiaries } from '../lib/firestore';
import type { AccessLog, AuditKnownPattern, AuditReview } from '../schemas/accessLog';
import { CONFIRM_PLACEHOLDER, buildReviewDraft, splitAnomalies } from '../lib/auditReviewAssist';
import {
    ACTION_LABEL,
    ANOMALY_LABEL,
    RESOURCE_LABEL,
    detectAnomalies,
    groupAccessLogs,
    summarizeAccessLogs,
    type AnomalyKind,
} from '../lib/accessLogReview';
import { logger } from '../lib/logger';
import {
    EMPTY_ACCESS_FILTER,
    filterAccessLogs,
    uniqueSorted,
    type AccessLogFilter,
} from '../lib/logFilters';

/** 한 페이지 줄 수 — 한 달치가 10만 건을 넘기도 해서 전부 그리면 브라우저가 멈춘다 */
export const ACCESS_LOG_PAGE_SIZE = 50;

export function useAccessLogReview(yearMonth: string) {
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
    const [onlyAnomaly, setOnlyAnomalyState] = useState(false);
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
    // 필터·보기 범위가 바뀌면 첫 페이지로
    const updateFilter = (patch: Partial<AccessLogFilter>) => {
        setFilter(f => ({ ...f, ...patch }));
        setPage(1);
    };
    const setOnlyAnomaly = (checked: boolean) => {
        setOnlyAnomalyState(checked);
        setPage(1);
    };
    const groups = useMemo(() => groupAccessLogs(visibleLogs, anomalies), [visibleLogs, anomalies]);
    const totalPages = Math.max(1, Math.ceil(groups.length / ACCESS_LOG_PAGE_SIZE));
    const pagedGroups = useMemo(
        () => groups.slice((page - 1) * ACCESS_LOG_PAGE_SIZE, page * ACCESS_LOG_PAGE_SIZE),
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

    return {
        loading,
        // 원자료·이름표
        logs, totalCount, excludedThemeCount, reviews, patterns, names, roles, beneficiaryNames, nameOf,
        // 집계(월 전체 기준)
        anomalies, summary, split,
        // 보기 범위·페이지
        filter, filterOptions, updateFilter, onlyAnomaly, setOnlyAnomaly,
        visibleLogs, groups, pagedGroups, page, setPage, totalPages,
        // 정상 패턴
        canManagePatterns, handleAddPattern, handleRemovePattern,
        // 점검 기록
        reviewForMonth, draft, note, setNote, actionTaken, setActionTaken, saving,
        fillDraft, handleSaveReview, handleQuickReview,
    };
}
