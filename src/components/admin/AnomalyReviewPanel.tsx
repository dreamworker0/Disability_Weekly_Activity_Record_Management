import { useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { AccessLog, AuditKnownPattern } from '../../schemas/accessLog';
import { ANOMALY_HINT, ANOMALY_LABEL, type AnomalyKind } from '../../lib/accessLogReview';
import { PATTERN_KINDS, countAnomalyByActor } from '../../lib/auditReviewAssist';

/**
 * 접속기록 점검 — 이상징후 안내 + 정상 패턴 관리.
 *
 * 징후별로 **사람 단위**로 나눠 보여 준다. 심야 접속은 "정상 업무로 표시"해 두면 다음 달부터
 * 「이전에 확인한 패턴」으로 분리된다(건수는 그대로 집계). 권한 변경·반출 등은 건마다 확인한다.
 */
interface Props {
    logs: AccessLog[];
    anomalies: Map<string, AnomalyKind[]>;
    patterns: AuditKnownPattern[];
    newCount: number;
    knownCount: number;
    nameOf: (uid: string) => string;
    canManagePatterns: boolean;
    onAddPattern: (kind: AnomalyKind, actorUid: string, note: string) => Promise<void>;
    onRemovePattern: (pattern: AuditKnownPattern) => Promise<void>;
}

const fmt = (n: number) => n.toLocaleString('ko-KR');
const DEFAULT_NOTE = '본인 확인된 업무시간 외 업무';

export default function AnomalyReviewPanel({
    logs, anomalies, patterns, newCount, knownCount, nameOf, canManagePatterns, onAddPattern, onRemovePattern,
}: Props) {
    const [editing, setEditing] = useState<string | null>(null); // `${kind}|${actorUid}`
    const [draftNote, setDraftNote] = useState(DEFAULT_NOTE);
    const [busy, setBusy] = useState(false);

    const kinds = (Object.keys(ANOMALY_LABEL) as AnomalyKind[])
        .map(kind => ({ kind, byActor: countAnomalyByActor(logs, anomalies, kind) }))
        .filter(k => k.byActor.length > 0);
    if (kinds.length === 0) return null;

    const allKnown = newCount === 0;
    const save = async (kind: AnomalyKind, actorUid: string) => {
        if (!draftNote.trim()) return;
        setBusy(true);
        try {
            await onAddPattern(kind, actorUid, draftNote.trim());
            setEditing(null);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className={`rounded-lg border p-4 ${allKnown
            ? 'border-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 dark:border-emerald-700'
            : 'border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-700'}`}
        >
            <div className={`flex items-center gap-2 font-semibold mb-2 ${allKnown ? 'text-emerald-800 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-300'}`}>
                {allKnown
                    ? <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    : <AlertTriangle className="w-4 h-4" aria-hidden="true" />}
                {allKnown
                    ? `새로 확인할 기록이 없습니다 — 이전에 확인한 패턴 ${fmt(knownCount)}건만 있습니다`
                    : `새로 확인할 기록 ${fmt(newCount)}건이 있습니다`}
            </div>
            <ul className="text-sm text-surface-800 dark:text-surface-200 space-y-3">
                {kinds.map(({ kind, byActor }) => (
                    <li key={kind}>
                        <div>
                            <strong>{ANOMALY_LABEL[kind]} {fmt(byActor.reduce((s, a) => s + a.count, 0))}건</strong>
                            <span className="text-surface-600 dark:text-surface-400"> — {ANOMALY_HINT[kind]}</span>
                        </div>
                        <ul className="mt-1 ml-4 space-y-1">
                            {byActor.map(({ actorUid, count }) => {
                                const key = `${kind}|${actorUid}`;
                                const known = patterns.find(p => p.kind === kind && p.actorUid === actorUid);
                                const allowPattern = PATTERN_KINDS.includes(kind) && canManagePatterns;
                                return (
                                    <li key={key} className="flex flex-wrap items-center gap-2">
                                        <span>{nameOf(actorUid)} {fmt(count)}건</span>
                                        {known ? (
                                            <>
                                                <span className="px-2 py-0.5 rounded-full text-xs bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">
                                                    정상 패턴: {known.note}{known.createdByName ? ` (${known.createdByName} 확인)` : ''}
                                                </span>
                                                {canManagePatterns && (
                                                    <button
                                                        type="button"
                                                        onClick={() => onRemovePattern(known)}
                                                        className="text-xs underline text-surface-600 dark:text-surface-400"
                                                        aria-label={`${nameOf(actorUid)}의 ${ANOMALY_LABEL[kind]} 정상 패턴 해제`}
                                                    >
                                                        해제
                                                    </button>
                                                )}
                                            </>
                                        ) : allowPattern && editing === key ? (
                                            <span className="flex flex-wrap items-center gap-2">
                                                <label htmlFor={`pattern-note-${actorUid}`} className="sr-only">확인 내용</label>
                                                <input
                                                    id={`pattern-note-${actorUid}`}
                                                    value={draftNote}
                                                    onChange={(e) => setDraftNote(e.target.value)}
                                                    maxLength={200}
                                                    className="input py-1 text-sm min-w-[220px]"
                                                    placeholder="예: 집에서 하는 야간 계획 작업 (본인 확인)"
                                                />
                                                <button type="button" disabled={busy || !draftNote.trim()} onClick={() => save(kind, actorUid)} className="btn-primary px-3 py-1 text-xs">
                                                    저장
                                                </button>
                                                <button type="button" onClick={() => setEditing(null)} className="text-xs underline text-surface-600 dark:text-surface-400">
                                                    취소
                                                </button>
                                            </span>
                                        ) : allowPattern ? (
                                            <button
                                                type="button"
                                                onClick={() => { setEditing(key); setDraftNote(DEFAULT_NOTE); }}
                                                className="px-2 py-0.5 rounded-md border border-surface-300 dark:border-surface-600 text-xs text-surface-700 dark:text-surface-300 hover:bg-white/60 dark:hover:bg-surface-800"
                                                aria-label={`${nameOf(actorUid)}의 ${ANOMALY_LABEL[kind]}을 정상 업무로 표시`}
                                            >
                                                정상 업무로 표시
                                            </button>
                                        ) : null}
                                    </li>
                                );
                            })}
                        </ul>
                    </li>
                ))}
            </ul>
            {canManagePatterns && (
                <p className="mt-3 text-xs text-surface-600 dark:text-surface-400">
                    「정상 업무로 표시」는 본인에게 확인한 뒤에만 눌러 주세요. 다음 달부터 그 사람의 심야 접속은 새로 확인할 기록에서 빠지지만, 건수는 그대로 집계·기록됩니다.
                </p>
            )}
        </div>
    );
}
