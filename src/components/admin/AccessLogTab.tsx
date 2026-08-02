/**
 * AccessLogTab — 접속기록 점검 화면 (ADR-0006 Phase 3).
 *
 * 이 화면의 목적은 "로그를 보여주는 것"이 아니라 **점검을 가능하게 하는 것**이다.
 * 고시 제8조 2항이 요구하는 것은 기록 보관이 아니라 점검이고, 감사에서 실제로 요구받는 것은
 * 로그가 아니라 **점검했다는 기록**이다. 그래서 이상징후를 먼저 골라 주고,
 * 점검 결과를 남기는 칸을 같은 화면에 둔다.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';
import { getAccessLogsByMonth, getAuditReviews, addAuditReview } from '../../lib/firestore/accessLogs';
import { getOrganizationMembers } from '../../lib/firestore';
import type { AccessLog, AuditReview } from '../../schemas/accessLog';
import {
    ACTION_LABEL,
    ANOMALY_HINT,
    ANOMALY_LABEL,
    DENY_REASON_LABEL,
    detectAnomalies,
    summarizeAccessLogs,
    type AnomalyKind,
} from '../../lib/accessLogReview';
import { logger } from '../../lib/logger';

interface Props {
    /** 상위(LogManager)가 관리하는 조회 월 'YYYY-MM' */
    yearMonth: string;
}

const CARD = 'glass-card p-4 text-center';

function formatAt(iso: string): string {
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return '-';
    // 서버·브라우저 시간대와 무관하게 KST 로 고정해 보여준다 — 점검 기준 시간대가 흔들리면 안 된다.
    const kst = new Date(ms + 9 * 60 * 60 * 1000);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${p(kst.getUTCMonth() + 1)}/${p(kst.getUTCDate())} ${p(kst.getUTCHours())}:${p(kst.getUTCMinutes())}`;
}

/** 처리 대상을 한 줄로 — 식별자를 그대로 늘어놓지 않고 규모·조건 위주로 보여준다 */
function describeTarget(log: AccessLog): string {
    if (log.action === 'loginDenied') return DENY_REASON_LABEL[log.denyReason] ?? DENY_REASON_LABEL.unknown;
    if (log.action === 'login' || log.action === 'logout') return log.ip ? `IP ${log.ip}` : '-';
    const parts: string[] = [];
    if (log.subjectCount > 0) parts.push(`${log.subjectCount}명`);
    if (log.queryCond) parts.push(log.queryCond);
    if (log.changedFields.length > 0) parts.push(`변경: ${log.changedFields.join(', ')}`);
    return parts.join(' · ') || '-';
}

export default function AccessLogTab({ yearMonth }: Props) {
    const { userData } = useAuth();
    const { showToast } = useToast();
    const orgId = userData?.organizationId;

    const [logs, setLogs] = useState<AccessLog[]>([]);
    const [reviews, setReviews] = useState<AuditReview[]>([]);
    const [names, setNames] = useState<Record<string, string>>({});
    const [loading, setLoading] = useState(true);
    const [onlyAnomaly, setOnlyAnomaly] = useState(false);
    const [note, setNote] = useState('');
    const [actionTaken, setActionTaken] = useState('');
    const [saving, setSaving] = useState(false);

    const load = useCallback(async () => {
        if (!orgId) return;
        setLoading(true);
        try {
            const [logRows, reviewRows, members] = await Promise.all([
                getAccessLogsByMonth(orgId, yearMonth),
                getAuditReviews(orgId),
                // 로그에는 UID 만 있다(개인정보 값을 로그에 담지 않기 때문). 이름은 여기서 붙인다.
                getOrganizationMembers(orgId).catch(() => []),
            ]);
            setLogs(logRows);
            setReviews(reviewRows);
            const map: Record<string, string> = {};
            for (const m of members as { id?: string; name?: string; email?: string }[]) {
                if (m.id) map[m.id] = m.name || m.email || m.id;
            }
            setNames(map);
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
    const visibleLogs = useMemo(
        () => (onlyAnomaly ? logs.filter(l => anomalies.has(l.id)) : logs),
        [logs, anomalies, onlyAnomaly],
    );

    const reviewForMonth = reviews.find(r => r.targetYearMonth === yearMonth);

    const handleSaveReview = async () => {
        if (!orgId || !userData) return;
        if (!note.trim()) {
            showToast('점검 소견을 입력해 주세요. 무엇을 확인했는지가 기록의 핵심입니다.', 'warning');
            return;
        }
        setSaving(true);
        try {
            await addAuditReview(orgId, {
                targetYearMonth: yearMonth,
                reviewedBy: userData.id,
                reviewedByName: userData.name || userData.email || userData.id,
                logCount: summary.total,
                anomalyCount: summary.anomalyCount,
                note: note.trim(),
                actionTaken: actionTaken.trim() || '해당 없음',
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

    if (loading) {
        return <div className="p-10 text-center text-surface-500">접속기록을 불러오는 중입니다...</div>;
    }

    return (
        <div className="p-4 space-y-6">
            {/* 요약 */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className={CARD}>
                    <div className="text-xs text-surface-500">전체 기록</div>
                    <div className="text-2xl font-bold text-surface-900 dark:text-surface-100">{summary.total}</div>
                </div>
                <div className={CARD}>
                    <div className="text-xs text-surface-500">접속한 사람</div>
                    <div className="text-2xl font-bold text-surface-900 dark:text-surface-100">{summary.actorCount}</div>
                </div>
                <div className={CARD}>
                    <div className="text-xs text-surface-500">다운로드·출력</div>
                    <div className="text-2xl font-bold text-surface-900 dark:text-surface-100">
                        {(summary.byAction.export ?? 0) + (summary.byAction.print ?? 0)}
                    </div>
                </div>
                <div className={`${CARD} ${summary.anomalyCount > 0 ? 'ring-1 ring-amber-400' : ''}`}>
                    <div className="text-xs text-surface-500">확인 필요</div>
                    <div className={`text-2xl font-bold ${summary.anomalyCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-surface-900 dark:text-surface-100'}`}>
                        {summary.anomalyCount}
                    </div>
                </div>
            </div>

            {/* 이상징후 안내 */}
            {summary.anomalyCount > 0 && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-700 p-4">
                    <div className="flex items-center gap-2 font-semibold text-amber-800 dark:text-amber-300 mb-2">
                        <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                        확인이 필요한 기록이 있습니다
                    </div>
                    <ul className="text-sm text-amber-800 dark:text-amber-200 space-y-1">
                        {(Object.keys(summary.byAnomaly) as AnomalyKind[])
                            .filter(kind => summary.byAnomaly[kind] > 0)
                            .map(kind => (
                                <li key={kind}>
                                    <strong>{ANOMALY_LABEL[kind]} {summary.byAnomaly[kind]}건</strong> — {ANOMALY_HINT[kind]}
                                </li>
                            ))}
                    </ul>
                </div>
            )}

            <div className="flex items-center justify-between gap-3 flex-wrap">
                <label className="flex items-center gap-2 text-sm text-surface-700 dark:text-surface-300">
                    <input
                        type="checkbox"
                        checked={onlyAnomaly}
                        onChange={(e) => setOnlyAnomaly(e.target.checked)}
                        className="w-4 h-4"
                        aria-label="확인이 필요한 기록만 보기"
                    />
                    확인이 필요한 기록만 보기
                </label>
                <span className="text-xs text-surface-500">
                    {visibleLogs.length}건 표시 · 시각은 한국 시간(KST) 기준
                </span>
            </div>

            {/* 기록 목록 */}
            <div className="overflow-x-auto">
                {visibleLogs.length === 0 ? (
                    <div className="p-10 text-center text-surface-500">
                        {logs.length === 0 ? '해당 월의 접속기록이 없습니다.' : '확인이 필요한 기록이 없습니다.'}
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
                            {visibleLogs.map(log => {
                                const kinds = anomalies.get(log.id);
                                return (
                                    <tr
                                        key={log.id}
                                        className={kinds ? 'bg-amber-50/60 dark:bg-amber-900/10' : 'hover:bg-surface-50 dark:hover:bg-surface-800/50'}
                                    >
                                        <td className="px-3 py-2 whitespace-nowrap">{formatAt(log.at)}</td>
                                        <td className="px-3 py-2">
                                            <div className="font-medium text-surface-900 dark:text-surface-100">
                                                {names[log.actorUid] || (log.actorRole === 'system' ? '시스템' : log.actorUid.slice(0, 8))}
                                            </div>
                                            <div className="text-xs text-surface-500">{log.actorRole}</div>
                                        </td>
                                        <td className="px-3 py-2 whitespace-nowrap">
                                            {ACTION_LABEL[log.action] ?? log.action}
                                            <span className="block text-xs text-surface-500">{log.resource}</span>
                                        </td>
                                        <td className="px-3 py-2 max-w-xs truncate" title={describeTarget(log)}>
                                            {describeTarget(log)}
                                        </td>
                                        <td className="px-3 py-2 text-xs text-surface-500">{log.screen || '-'}</td>
                                        <td className="px-3 py-2">
                                            {kinds && (
                                                <div className="flex flex-wrap gap-1">
                                                    {kinds.map(kind => (
                                                        <span
                                                            key={kind}
                                                            title={ANOMALY_HINT[kind]}
                                                            className="px-2 py-0.5 rounded-full text-xs bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                                                        >
                                                            {ANOMALY_LABEL[kind]}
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
