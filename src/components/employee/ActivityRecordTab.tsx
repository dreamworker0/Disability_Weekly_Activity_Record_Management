/**
 * ActivityRecordTab — 실제 활동기록 입력
 */
import { useState, useEffect, useId } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { getBeneficiaries, getPrograms, getTodayActivities, addActivityRecord } from '../../lib/firestore';
import { terminationErrorMessage } from '../../lib/firestore/terminationGuard';
import { logger } from '../../lib/logger';

interface Beneficiary { id: string; name: string; }
interface Program { id: string; subCategory: string; midCategory: string; }
interface LocalActivityRecord { id: string; beneficiaryName: string; date: string; timeSlot: string; programCategory: string; supportContent: string; note?: string; }

function getTodayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const TIME_SLOTS = ['오전송영', '오전', '점심', '오후', '오후송영'];

const slotColors: Record<string, string> = {
    '오전송영': 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300',
    '오전': 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
    '점심': 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
    '오후': 'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300',
    '오후송영': 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300',
};

export default function ActivityRecordTab() {
    const { userData, user } = useAuth();
    const orgId = userData?.organizationId || '';

    const [beneficiaryId, setBeneficiaryId] = useState('');
    const [beneficiaryName, setBeneficiaryName] = useState('');
    const [date, setDate] = useState(getTodayStr());
    const [timeSlot, setTimeSlot] = useState('오전');
    const [programName, setProgramName] = useState('');
    const [note, setNote] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [successMsg, setSuccessMsg] = useState('');
    const [errorMsg, setErrorMsg] = useState('');
    const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
    const [programs, setPrograms] = useState<Program[]>([]);
    const [recentRecords, setRecentRecords] = useState<LocalActivityRecord[]>([]);
    const [loadingRecords, setLoadingRecords] = useState(false);
    const baseId = useId();

    const fetchRecent = async () => {
        if (!orgId) return;
        setLoadingRecords(true);
        try {
            const res = await getTodayActivities(orgId);
            const mapped: LocalActivityRecord[] = res.map(r => ({
                id: r.id,
                beneficiaryName: r.beneficiaryName,
                date: r.date,
                timeSlot: r.timeSlot || '오전',
                programCategory: r.programCategory,
                supportContent: r.supportContent,
                note: r.specialNote || undefined
            }));
            setRecentRecords(mapped);
        } catch { /* noop */ } finally { setLoadingRecords(false); }
    };

    useEffect(() => {
        if (!orgId) return;
        getBeneficiaries(orgId)
            .then(res => setBeneficiaries(res.map(b => ({ id: b.id, name: b.name }))))
            .catch(err => logger.error('[ActivityRecordTab] 이용자 목록 조회 실패', err));
        getPrograms(orgId)
            .then(res => setPrograms(res as Program[]))
            .catch(err => logger.error('[ActivityRecordTab] 프로그램 목록 조회 실패', err));
        fetchRecent();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [orgId]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!beneficiaryId || !date || !timeSlot || !programName) {
            setErrorMsg('이용자, 날짜, 시간대, 프로그램은 필수입니다.');
            return;
        }
        setSubmitting(true);
        setErrorMsg('');
        try {
            await addActivityRecord(orgId, user?.uid || '', {
                beneficiaryId,
                beneficiaryName,
                date,
                timeSlot,
                programCategory: programName,
                supportContent: programName, // 필수 값인 supportContent에 프로그램명 대입
                specialNote: note || null,   // specialNote로 타입 매핑
                paymentApproved: false,
                paymentModified: false,
            });
            setSuccessMsg('저장되었습니다!');
            setBeneficiaryId(''); setBeneficiaryName(''); setTimeSlot('오전'); setProgramName(''); setNote('');
            setTimeout(() => setSuccessMsg(''), 3000);
            fetchRecent();
        } catch (err) {
            // 종결일 차단은 재시도해도 성공하지 않으므로 이유를 그대로 보여준다.
            setErrorMsg(terminationErrorMessage(err) ?? '저장 실패. 다시 시도해주세요.');
        }
        finally { setSubmitting(false); }
    };

    return (
        <div className="max-w-lg mx-auto animate-fade-in">
            <h1 className="text-lg font-bold text-surface-900 dark:text-surface-100 mb-5">활동기록 입력</h1>
            <form onSubmit={handleSubmit} className="glass-card p-5 space-y-4 mb-6">
                <div>
                    <label htmlFor="record-beneficiary" className="block text-xs font-semibold text-surface-600 dark:text-surface-400 mb-1.5">이용자 *</label>
                    <select id="record-beneficiary" value={beneficiaryId} onChange={e => { const sel = beneficiaries.find(b => b.id === e.target.value); setBeneficiaryId(e.target.value); setBeneficiaryName(sel?.name || ''); }} className="input w-full" required>
                        <option value="">이용자를 선택하세요</option>
                        {beneficiaries.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                </div>
                <div>
                    <label htmlFor="record-date" className="block text-xs font-semibold text-surface-600 dark:text-surface-400 mb-1.5">날짜 *</label>
                    <input id="record-date" type="date" value={date} onChange={e => setDate(e.target.value)} className="input w-full" required />
                </div>
                <div>
                    <span id={`${baseId}-time-slot`} className="block text-xs font-semibold text-surface-600 dark:text-surface-400 mb-1.5">시간대 *</span>
                    <div className="flex flex-wrap gap-2" role="group" aria-labelledby={`${baseId}-time-slot`}>
                        {TIME_SLOTS.map(slot => (
                            <button key={slot} type="button" onClick={() => setTimeSlot(slot)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${timeSlot === slot ? `${slotColors[slot]} ring-2 ring-offset-1 ring-current` : 'bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-400'}`}>
                                {slot}
                            </button>
                        ))}
                    </div>
                </div>
                <div>
                    <label htmlFor="record-program" className="block text-xs font-semibold text-surface-600 dark:text-surface-400 mb-1.5">프로그램 *</label>
                    <select id="record-program" value={programName} onChange={e => setProgramName(e.target.value)} className="input w-full" required>
                        <option value="">프로그램을 선택하세요</option>
                        {programs.map(p => <option key={p.id} value={p.subCategory}>[{p.midCategory}] {p.subCategory}</option>)}
                        <option value="기타">기타</option>
                    </select>
                </div>
                <div>
                    <label htmlFor="record-note" className="block text-xs font-semibold text-surface-600 dark:text-surface-400 mb-1.5">특이사항</label>
                    <textarea id="record-note" value={note} onChange={e => setNote(e.target.value)} className="input w-full resize-none" rows={2} placeholder="특이사항 (선택)" />
                </div>
                {errorMsg && <p className="text-sm text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/20 rounded-lg px-3 py-2">{errorMsg}</p>}
                {successMsg && <p className="text-sm text-emerald-600 bg-emerald-50 dark:bg-emerald-900/20 rounded-lg px-3 py-2">✅ {successMsg}</p>}
                <button type="submit" disabled={submitting} className="btn-primary w-full">
                    {submitting ? '저장 중...' : '활동기록 저장'}
                </button>
            </form>

            <h2 className="text-sm font-semibold text-surface-600 dark:text-surface-400 mb-3 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-primary-500" />오늘 작성한 기록
            </h2>
            {loadingRecords && <div className="flex justify-center py-6"><div className="w-6 h-6 spinner" /></div>}
            {!loadingRecords && recentRecords.length === 0 && <p className="text-sm text-surface-500 dark:text-surface-400 text-center py-6">오늘 작성한 기록이 없습니다</p>}
            {!loadingRecords && recentRecords.map(rec => (
                <div key={rec.id} className="glass-card p-3 flex items-center gap-3 mb-2">
                    <span className={`px-2 py-0.5 rounded-md text-xs font-semibold flex-shrink-0 ${slotColors[rec.timeSlot] || 'bg-surface-100 text-surface-600'}`}>{rec.timeSlot}</span>
                    <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-surface-900 dark:text-surface-100">{rec.beneficiaryName}</p>
                        <p className="text-xs text-surface-500 truncate">{rec.programCategory}</p>
                    </div>
                    <span className="w-5 h-5 rounded-full bg-emerald-100 flex items-center justify-center">
                        <svg className="w-3 h-3 text-emerald-600" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                        </svg>
                    </span>
                </div>
            ))}
        </div>
    );
}
