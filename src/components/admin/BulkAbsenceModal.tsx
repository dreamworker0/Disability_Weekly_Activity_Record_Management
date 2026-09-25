import { useState, useMemo, useEffect } from 'react';
import { X, CalendarX2, AlertTriangle, Undo2, Check } from 'lucide-react';
import { eachDayOfInterval, format, isWeekend, parseISO } from 'date-fns';
import { ko } from 'date-fns/locale';
import { toast } from '../../lib/notify';
import ModalShell from '../common/ModalShell';
import type { Beneficiary } from '../../types/beneficiary';
import type { ActivityRecord } from '../../types/activityRecord';
import { bulkCreateAbsenceRecords, bulkDeleteAbsenceRecords, BulkAbsenceOfflineError, absenceRecordId } from '../../lib/firestore/bulkAbsence';
import { computeBulkAbsenceTargetInfo } from '../../lib/bulkAbsenceDates';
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
  const targetInfo = useMemo(
    () => computeBulkAbsenceTargetInfo(startDate, endDate, holidays, records, selectedBeneficiaryId),
    [startDate, endDate, holidays, records, selectedBeneficiaryId]
  );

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
            // 실제 문서 id 를 그대로 쓴다 — 임의의 임시 id 를 쓰면 바로 이어서 되돌릴 때
            // (되돌리기는 id 기준으로 화면에서 뺀다) 그 항목이 화면에 남는다.
            id: absenceRecordId(selectedBeneficiaryId, dateStr, slot),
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
          id: absenceRecordId(selectedBeneficiaryId, dateStr, null),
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
      const { deletedIds, conflicts } = await bulkDeleteAbsenceRecords(
        organizationId, revertBeneficiaryId, dateStrings
      );

      // 로컬 records 에서 **실제로 지워진 id 만** 제거한다. 예전에는 상태(hidden/absent)
      // 기준으로 걸러서, 서버가 보존한 기록까지 화면에서 사라졌다.
      const deletedSet = new Set(deletedIds);
      setRecords(prev => prev.filter(r => !deletedSet.has(r.id)));

      if (conflicts.length > 0) {
        // 그사이 다른 사용자가 실제 활동을 입력한 날이 있다. 보존했다는 사실을 알린다.
        const changed = conflicts.filter(c => c.reason === 'changed');
        const days = [...new Set(changed.map(c => c.date))].sort();
        toast.error(
          `${deletedIds.length}건을 되돌렸습니다. ` +
          (changed.length > 0
            ? `${changed.length}건은 되돌리는 사이에 내용이 바뀌어 그대로 두었습니다(${days.join(', ')}). 해당 날짜를 확인해주세요.`
            : `${conflicts.length}건은 이미 삭제되어 있었습니다.`)
        );
      } else {
        toast.success(`${deletedIds.length}건의 결석 기록이 되돌려졌습니다.`);
      }
      setRevertBeneficiaryId('');
      setRevertStartDate('');
      setRevertEndDate('');
    } catch (err) {
      logger.error('결석 되돌리기 오류:', err);
      // 오프라인은 "재시도하면 풀리는" 실패다 — 성공으로 표시하지 않고 안내 문구를 그대로 띄운다.
      toast.error(err instanceof BulkAbsenceOfflineError ? err.message : '되돌리기 중 오류가 발생했습니다.');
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
    /*
     * 공통 ModalShell 을 쓴다. 예전에는 backdrop·카드 마크업을 직접 그렸는데, 그래서
     * ModalShell 이 모든 모달에 보장하는 것(role=dialog · aria-modal · 열 때 포커스 이동 ·
     * 포커스 트랩 · 닫을 때 복귀)을 하나도 갖지 못했다. 화면 전체를 덮는 투명 '닫기' 버튼이
     * 탭 순서의 첫 정지점이기도 했다 — 스크린리더에는 정체를 알 수 없는 버튼으로 읽힌다.
     * 회귀는 BulkAbsenceModal.a11y.test.tsx 가 고정한다.
     */
    <ModalShell
      isOpen={isOpen}
      /*
       * ⛔ `closeOnEsc` 도 `closeOnBackdrop` 도 **의도적으로 넘기지 않는다.**
       *
       *    이 모달은 **결석 사유를 자유 입력**받는데 초안 보존 장치가 없다. ESC 한 번이나
       *    카드 바깥 빈 곳 클릭 한 번으로 입력이 통째로 날아가고 되돌릴 방법이 없다.
       *    둘 다 "실수로 누르기 쉬운" 경로라 운영 판단으로 편의보다 입력 보호를 택했다.
       *
       *    닫는 경로는 **명시적인 것만** 남긴다 — 헤더의 '닫기'(X) 버튼(탭·단계와 무관하게
       *    항상 있다)과 각 단계의 '취소' 버튼. WCAG 2.1.2(키보드 함정 없음)는 그대로
       *    만족한다: 그 버튼들이 Tab 으로 닿고 포커스 트랩이 그것을 포함해 순환한다.
       *
       *    `onClose` 는 계속 넘긴다 — 지금은 ModalShell 이 쓰지 않지만, 나중에 누군가
       *    `closeOnEsc` 를 켤 때 핸들러가 없어 **조용히 아무 일도 안 하는** 것보다 낫다.
       *
       *    ⚠️ §3.2 체크리스트만 보고 되살리지 말 것 — `BulkAbsenceModal.a11y.test.tsx` 의
       *    "ESC 로는 닫히지 않는다"·"화면 전체를 덮는 backdrop 닫기 버튼이 아예 없다" 가 막는다.
       *    되살리려면 사유 초안 보존을 먼저 붙일 것.
       */
      onClose={onClose}
      maxWidthClass="max-w-lg"
      containerClassName="max-h-[90vh] overflow-y-auto"
      ariaLabelledBy="bulk-absence-title"
    >
        {/* 헤더 */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-surface-200 dark:border-surface-700">
          <h2 id="bulk-absence-title" className="text-lg font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
            <CalendarX2 className="w-5 h-5 text-red-500" />
            연속 결석 등록
          </h2>
          <button
            aria-label="닫기"
            onClick={onClose}
            className="text-surface-500 dark:text-surface-400 hover:text-surface-600 dark:hover:text-surface-300 p-1.5 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 탭 */}
        <div role="tablist" aria-label="결석 처리 방식" className="flex border-b border-surface-200 dark:border-surface-700">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'register'}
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
            type="button"
            role="tab"
            aria-selected={activeTab === 'revert'}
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
                  <label htmlFor="absence-beneficiary" className="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-1.5">
                    이용인 선택
                  </label>
                  <select
                    id="absence-beneficiary"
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
                  <span className="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-1.5">
                    결석 기간
                  </span>
                  <div className="flex items-center gap-2">
                    {/* 두 입력이 한 레이블을 공유하면 음성 입력·스크린리더가 어느 칸인지 지목할 수 없다 */}
                    <input
                      type="date"
                      aria-label="결석 시작일"
                      value={startDate}
                      onChange={e => setStartDate(e.target.value)}
                      className="input flex-1 text-sm py-2.5 px-3 bg-white dark:bg-surface-900 border-surface-300 dark:border-surface-600"
                    />
                    <span className="text-surface-500 dark:text-surface-400 font-medium shrink-0">~</span>
                    <input
                      type="date"
                      aria-label="결석 종료일"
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
                  <label htmlFor="absence-reason" className="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-1.5">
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
                    id="absence-reason"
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
                <label htmlFor="revert-beneficiary" className="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-1.5">
                  되돌릴 이용인
                </label>
                <select
                  id="revert-beneficiary"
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
                <span className="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-1.5">
                  되돌릴 기간
                </span>
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    aria-label="되돌릴 시작일"
                    value={revertStartDate}
                    onChange={e => setRevertStartDate(e.target.value)}
                    className="input flex-1 text-sm py-2.5 px-3 bg-white dark:bg-surface-900 border-surface-300 dark:border-surface-600"
                  />
                  <span className="text-surface-500 dark:text-surface-400 font-medium shrink-0">~</span>
                  <input
                    type="date"
                    aria-label="되돌릴 종료일"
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
    </ModalShell>
  );
}
