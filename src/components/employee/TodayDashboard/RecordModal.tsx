import { useId } from 'react';
import { X, Lock } from 'lucide-react';
import ModalShell from '../../common/ModalShell';

export type ModalState = {
  mode: 'create' | 'edit';
  source: 'plan' | 'matching';
  beneficiaryId: string;
  planId?: string;
  recordId?: string;
  defaultStartTime: string;
  defaultEndTime: string;
  /** 편집 진입 시점의 기존 상태. 결석↔출석 전환 시 상태 복귀 판단에 사용. */
  originalStatus?: string;
};

export interface RecordFormData {
  bodyTemp: string;
  supportContent: string;
  notes: string;
  startTime: string;
  endTime: string;
  /** 출결 상태. 'absent'면 등원/하원·활동 대신 결석 사유를 입력한다. */
  attendance: 'present' | 'absent';
}

interface RecordModalProps {
  activeModal: ModalState;
  onClose: () => void;
  onSave: (e: React.FormEvent) => void;
  isReadOnly: boolean;
  /** 저장 진행 중이면 제출 버튼을 잠가 중복 기록 생성을 막는다. */
  isSaving?: boolean;
  recordData: RecordFormData;
  setRecordData: React.Dispatch<React.SetStateAction<RecordFormData>>;
  beneficiaryName: string;
}

export default function RecordModal({
  activeModal,
  onClose,
  onSave,
  isReadOnly,
  isSaving = false,
  recordData,
  setRecordData,
  beneficiaryName,
}: RecordModalProps) {
  // 현재 시각을 'HH:mm'으로 반환 ("지금" 버튼용)
  const nowHHmm = () => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const titleId = useId();
  return (
    /*
     * 공통 ModalShell — role=dialog · aria-modal · 열 때 포커스 이동 · 포커스 트랩 · 닫을 때 복귀.
     * 모바일은 하단 시트(아래 붙음·위쪽만 둥글게·패딩 0), sm 이상은 가운데 카드다. ModalShell 의
     * 기본 `items-center p-4`·`rounded-2xl` 과 같은 속성이라 important(`!`)로 덮어쓴다.
     *
     * ⛔ `closeOnEsc`·`closeOnBackdrop` 을 **의도적으로 넘기지 않는다**(accessibility §3.2 예외).
     *    활동 내용·결석 사유를 자유 입력받는데 초안 보존 장치가 없어 ESC/바깥 클릭 한 번에
     *    입력이 통째로 날아간다. 닫는 경로는 헤더 '닫기'(X)와 '취소' 버튼만 남긴다.
     *    `onClose` 는 계속 넘긴다(나중에 켤 때 조용히 아무 일도 안 하는 것을 막는다).
     */
    <ModalShell
      isOpen
      onClose={onClose}
      zIndexClass="z-[100]"
      maxWidthClass="sm:max-w-2xl"
      backdropClassName="!items-end sm:!items-center !p-0 sm:!p-4"
      containerClassName="max-h-[90vh] !rounded-b-none sm:!rounded-b-2xl animate-slide-up sm:animate-none"
      ariaLabelledBy={titleId}
    >
        <div className="p-5 border-b border-surface-100 dark:border-surface-800 flex justify-between items-center bg-surface-50/50 dark:bg-surface-800/30 shrink-0">
          <div>
            <h3 id={titleId} className="text-lg font-bold text-surface-900 dark:text-surface-50">
              {isReadOnly ? '활동 일지 확인' : activeModal.mode === 'edit' ? '활동 일지 수정' : '활동 일지 작성'}
            </h3>
            <p className="text-sm text-surface-500 dark:text-surface-400 mt-0.5">
              {beneficiaryName} 당사자
            </p>
          </div>
          <button onClick={onClose} aria-label="닫기" className="p-2 text-surface-500 dark:text-surface-400 hover:text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800 rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>
        
        <form id="record-form" onSubmit={onSave} className="flex flex-col flex-1 min-h-0 overflow-hidden">
          <div className="p-5 flex-1 flex flex-col gap-4 overflow-y-auto min-h-0">
            {isReadOnly && (
              <div className="flex items-center gap-2 px-3 py-2 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700/40 rounded-xl text-sm text-amber-700 dark:text-amber-400">
                <Lock className="w-4 h-4 shrink-0" />
                <span>7일 이전 기록은 수정할 수 없습니다.</span>
              </div>
            )}

            {/* 출결 상태 토글 (출석 / 결석) */}
            <div>
              <span id={`${titleId}-attendance`} className="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-1.5">
                출결 상태
              </span>
              <div className="grid grid-cols-2 gap-2 p-1 bg-surface-100 dark:bg-surface-800 rounded-xl" role="group" aria-labelledby={`${titleId}-attendance`}>
                {(['present', 'absent'] as const).map(opt => {
                  const active = recordData.attendance === opt;
                  const isAbsentOpt = opt === 'absent';
                  return (
                    <button
                      key={opt}
                      type="button"
                      disabled={isReadOnly}
                      onClick={() => !isReadOnly && setRecordData({ ...recordData, attendance: opt })}
                      className={`py-2.5 rounded-lg text-sm font-semibold transition-colors ${
                        active
                          ? isAbsentOpt
                            ? 'bg-amber-500 text-white shadow-sm'
                            : 'bg-white dark:bg-surface-900 text-primary-600 dark:text-primary-400 shadow-sm'
                          : 'text-surface-500 dark:text-surface-400 hover:text-surface-700 dark:hover:text-surface-200'
                      } ${isReadOnly ? 'cursor-not-allowed' : ''}`}
                    >
                      {isAbsentOpt ? '결석' : '출석'}
                    </button>
                  );
                })}
              </div>
            </div>

            {recordData.attendance === 'absent' ? (
              /* 결석 사유 (자유 서술) */
              <div className="flex flex-col flex-1 min-h-[200px]">
                <label htmlFor={`${titleId}-absence-reason`} className="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-1.5">
                  결석 사유
                </label>
                <textarea
                  id={`${titleId}-absence-reason`}
                  readOnly={isReadOnly}
                  className={`input w-full flex-1 min-h-[200px] resize-none leading-relaxed p-4 text-base ${
                    isReadOnly
                      ? 'bg-surface-100 dark:bg-surface-800 text-surface-500 dark:text-surface-400 cursor-not-allowed'
                      : 'bg-amber-50/60 dark:bg-amber-900/10'
                  }`}
                  value={recordData.notes}
                  onChange={e => !isReadOnly && setRecordData({ ...recordData, notes: e.target.value })}
                  placeholder={isReadOnly ? '(사유 없음)' : '결석 사유를 자유롭게 입력하세요. (예: 병결 — 감기로 결석, 가정 사정 등)'}
                />
              </div>
            ) : (
              <>
                {/* 등원 / 하원 시간 (모두 선택 — 필요한 것만 입력) */}
                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="flex-1 min-w-0">
                    <label htmlFor={`${titleId}-start-time`} className="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-1.5">
                      🚌 등원 시간 <span className="text-surface-500 dark:text-surface-400 font-normal">(선택)</span>
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        id={`${titleId}-start-time`}
                        type="time"
                        disabled={isReadOnly}
                        className={`input flex-1 min-w-0 ${
                          isReadOnly
                            ? 'bg-surface-100 dark:bg-surface-800 text-surface-500 dark:text-surface-400 cursor-not-allowed'
                            : ''
                        }`}
                        value={recordData.startTime}
                        onChange={e => !isReadOnly && setRecordData({ ...recordData, startTime: e.target.value })}
                      />
                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={() => setRecordData({ ...recordData, startTime: nowHHmm() })}
                          className="shrink-0 px-3 rounded-lg text-sm font-semibold text-primary-600 dark:text-primary-400 bg-primary-50 dark:bg-primary-900/30 hover:bg-primary-100 dark:hover:bg-primary-900/50 transition-colors"
                        >
                          지금
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex-1 min-w-0">
                    <label htmlFor={`${titleId}-end-time`} className="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-1.5">
                      🏠 하원 시간 <span className="text-surface-500 dark:text-surface-400 font-normal">(선택)</span>
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        id={`${titleId}-end-time`}
                        type="time"
                        disabled={isReadOnly}
                        className={`input flex-1 min-w-0 ${
                          isReadOnly
                            ? 'bg-surface-100 dark:bg-surface-800 text-surface-500 dark:text-surface-400 cursor-not-allowed'
                            : ''
                        }`}
                        value={recordData.endTime}
                        onChange={e => !isReadOnly && setRecordData({ ...recordData, endTime: e.target.value })}
                      />
                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={() => setRecordData({ ...recordData, endTime: nowHHmm() })}
                          className="shrink-0 px-3 rounded-lg text-sm font-semibold text-primary-600 dark:text-primary-400 bg-primary-50 dark:bg-primary-900/30 hover:bg-primary-100 dark:hover:bg-primary-900/50 transition-colors"
                        >
                          지금
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* 활동 내용 및 관찰 기록 */}
                <div className="flex flex-col flex-1 min-h-[200px]">
                  <label htmlFor={`${titleId}-support-content`} className="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-1.5">
                    활동 내용 및 관찰 기록 <span className="text-surface-500 dark:text-surface-400 font-normal">(선택)</span>
                  </label>
                  <textarea
                    id={`${titleId}-support-content`}
                    readOnly={isReadOnly}
                    className={`input w-full flex-1 min-h-[200px] resize-none leading-relaxed p-4 text-base ${
                      isReadOnly
                        ? 'bg-surface-100 dark:bg-surface-800 text-surface-500 dark:text-surface-400 cursor-not-allowed'
                        : 'bg-surface-50 dark:bg-surface-800/50'
                    }`}
                    value={recordData.supportContent}
                    onChange={e => !isReadOnly && setRecordData({ ...recordData, supportContent: e.target.value })}
                    placeholder={isReadOnly ? '(기록 없음)' : '당일 활동에 대한 자유로운 의견, 제공한 서비스, 당사자의 건강 및 심리상태 등 다양한 정보를 편하게 남겨주세요.'}
                  />
                </div>

                {!isReadOnly && (
                  <p className="text-xs text-surface-500 dark:text-surface-400 -mt-1">
                    ℹ 필요한 항목만 입력하고 저장해도 됩니다. (예: 등원만 먼저 기록 → 나중에 다시 열어 하원·활동 추가)
                  </p>
                )}
              </>
            )}
          </div>

          <div className="p-5 border-t border-surface-100 dark:border-surface-800 flex justify-end gap-3 safe-area-pb shrink-0 bg-white dark:bg-surface-900 mt-auto">
            <button type="button" onClick={onClose} className="btn btn-outline flex-1 sm:flex-none">
              {isReadOnly ? '닫기' : '취소'}
            </button>
            {!isReadOnly && (
              <button
                type="submit"
                className="btn btn-primary flex-1 sm:flex-none"
                disabled={isSaving}
                aria-busy={isSaving}
              >
                {isSaving
                  ? '저장 중…'
                  : recordData.attendance === 'absent'
                    ? (activeModal.mode === 'edit' ? '결석 수정 저장' : '결석 등록 완료')
                    : (activeModal.mode === 'edit' ? '수정 저장' : '일지 등록 완료')}
              </button>
            )}
          </div>
        </form>
    </ModalShell>
  );
}
