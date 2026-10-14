/**
 * 접속기록 점검 — 점검 기록 남기기 (감사에서 실제로 요구받는 것).
 * 점검 기록은 남긴 뒤 수정·삭제할 수 없다. 상태와 저장은 useAccessLogReview 가 소유한다.
 */
import { ShieldCheck, Wand2 } from 'lucide-react';
import type { AuditReview } from '../../../schemas/accessLog';
import { CONFIRM_PLACEHOLDER } from '../../../lib/auditReviewAssist';

interface Props {
    yearMonth: string;
    reviewForMonth: AuditReview | undefined;
    reviews: AuditReview[];
    hasLogs: boolean;
    /** 초안에 확인이 필요한 자리가 있는지 — 없으면 '초안대로 남기기' 를 바로 보인다 */
    draftNeedsInput: boolean;
    /** 새로 확인할 것도, 이전 확인 패턴도 없는 달 — 버튼 문구가 '이상 없음' 으로 바뀐다 */
    noAnomalies: boolean;
    note: string;
    onNoteChange: (v: string) => void;
    actionTaken: string;
    onActionTakenChange: (v: string) => void;
    saving: boolean;
    onQuickReview: () => void;
    onFillDraft: () => void;
    onSave: () => void;
}

export default function AuditReviewSection({
    yearMonth, reviewForMonth, reviews, hasLogs, draftNeedsInput, noAnomalies,
    note, onNoteChange, actionTaken, onActionTakenChange, saving,
    onQuickReview, onFillDraft, onSave,
}: Props) {
    return (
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

            {!reviewForMonth && hasLogs && (
                <div className="flex flex-wrap items-center gap-2">
                    {!draftNeedsInput && (
                        <button
                            type="button"
                            onClick={onQuickReview}
                            disabled={saving}
                            className="btn-primary flex items-center gap-1"
                            aria-label="새로 확인할 기록이 없으므로 초안대로 점검 기록 남기기"
                        >
                            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                            {noAnomalies ? '이상 없음으로 점검 기록 남기기' : '초안대로 점검 기록 남기기'}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={onFillDraft}
                        className="flex items-center gap-1 px-3 py-2 text-sm rounded-md border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-300 hover:bg-surface-50 dark:hover:bg-surface-800"
                        aria-label="점검 소견 초안 만들기"
                    >
                        <Wand2 className="w-4 h-4" aria-hidden="true" />
                        점검 초안 만들기
                    </button>
                    <span className="text-xs text-surface-600 dark:text-surface-400">
                        {draftNeedsInput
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
                        onChange={(e) => onNoteChange(e.target.value)}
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
                        onChange={(e) => onActionTakenChange(e.target.value)}
                        rows={2}
                        className="input w-full mt-1"
                        placeholder="예: 퇴사자 계정 1건 권한 회수"
                        aria-label="조치 내용"
                    />
                </label>
            </div>

            <button
                onClick={onSave}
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
    );
}
