import { useState, useMemo, useEffect } from 'react';
import { X, CalendarX2, AlertTriangle, Undo2, Check } from 'lucide-react';
import { eachDayOfInterval, format, isWeekend, parseISO } from 'date-fns';
import { ko } from 'date-fns/locale';
import toast from 'react-hot-toast';
import type { Beneficiary } from '../../types/beneficiary';
import type { ActivityRecord } from '../../types/activityRecord';
import { bulkCreateAbsenceRecords, bulkDeleteAbsenceRecords } from '../../lib/firestore/bulkAbsence';
import { logger } from '../../lib/logger';

interface BulkAbsenceModalProps {
  isOpen: boolean;
  onClose: () => void;
  beneficiaries: Beneficiary[];
  records: ActivityRecord[];
  setRecords: React.Dispatch<React.SetStateAction<ActivityRecord[]>>;
  organizationId: string;
  userId: string;
  holidays: Record<string, string>;
  templateSlots: string[];
}

const REASON_PRESETS = ['여행', '가족행사', '병원입원', '가정사정'];

type ModalStep = 'input' | 'confirm';

export default function BulkAbsenceModal({
  isOpen,
  onClose,
  beneficiaries,
  records,
  setRecords,
  organizationId,
  userId,
  holidays,
  templateSlots,
}: BulkAbsenceModalProps) {
  const [selectedBeneficiaryId, setSelectedBeneficiaryId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [step, setStep] = useState<ModalStep>('input');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 되돌리기 관련 상태
  const [revertBeneficiaryId, setRevertBeneficiaryId] = useState('');
  const [revertStartDate, setRevertStartDate] = useState('');
  const [revertEndDate, setRevertEndDate] = useState('');
  const [isReverting, setIsReverting] = useState(false);
  const [activeTab, setActiveTab] = useState<'register' | 'revert'>('register');

  // 모달이 열릴 때 모든 상태 초기화
  useEffect(() => {
    if (isOpen) {
      setSelectedBeneficiaryId('');
      setStartDate('');
      setEndDate('');
      setReason('');
      setStep('input');
      setRevertBeneficiaryId('');
      setRevertStartDate('');
      setRevertEndDate('');
      setActiveTab('register');
    }
  }, [isOpen]);

  const selectedBeneficiary = beneficiaries.find(b => b.id === selectedBeneficiaryId);

  // 확인 단계: 대상 날짜 계산
  const targetInfo = useMemo(() => {
    if (!startDate || !endDate || startDate > endDate) return null;

    const allDays = eachDayOfInterval({
      start: parseISO(startDate),
      end: parseISO(endDate)
    });

    const weekdays = allDays.filter(d => !isWeekend(d) && !holidays[format(d, 'yyyy-MM-dd')]);
    const weekdayStrings = weekdays.map(d => format(d, 'yyyy-MM-dd'));

    // 기존 기록 확인
    const datesWithExisting = weekdayStrings.filter(dateStr =>
      records.some(r =>
        r.beneficiaryId === selectedBeneficiaryId &&
        r.date === dateStr &&
        (r.status === 'completed' || r.status === 'pending_review' || r.status === 'absent')
      )
    );

    const newDates = weekdayStrings.filter(d => !datesWithExisting.includes(d));

    return {
      allWeekdays: weekdayStrings,
      weekdays,
      datesWithExisting,
      newDates,
      totalDays: allDays.length,
      weekendCount: allDays.length - weekdays.length,
    };
  }, [startDate, endDate, holidays, records, selectedBeneficiaryId]);

  const handlePresetClick = (preset: string) => {
    setReason(preset);
  };

  const handleSubmit = async () => {
    if (!selectedBeneficiary || !targetInfo || targetInfo.newDates.length === 0) return;

    setIsSubmitting(true);
    try {
      const result = await bulkCreateAbsenceRecords(organizationId, userId, {
        beneficiaryId: selectedBeneficiaryId,
        beneficiaryName: selectedBeneficiary.name,
        startDate,
        endDate,
        reason: reason.trim() || '결석',
        templateSlots,
        holidays,
      });

      // 로컬 records 갱신 — 실시간 리스너가 곧 최신 데이터를 가져오지만 즉각 반영을 위해
      // 간단히 refetch를 트리거하는 대신, 생성된 날짜에 대한 빈 레코드를 추가
      const nowIso = new Date().toISOString();
      const newRecords: ActivityRecord[] = [];
      for (const dateStr of result.createdDates) {
        for (const slot of templateSlots) {
          newRecords.push({
            id: `bulk_${dateStr}_${slot}_${Date.now()}`,
            orgId: organizationId,
            beneficiaryId: selectedBeneficiaryId,
            beneficiaryName: selectedBeneficiary.name,
            date: dateStr,
            timeSlot: slot,
            programCategory: '',
            startTime: '',
            endTime: '',
            status: 'hidden',
            supportContent: '',
            paymentApproved: false,
            paymentModified: false,
            createdBy: userId,
            createdAt: nowIso,
            updatedAt: nowIso,
          } as ActivityRecord);
        }
        // absent 레코드
        newRecords.push({
          id: `bulk_${dateStr}_absent_${Date.now()}`,
          orgId: organizationId,
          beneficiaryId: selectedBeneficiaryId,
          beneficiaryName: selectedBeneficiary.name,
          date: dateStr,
          timeSlot: '기타',
          programCategory: '',
          startTime: '',
          endTime: '',
          status: 'absent',
          activityNote: `(결) ${reason.trim() || '결석'}`,
          specialNote: reason.trim() || '결석',
          supportContent: '',
          paymentApproved: false,
          paymentModified: false,
          createdBy: userId,
          createdAt: nowIso,
          updatedAt: nowIso,
        } as ActivityRecord);
      }
      setRecords(prev => [...prev, ...newRecords]);

      const msg = result.skippedDates.length > 0
        ? `${result.createdDates.length}일 결석 처리 완료 (${result.skippedDates.length}일은 기존 기록으로 건너뜀)`
        : `${result.createdDates.length}일 결석 처리가 완료되었습니다.`;
      toast.success(msg);
      handleReset();
      onClose();
    } catch (err) {
      logger.error('연속 결석 등록 오류:', err);
      toast.error('결석 등록 중 오류가 발생했습니다.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRevert = async () => {
    if (!revertBeneficiaryId || !revertStartDate || !revertEndDate) return;

    const allDays = eachDayOfInterval({
      start: parseISO(revertStartDate),
      end: parseISO(revertEndDate)
    });
    const weekdays = allDays.filter(d => !isWeekend(d) && !holidays[format(d, 'yyyy-MM-dd')]);
    const dateStrings = weekdays.map(d => format(d, 'yyyy-MM-dd'));

    if (dateStrings.length === 0) {
      toast.error('되돌릴 평일이 없습니다.');
      return;
    }

    setIsReverting(true);
    try {
      const deletedCount = await bulkDeleteAbsenceRecords(organizationId, revertBeneficiaryId, dateStrings);

      // 로컬 records에서 제거
      const dateSet = new Set(dateStrings);
      setRecords(prev =>
        prev.filter(r => {
          if (r.beneficiaryId !== revertBeneficiaryId) return true;
          if (!dateSet.has(r.date)) return true;
          return r.status !== 'hidden' && r.status !== 'absent';
        })
      );

      toast.success(`${deletedCount}건의 결석 기록이 되돌려졌습니다.`);
      setRevertBeneficiaryId('');
      setRevertStartDate('');
      setRevertEndDate('');
    } catch (err) {
      logger.error('결석 되돌리기 오류:', err);
      toast.error('되돌리기 중 오류가 발생했습니다.');
    } finally {
      setIsReverting(false);
    }
  };

  const handleReset = () => {
    setSelectedBeneficiaryId('');
    setStartDate('');
    setEndDate('');
    setReason('');
    setStep('input');
  };

  const canProceedToConfirm = selectedBeneficiaryId && startDate && endDate && startDate <= endDate && reason.trim();

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 animate-fade-in" onClick={onClose}>
      <div
        className="bg-white dark:bg-surface-800 rounded-2xl shadow-2xl w-full max-w-lg mx-4 max-h-[90vh] overflow-y-auto border border-surface-200 dark:border-surface-700"
        onClick={e => e.stopPropagation()}
      >
        {/* 헤더 */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-surface-200 dark:border-surface-700">
          <h2 className="text-lg font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
            <CalendarX2 className="w-5 h-5 text-red-500" />
            연속 결석 등록
          </h2>
          <button
            onClick={onClose}
            className="text-surface-400 hover:text-surface-600 dark:hover:text-surface-300 p-1.5 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 탭 */}
        <div className="flex border-b border-surface-200 dark:border-surface-700">
          <button
            onClick={() => setActiveTab('register')}
            className={`flex-1 py-2.5 text-sm font-semibold transition-colors ${
              activeTab === 'register'
                ? 'text-primary-600 dark:text-primary-400 border-b-2 border-primary-500'
                : 'text-surface-500 dark:text-surface-400 hover:text-surface-700 dark:hover:text-surface-300'
            }`}
          >
            결석 등록
          </button>
          <button
            onClick={() => setActiveTab('revert')}
            className={`flex-1 py-2.5 text-sm font-semibold transition-colors flex items-center justify-center gap-1.5 ${
              activeTab === 'revert'
                ? 'text-primary-600 dark:text-primary-400 border-b-2 border-primary-500'
                : 'text-surface-500 dark:text-surface-400 hover:text-surface-700 dark:hover:text-surface-300'
            }`}
          >
            <Undo2 className="w-3.5 h-3.5" />
            되돌리기
          </button>
        </div>

        <div className="p-5">
          {activeTab === 'register' ? (
            step === 'input' ? (
              /* === 입력 단계 === */
              <div className="space-y-5">
                {/* 이용인 선택 */}
                <div>
                  <label className="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-1.5">
                    이용인 선택
                  </label>
                  <select
                    value={selectedBeneficiaryId}
                    onChange={e => setSelectedBeneficiaryId(e.target.value)}
                    className="input w-full text-sm py-2.5 px-3 bg-white dark:bg-surface-900 border-surface-300 dark:border-surface-600"
                  >
                    <option value="">이용인을 선택하세요</option>
                    {beneficiaries.map(b => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>

                {/* 기간 선택 */}
                <div>
                  <label className="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-1.5">
                    결석 기간
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="date"
                      value={startDate}
                      onChange={e => setStartDate(e.target.value)}
                      className="input flex-1 text-sm py-2.5 px-3 bg-white dark:bg-surface-900 border-surface-300 dark:border-surface-600"
                    />
                    <span className="text-surface-400 font-medium shrink-0">~</span>
                    <input
                      type="date"
                      value={endDate}
                      onChange={e => setEndDate(e.target.value)}
                      min={startDate}
                      className="input flex-1 text-sm py-2.5 px-3 bg-white dark:bg-surface-900 border-surface-300 dark:border-surface-600"
                    />
                  </div>
                  {targetInfo && (
                    <p className="mt-1.5 text-xs text-surface-500 dark:text-surface-400">
                      총 {targetInfo.totalDays}일 중 평일 <strong className="text-surface-700 dark:text-surface-200">{targetInfo.allWeekdays.length}</strong>일
                      {targetInfo.weekendCount > 0 && ` (주말/공휴일 ${targetInfo.weekendCount}일 제외)`}
                      {targetInfo.datesWithExisting.length > 0 && (
                        <span className="text-amber-600 dark:text-amber-400">
                          {' '}· 기존 기록 {targetInfo.datesWithExisting.length}일 건너뜀
                        </span>
                      )}
                    </p>
                  )}
                </div>

                {/* 결석 사유 */}
                <div>
                  <label className="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-1.5">
                    결석 사유
                  </label>
                  <div className="flex flex-wrap gap-2 mb-2">
                    {REASON_PRESETS.map(preset => (
                      <button
                        key={preset}
                        onClick={() => handlePresetClick(preset)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${
                          reason === preset
                            ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300 border-primary-300 dark:border-primary-700'
                            : 'bg-surface-50 dark:bg-surface-700 text-surface-600 dark:text-surface-400 border-surface-200 dark:border-surface-600 hover:bg-surface-100 dark:hover:bg-surface-600'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <textarea
                    value={reason}
                    onChange={e => setReason(e.target.value)}
                    placeholder="결석 사유를 입력하거나 위 버튼을 선택하세요"
                    className="input w-full resize-y min-h-[60px] text-sm leading-relaxed bg-white dark:bg-surface-900 border-surface-300 dark:border-surface-600"
                  />
                </div>

                {/* 다음 단계 버튼 */}
                <div className="flex justify-end gap-2 pt-2">
                  <button onClick={onClose} className="btn btn-outline text-sm px-4 py-2">
                    취소
                  </button>
                  <button
                    onClick={() => setStep('confirm')}
                    disabled={!canProceedToConfirm}
                    className="btn btn-primary text-sm px-4 py-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    다음
                  </button>
                </div>
              </div>
            ) : (
              /* === 확인 단계 === */
              <div className="space-y-4">
                <div className="bg-amber-50 dark:bg-amber-900/10 border border-amber-200 dark:border-amber-800/30 rounded-xl p-4">
                  <h3 className="font-bold text-amber-800 dark:text-amber-300 mb-2 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    결석 등록 확인
                  </h3>
                  <div className="text-sm text-amber-700 dark:text-amber-400 space-y-1.5">
                    <p>
                      <strong>{selectedBeneficiary?.name}</strong>님의{' '}
                      <strong>{startDate}</strong>({format(parseISO(startDate), 'E', { locale: ko })})
                      {' ~ '}
                      <strong>{endDate}</strong>({format(parseISO(endDate), 'E', { locale: ko })})
                      {' 중 '}
                    </p>
                    <p>
                      평일 <strong className="text-lg">{targetInfo?.newDates.length || 0}</strong>일을{' '}
                      &apos;<strong>{reason}</strong>&apos;(으)로 결석 처리합니다.
                    </p>
                  </div>
                </div>

                {/* 대상 날짜 목록 */}
                {targetInfo && targetInfo.newDates.length > 0 && (
                  <div className="bg-surface-50 dark:bg-surface-700/30 rounded-lg p-3 max-h-32 overflow-y-auto">
                    <p className="text-xs font-semibold text-surface-500 dark:text-surface-400 mb-1.5">대상 날짜:</p>
                    <div className="flex flex-wrap gap-1.5">
                      {targetInfo.newDates.map(d => (
                        <span key={d} className="inline-flex items-center gap-1 px-2 py-0.5 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded text-xs font-medium">
                          <CalendarX2 className="w-3 h-3" />
                          {format(parseISO(d), 'M/d(E)', { locale: ko })}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* 건너뛰는 날짜 경고 */}
                {targetInfo && targetInfo.datesWithExisting.length > 0 && (
                  <div className="bg-surface-100 dark:bg-surface-700/50 rounded-lg p-3">
                    <p className="text-xs font-semibold text-surface-500 dark:text-surface-400 mb-1.5 flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                      기존 기록이 있어 건너뛰는 날짜:
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {targetInfo.datesWithExisting.map(d => (
                        <span key={d} className="inline-flex items-center px-2 py-0.5 bg-surface-200 dark:bg-surface-600 text-surface-600 dark:text-surface-300 rounded text-xs font-medium line-through">
                          {format(parseISO(d), 'M/d(E)', { locale: ko })}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {targetInfo && targetInfo.newDates.length === 0 && (
                  <div className="text-center py-4">
                    <p className="text-sm text-surface-500 dark:text-surface-400">
                      등록할 날짜가 없습니다. 모든 날짜에 이미 기록이 있습니다.
                    </p>
                  </div>
                )}

                {/* 액션 버튼 */}
                <div className="flex justify-end gap-2 pt-2">
                  <button onClick={() => setStep('input')} className="btn btn-outline text-sm px-4 py-2">
                    이전
                  </button>
                  <button
                    onClick={handleSubmit}
                    disabled={isSubmitting || !targetInfo || targetInfo.newDates.length === 0}
                    className="btn text-sm px-4 py-2 bg-red-600 hover:bg-red-700 text-white disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                  >
                    {isSubmitting ? (
                      <span className="animate-spin">⏳</span>
                    ) : (
                      <Check className="w-4 h-4" />
                    )}
                    {isSubmitting ? '처리 중...' : '결석 등록'}
                  </button>
                </div>
              </div>
            )
          ) : (
            /* === 되돌리기 탭 === */
            <div className="space-y-5">
              <p className="text-sm text-surface-500 dark:text-surface-400">
                잘못 등록한 연속 결석을 되돌립니다. 해당 기간에 등록된 결석 기록이 삭제됩니다.
              </p>

              <div>
                <label className="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-1.5">
                  이용인 선택
                </label>
                <select
                  value={revertBeneficiaryId}
                  onChange={e => setRevertBeneficiaryId(e.target.value)}
                  className="input w-full text-sm py-2.5 px-3 bg-white dark:bg-surface-900 border-surface-300 dark:border-surface-600"
                >
                  <option value="">이용인을 선택하세요</option>
                  {beneficiaries.map(b => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-1.5">
                  되돌릴 기간
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    value={revertStartDate}
                    onChange={e => setRevertStartDate(e.target.value)}
                    className="input flex-1 text-sm py-2.5 px-3 bg-white dark:bg-surface-900 border-surface-300 dark:border-surface-600"
                  />
                  <span className="text-surface-400 font-medium shrink-0">~</span>
                  <input
                    type="date"
                    value={revertEndDate}
                    onChange={e => setRevertEndDate(e.target.value)}
                    min={revertStartDate}
                    className="input flex-1 text-sm py-2.5 px-3 bg-white dark:bg-surface-900 border-surface-300 dark:border-surface-600"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button onClick={onClose} className="btn btn-outline text-sm px-4 py-2">
                  취소
                </button>
                <button
                  onClick={handleRevert}
                  disabled={isReverting || !revertBeneficiaryId || !revertStartDate || !revertEndDate || revertStartDate > revertEndDate}
                  className="btn text-sm px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                >
                  {isReverting ? (
                    <span className="animate-spin">⏳</span>
                  ) : (
                    <Undo2 className="w-4 h-4" />
                  )}
                  {isReverting ? '되돌리는 중...' : '결석 되돌리기'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
