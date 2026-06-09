import { format, parseISO } from 'date-fns';
import { ko } from 'date-fns/locale';
import { X, Edit2, AlertCircle, ChevronLeft, ChevronRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { ActivityPlan } from '../../types/activityPlan';
import type { ActivityRecord } from '../../types/activityRecord';
import type { Beneficiary } from '../../types/beneficiary';
import type { User as AppUser } from '../../types/user';
import type { VoucherPayment } from '../../types/voucherPayment';
import ErrorBoundary from '../common/ErrorBoundary';

import { ActivityRecordReadOnly } from './ActivityRecord/ActivityRecordReadOnly';
import { ActivityRecordEditable } from './ActivityRecord/ActivityRecordEditable';
import { useActivityRecordModal } from '../../hooks/useActivityRecordModal';

interface ActivityRecordModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedDate: string;
  selectedClient: string;
  clientGroup: string;
  plans: ActivityPlan[];
  records: ActivityRecord[];
  setRecords: React.Dispatch<React.SetStateAction<ActivityRecord[]>>;
  beneficiaries: Beneficiary[];
  employees: AppUser[];
  organizationId: string;
  userId: string;
  dailyPlanTemplate?: { id: string; name: string; startTime: string; endTime: string; }[];
  voucherPayments?: VoucherPayment[];
  issueDates?: string[];
  onNavigateDate?: (date: string) => void;
  onNavigatePrevClient?: () => void;
  onNavigateNextClient?: () => void;
  hasPrevClient?: boolean;
  hasNextClient?: boolean;
}

export default function ActivityRecordModal(props: ActivityRecordModalProps) {
  const { isOpen, onClose, selectedDate, selectedClient, clientGroup, plans, records, employees, issueDates, onNavigateDate, onNavigatePrevClient, onNavigateNextClient, hasPrevClient, hasNextClient } = props;
  const modalState = useActivityRecordModal(props);
  const navigate = useNavigate();

  if (!isOpen) {
    return (
      <div className="glass-card p-12 flex flex-col items-center justify-center text-center h-[calc(100vh-8rem)] min-h-[400px] border-dashed border-2 border-surface-200 dark:border-surface-700 bg-surface-50/50 dark:bg-surface-900/20">
        <div className="w-16 h-16 rounded-full bg-surface-100 dark:bg-surface-800 flex items-center justify-center mb-4">
          <Edit2 className="w-8 h-8 text-surface-400 dark:text-surface-500" />
        </div>
        <h3 className="text-lg font-bold text-surface-900 dark:text-surface-100 mb-1">일정 기록 정보</h3>
        <p className="text-surface-500 dark:text-surface-400 text-sm max-w-[250px]">
          왼쪽 달력에서 날짜나 일정을 선택하면<br/>상세 정보가 표시됩니다.
        </p>
      </div>
    );
  }

  const getDayOfWeek = (dateStr: string) => {
    try {
      return format(parseISO(dateStr), 'E', { locale: ko });
    } catch {
      return '';
    }
  };

  const formatMinutes = (m: number) => {
    const h = Math.floor(m / 60);
    const rem = m % 60;
    return `${h > 0 ? h + '시간 ' : ''}${rem > 0 ? rem + '분' : ''}`.trim() || '0분';
  };

  return (
    <ErrorBoundary
      fallback={(error, resetError) => (
        <div className="glass-card p-8 flex flex-col items-center justify-center text-center h-[calc(100vh-8rem)] min-h-[400px]">
          <div className="w-16 h-16 rounded-full bg-red-50 dark:bg-red-900/20 flex items-center justify-center mb-4">
            <AlertCircle className="w-8 h-8 text-red-500" />
          </div>
          <h3 className="text-lg font-bold text-surface-900 dark:text-surface-100 mb-2">기록 정보를 불러오는 중 오류가 발생했습니다.</h3>
          <p className="text-surface-500 dark:text-surface-400 text-sm mb-6 max-w-sm">{error.message}</p>
          <div className="flex gap-2">
            <button onClick={resetError} className="btn btn-primary px-4 py-2 text-sm">다시 시도</button>
            <button onClick={onClose} className="btn px-4 py-2 text-sm bg-surface-100 text-surface-700 hover:bg-surface-200">닫기</button>
          </div>
        </div>
      )}
    >
      <div className="glass-card p-4 sm:p-5 border-t-4 border-t-primary-500 animate-fade-in shadow-glass-lg flex flex-col max-h-[calc(100vh-8rem)] relative">
        <button 
          onClick={onClose} 
          className="absolute top-4 right-4 sm:top-5 sm:right-5 text-surface-400 hover:text-surface-600 bg-surface-50 hover:bg-surface-100 dark:bg-surface-800 dark:hover:bg-surface-700 p-1.5 rounded-lg transition-colors shrink-0 z-10"
        >
          <X className="w-5 h-5" />
        </button>
        {/* 상단 고정 헤더: 제목 및 날짜/바우처 정보 */}
        <div className="flex flex-col gap-3 mb-4 shrink-0">
          <div className={`flex justify-between items-center w-full gap-2 pr-10 sm:pr-12`}>
            <h2 className="text-lg font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2 whitespace-nowrap">
              <Edit2 className="w-5 h-5 text-primary-500 shrink-0" />
              <span>활동 기록 정보</span>
            </h2>
            <div className="flex items-center gap-2 shrink-0">
              {!modalState.isRecordEditing && (
                <button
                  onClick={() => modalState.setIsRecordEditing(true)}
                  className="btn btn-primary text-xs px-3 py-1.5 whitespace-nowrap shrink-0"
                >
                  수정
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-2 text-sm text-surface-500 dark:text-surface-400">
              <div className="flex items-center bg-surface-100 dark:bg-surface-800 rounded-lg border border-surface-200 dark:border-surface-700/50 p-0.5">
                <button 
                  onClick={onNavigatePrevClient} 
                  disabled={!hasPrevClient} 
                  title="이전 이용자" 
                  className="p-1 shrink-0 text-surface-500 hover:text-surface-900 dark:hover:text-surface-100 disabled:opacity-30 transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="shrink-0 font-medium text-surface-700 dark:text-surface-300 px-2">{modalState.selectedClientName}님</span>
                <button 
                  onClick={onNavigateNextClient} 
                  disabled={!hasNextClient} 
                  title="다음 이용자" 
                  className="p-1 shrink-0 text-surface-500 hover:text-surface-900 dark:hover:text-surface-100 disabled:opacity-30 transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <span className="shrink-0 font-medium text-surface-700 dark:text-surface-300">의 {selectedDate}({getDayOfWeek(selectedDate)})</span>
              <div className="flex items-center gap-2">
                <span className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold ${modalState.todayVoucherMinutes > 0 ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300' : 'bg-surface-100 text-surface-500 dark:bg-surface-800 dark:text-surface-400'}`}>
                  {modalState.todayVoucherMinutes > 0 ? `바우처 결제 ${formatMinutes(modalState.todayVoucherMinutes)}` : '바우처 결제 내역 없음'}
                </span>
                {modalState.todayVoucherMinutes === 0 && records.length > 0 && (
                  <button
                    onClick={() => {
                      onClose();
                      navigate('/admin/voucher-verification', {
                        state: {
                          clientName: modalState.selectedClientName,
                          yearMonth: selectedDate.substring(0, 7)
                        }
                      });
                    }}
                    className="inline-flex items-center gap-0.5 text-xs text-primary-600 hover:text-primary-700 dark:text-primary-400 dark:hover:text-primary-300 font-medium underline-offset-2 hover:underline transition-all"
                  >
                    바우처 대조 검수 메뉴로 이동 <ChevronRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            {issueDates && issueDates.length > 0 && (
              <div className="flex items-center bg-surface-100 dark:bg-surface-800 rounded-lg border border-surface-200 dark:border-surface-700/50 p-0.5 w-fit max-w-full overflow-hidden">
                <button
                  onClick={() => {
                    const idx = issueDates.indexOf(selectedDate);
                    if (idx > 0) {
                      onNavigateDate?.(issueDates[idx - 1]);
                    } else if (idx === -1) {
                      const prevDate = [...issueDates].reverse().find(d => d < selectedDate);
                      if (prevDate) onNavigateDate?.(prevDate);
                    }
                  }}
                  disabled={
                    !issueDates.length ||
                    (issueDates.indexOf(selectedDate) <= 0 && !issueDates.some(d => d < selectedDate))
                  }
                  className="p-1 shrink-0 text-surface-500 hover:text-surface-900 dark:hover:text-surface-100 disabled:opacity-30 transition-colors"
                  title="이전 오류 건으로 이동"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-xs font-semibold px-3 text-surface-600 dark:text-surface-300 truncate whitespace-nowrap">
                  {issueDates.indexOf(selectedDate) !== -1
                    ? `${issueDates.indexOf(selectedDate) + 1} / ${issueDates.length}`
                    : (issueDates.length > 0 ? `수정 완료` : `모두 완료`)}
                </span>
                <button
                  onClick={() => {
                    const idx = issueDates.indexOf(selectedDate);
                    if (idx !== -1 && idx < issueDates.length - 1) {
                      onNavigateDate?.(issueDates[idx + 1]);
                    } else if (idx === -1) {
                      const nextDate = issueDates.find(d => d > selectedDate);
                      if (nextDate) onNavigateDate?.(nextDate);
                    }
                  }}
                  disabled={
                    !issueDates.length ||
                    (issueDates.indexOf(selectedDate) !== -1
                      ? issueDates.indexOf(selectedDate) >= issueDates.length - 1
                      : !issueDates.some(d => d > selectedDate))
                  }
                  className="p-1 shrink-0 text-surface-500 hover:text-surface-900 dark:hover:text-surface-100 disabled:opacity-30 transition-colors"
                  title="다음 오류 건으로 이동"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 활동 기록 정보 스크롤 영역 */}
        <div className="flex-1 overflow-y-auto pr-2 sm:pr-4">
          {!modalState.isRecordEditing ? (
            <ActivityRecordReadOnly
              dynamicSlots={modalState.dynamicSlots}
              hiddenSlots={modalState.hiddenSlots}
              records={records}
              plans={plans}
              selectedDate={selectedDate}
              selectedClient={selectedClient}
              clientGroup={clientGroup}
              getSlotDefaultTime={modalState.getSlotDefaultTime}
            />
          ) : (
            <ActivityRecordEditable
              dynamicSlots={modalState.dynamicSlots}
              hiddenSlots={modalState.hiddenSlots}
              records={records}
              plans={plans}
              selectedDate={selectedDate}
              selectedClient={selectedClient}
              clientGroup={clientGroup}
              getSlotDefaultTime={modalState.getSlotDefaultTime}
              programs={modalState.programs}
              editingSlot={modalState.editingSlot}
              setEditingSlot={modalState.setEditingSlot}
              handleAddOrUpdate={modalState.handleAddOrUpdate}
              handleSlotDelete={modalState.handleSlotDelete}
              handleSlotRestore={modalState.handleSlotRestore}
              handleSubstituteStaffChange={modalState.handleSubstituteStaffChange}
              employees={employees}
            />
          )}
        </div>
        
        <div className="pt-6 mt-4 border-t border-surface-200 dark:border-surface-700 flex justify-end gap-3 shrink-0">
          {!modalState.isRecordEditing ? (
            <button onClick={onClose} className="btn btn-primary">
              닫기
            </button>
          ) : (
            <>
              <button onClick={() => modalState.setIsRecordEditing(false)} className="btn btn-outline">
                취소
              </button>
              <button 
                onClick={modalState.handleSaveAll} 
                className="btn btn-primary"
              >
                저장 및 닫기
              </button>
            </>
          )}
        </div>
      </div>
    </ErrorBoundary>
  );
}
