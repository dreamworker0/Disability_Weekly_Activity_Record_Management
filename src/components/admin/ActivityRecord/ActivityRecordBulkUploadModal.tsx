/**
 * 실제 활동기록 엑셀 일괄 업로드 모달 — **화면만** 담는다.
 *
 * 양식 생성·검증·저장 로직은 `useActivityRecordBulkUpload` 에 있다. 예전에는 한 파일
 * 624줄에 둘이 섞여 있어, 안내 문구 한 줄을 고치려 해도 엑셀 생성 코드를 지나쳐야 했다.
 */
import { lazy, Suspense } from 'react';
import { Download, Loader2 } from 'lucide-react';
import BulkUploadShell, {
  BulkUploadStep,
  BulkUploadStepDivider,
  BulkUploadDateRange,
  BulkUploadDropzone,
  BulkUploadErrorList,
} from '../common/BulkUploadShell';
import { useActivityRecordBulkUpload } from './useActivityRecordBulkUpload';

// 활동계획 화면과 공유하는 '새로운 프로그램 분류 지정' 모달 (분류표 미등록 프로그램 처리)
const ActivityPlanNewProgramModal = lazy(() => import('../ActivityPlan/ActivityPlanNewProgramModal'));

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  organizationId: string;
  userId: string;
}

export default function ActivityRecordBulkUploadModal({
  isOpen,
  onClose,
  onSuccess,
  organizationId,
  userId,
}: Props) {
  const {
    selectedFile, uploadErrors, loading, fileInputRef, handleFileSelect,
    loadingData, generating, beneficiaries,
    excelStartDate, setExcelStartDate,
    excelEndDate, setExcelEndDate,
    excludeWeekends, setExcludeWeekends,
    excludeHolidays, setExcludeHolidays,
    availableGroups, effectiveGroups, allGroupsSelected, nothingSelected,
    includeUnassigned, setIncludeUnassigned,
    toggleSelectAllGroups, toggleGroup,
    resetAndClose, handleDownloadTemplate, handleExcelUpload,
    newProgramModalOpen, setNewProgramModalOpen,
    pendingNewPrograms, setPendingNewPrograms,
    submitCallback, setSubmitCallback,
    handleNewProgramSuccess,
  } = useActivityRecordBulkUpload({ isOpen, onClose, onSuccess, organizationId, userId });

  if (!isOpen) return null;

  return (
    <>
    <BulkUploadShell
      isOpen={isOpen}
      title="실제 활동기록 엑셀 일괄 업로드"
      onClose={resetAndClose}
      onUpload={handleExcelUpload}
      selectedFile={selectedFile}
      loading={loading}
      uploadErrors={uploadErrors}
    >
        {/* Step 1: 반 선택 */}
        <BulkUploadStep number={1} title="반 선택 (선택 사항)">
            <p className="text-sm text-surface-500 dark:text-surface-400">
              양식에 포함할 반을 선택하세요. 반 편성은 월별로 적용되므로, <span className="font-medium text-surface-700 dark:text-surface-300">각 날짜가 속한 달의 반 편성</span>을 기준으로 대상 이용자가 결정됩니다. (기본값: 전체)
            </p>

            <div className="bg-surface-50 dark:bg-surface-800/50 p-3 rounded-lg border border-surface-200 dark:border-surface-700">
              {availableGroups.length === 0 ? (
                <p className="text-sm text-surface-500 dark:text-surface-400">
                  {loadingData ? '반 목록을 불러오는 중...' : '등록된 반이 없습니다. 전체 이용자로 양식이 생성됩니다.'}
                </p>
              ) : (
                <>
                  {/* 전체 선택 */}
                  <label className="flex items-center gap-2 pb-2 mb-2 border-b border-surface-200 dark:border-surface-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allGroupsSelected}
                      onChange={toggleSelectAllGroups}
                      aria-label="반 전체 선택"
                      className="w-4 h-4 rounded border-surface-300 dark:border-surface-600 text-primary-600 focus:ring-primary-500"
                    />
                    <span className="text-sm font-medium text-surface-700 dark:text-surface-300">전체 선택</span>
                  </label>
                  {/* 개별 반 체크박스 */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {availableGroups.map(group => (
                      <label key={group} className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-surface-100 dark:hover:bg-surface-700/50 cursor-pointer transition-colors">
                        <input
                          type="checkbox"
                          checked={effectiveGroups.includes(group)}
                          onChange={() => toggleGroup(group)}
                          aria-label={`${group} 선택`}
                          className="w-4 h-4 rounded border-surface-300 dark:border-surface-600 text-primary-600 focus:ring-primary-500"
                        />
                        <span className="text-sm text-surface-700 dark:text-surface-300">{group}</span>
                      </label>
                    ))}
                  </div>
                  {/* 반 미배정 이용자 포함 여부 */}
                  <label className="flex items-center gap-2 mt-2 pt-2 border-t border-surface-200 dark:border-surface-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeUnassigned}
                      onChange={(e) => setIncludeUnassigned(e.target.checked)}
                      aria-label="반 미배정 이용자 포함"
                      className="w-4 h-4 rounded border-surface-300 dark:border-surface-600 text-primary-600 focus:ring-primary-500"
                    />
                    <span className="text-sm text-surface-700 dark:text-surface-300">
                      반 미배정 이용자 포함
                      <span className="text-xs text-surface-400 dark:text-surface-500"> (그 달 반 편성이 없는 이용자)</span>
                    </span>
                  </label>
                  {nothingSelected && (
                    <p className="mt-2 text-xs text-red-600 dark:text-red-400">반을 1개 이상 선택하거나 미배정 이용자 포함을 켜주세요.</p>
                  )}
                </>
              )}
            </div>
        </BulkUploadStep>

        <BulkUploadStepDivider />

        {/* Step 2: 양식 다운로드 */}
        <BulkUploadStep number={2} title="엑셀 양식 다운로드 (자동 생성)" dimmed={nothingSelected}>
            <p className="text-sm text-surface-500 dark:text-surface-400">
              기간을 지정하면 각 이용자의 <span className="font-medium text-surface-700 dark:text-surface-300">활동계획·하루틀에 맞춘</span> 행이 미리 생성되고, 계획된 프로그램명도 채워집니다. (계획·하루틀이 없는 이용자는 기본 시간대로 생성) 종결 이용자·퇴사 직원도 드롭다운에 포함됩니다.
            </p>

            <div className="bg-surface-50 dark:bg-surface-800/50 p-3 rounded-lg border border-surface-200 dark:border-surface-700 space-y-3">
              <BulkUploadDateRange
                startDate={excelStartDate}
                endDate={excelEndDate}
                onStartDateChange={setExcelStartDate}
                onEndDateChange={setExcelEndDate}
              />
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 cursor-pointer text-sm text-surface-700 dark:text-surface-300">
                  <input type="checkbox" checked={excludeWeekends} onChange={(e) => setExcludeWeekends(e.target.checked)} className="w-4 h-4 rounded border-surface-300 dark:border-surface-600 text-primary-600 focus:ring-primary-500" />
                  주말 제외
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-sm text-surface-700 dark:text-surface-300">
                  <input type="checkbox" checked={excludeHolidays} onChange={(e) => setExcludeHolidays(e.target.checked)} className="w-4 h-4 rounded border-surface-300 dark:border-surface-600 text-primary-600 focus:ring-primary-500" />
                  공휴일 제외
                </label>
              </div>
            </div>

            <button
              onClick={handleDownloadTemplate}
              disabled={loadingData || generating || beneficiaries.length === 0 || nothingSelected}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-700 disabled:bg-surface-300 disabled:dark:bg-surface-700 text-white text-sm font-medium transition-colors shadow-sm"
            >
              {(loadingData || generating) ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              {loadingData ? '정보 불러오는 중...' : generating ? '양식 생성 중...' : '기간 지정 양식 받기'}
            </button>
        </BulkUploadStep>

        <BulkUploadStepDivider />

        {/* Step 3: 안내 */}
        <BulkUploadStep number={3} title="안내 사항">
            <ul className="text-xs text-surface-500 dark:text-surface-400 space-y-1 list-disc pl-4">
              <li>날짜·이용자·시간대는 필수입니다. (누락 행은 무시)</li>
              <li>반을 선택해 받은 양식이라도, 업로드 시에는 <span className="font-medium text-surface-700 dark:text-surface-300">양식에 적힌 이용자 기준</span>으로 등록됩니다. (반 선택은 양식 생성 범위만 제한)</li>
              <li><span className="font-medium text-surface-700 dark:text-surface-300">프로그램·특이사항이 모두 빈 행은 업로드 시 무시</span>되므로 해당 없는 행은 지우지 않아도 됩니다. (무시된 슬롯에는 계획 내용이 그대로 표시됩니다)</li>
              <li>계획에는 있지만 <span className="font-medium text-surface-700 dark:text-surface-300">그 시간대를 진행하지 않았다면 상태를 <code className="bg-surface-100 dark:bg-surface-800 px-1 rounded">미참여</code></span>로 지정하세요. 그 슬롯이 기록지에서 제거되고 활동시간에서도 빠집니다. (늦은 등원·조퇴 등 — 프로그램 칸만 비워도 슬롯은 남습니다)</li>
              <li>상태가 <code className="bg-surface-100 dark:bg-surface-800 px-1 rounded">결석</code>이면 프로그램은 비워도 됩니다. (그 날 하루 전체가 결석 처리)</li>
              <li>이용자/대체인력 이름은 등록된 이름과 정확히 같아야 하며, <span className="text-amber-600 dark:text-amber-400">동명이인이 있으면 해당 행은 차단</span>됩니다.</li>
              <li>같은 날짜·같은 이용자의 기존 기록은 새 내용으로 <span className="font-medium text-surface-700 dark:text-surface-300">교체(덮어쓰기)</span>됩니다.</li>
            </ul>
        </BulkUploadStep>

        <BulkUploadStepDivider />

        {/* Step 4: 업로드 */}
        <BulkUploadStep number={4} title="작성된 엑셀 업로드">
            <BulkUploadDropzone
              selectedFile={selectedFile}
              fileInputRef={fileInputRef}
              onFileSelect={handleFileSelect}
              hasErrors={uploadErrors.length > 0}
            />

            <BulkUploadErrorList errors={uploadErrors} />
        </BulkUploadStep>
    </BulkUploadShell>

    {/* 새로운 프로그램 분류 지정 모달 — 업로드 데이터에 분류표 미등록 프로그램이 있을 때 표시 */}
    <Suspense fallback={null}>
      <ActivityPlanNewProgramModal
        isOpen={newProgramModalOpen}
        onClose={() => setNewProgramModalOpen(false)}
        pendingNewPrograms={pendingNewPrograms}
        setPendingNewPrograms={setPendingNewPrograms}
        submitCallback={submitCallback}
        setSubmitCallback={setSubmitCallback}
        onSuccess={handleNewProgramSuccess}
      />
    </Suspense>
    </>
  );
}
