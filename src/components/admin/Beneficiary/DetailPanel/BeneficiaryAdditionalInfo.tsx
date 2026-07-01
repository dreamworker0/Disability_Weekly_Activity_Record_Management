import React from 'react';
import { Edit2 } from 'lucide-react';
import type { Beneficiary, BeneficiaryAdditionalFormData } from '../../../../types/beneficiary';
import type { BeneficiaryMonthlyActivity } from '../../../../types/beneficiaryMonthlyActivity';

interface Props {
  selectedB: Beneficiary;
  editingAdditionalId: string | null;
  additionalFormData: BeneficiaryAdditionalFormData;
  setAdditionalFormData: React.Dispatch<React.SetStateAction<BeneficiaryAdditionalFormData>>;
  handleEditAdditional: (b: Beneficiary) => void;
  handleCancelAdditional: () => void;
  handleSaveAdditional: (e: React.FormEvent) => void;
  cityHoursDefault: number | null;
  cityGroupTypeOptions: string[];
  monthlyActivities: BeneficiaryMonthlyActivity[];
}

function BeneficiaryAdditionalInfo({
  selectedB,
  editingAdditionalId,
  additionalFormData,
  setAdditionalFormData,
  handleEditAdditional,
  handleCancelAdditional,
  handleSaveAdditional,
  cityHoursDefault,
  cityGroupTypeOptions,
  monthlyActivities,
}: Props) {
  return (
    <div className="space-y-3">
      <div className="flex justify-between items-center">
        <h5 className="font-bold text-xs text-primary-600 dark:text-primary-400 uppercase tracking-wider">현재 당사자 추가 정보</h5>
        {editingAdditionalId !== selectedB.id && (
          <button
            onClick={() => handleEditAdditional(selectedB)}
            className="text-xs font-semibold text-primary-500 hover:text-primary-600 flex items-center gap-1 bg-primary-50 hover:bg-primary-100 dark:bg-primary-900/20 dark:hover:bg-primary-900/30 px-2.5 py-1 rounded-lg transition-colors border border-primary-200/50 dark:border-primary-800/30"
          >
            <Edit2 className="w-3 h-3" /> 추가정보 수정
          </button>
        )}
      </div>

      {editingAdditionalId === selectedB.id ? (
        <form onSubmit={handleSaveAdditional} className="space-y-4 bg-surface-50 dark:bg-surface-800/50 p-4 rounded-xl border border-surface-200 dark:border-surface-700 animate-fade-in text-left">
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="additional-hours" className="text-xs font-medium text-surface-750 dark:text-surface-300">월 배정시간(국비) *</label>
                <select id="additional-hours" className="input w-full py-1.5 text-sm bg-white dark:bg-surface-900" value={additionalFormData.allottedHours} onChange={e => setAdditionalFormData({...additionalFormData, allottedHours: Number(e.target.value) as 132|176})}>
                  <option value={132}>132시간</option>
                  <option value={176}>176시간</option>
                </select>
              </div>
              <div className="space-y-1 flex flex-col justify-end">
                {cityHoursDefault != null ? (
                  <label className="flex items-center gap-2 cursor-pointer p-1.5 bg-orange-50/50 dark:bg-orange-900/10 rounded-lg border border-orange-100 dark:border-orange-900/30">
                    <input
                      type="checkbox"
                      checked={additionalFormData.cityHours != null}
                      onChange={e => setAdditionalFormData({
                        ...additionalFormData,
                        cityHours: e.target.checked ? cityHoursDefault : null
                      })}
                      className="w-4 h-4 text-orange-500 rounded border-surface-300"
                    />
                    <span className="text-xs font-semibold text-orange-700 dark:text-orange-400">시비 {cityHoursDefault}h 신청</span>
                  </label>
                ) : (
                  <p className="text-[10px] text-surface-400">시비 기본시간 설정 필요</p>
                )}
              </div>
            </div>

            {/* 시비 신청 시 그룹형태 선택 */}
            {additionalFormData.cityHours != null && (
              <div className="space-y-1 p-2.5 bg-orange-50/40 dark:bg-orange-900/10 rounded-lg border border-orange-100 dark:border-orange-900/30">
                <label htmlFor="additional-grouptype" className="text-xs font-semibold text-orange-700 dark:text-orange-400">시비 그룹 형태 *</label>
                {cityGroupTypeOptions.length > 0 ? (
                  <select
                    id="additional-grouptype"
                    className="input w-full py-1.5 text-sm bg-white dark:bg-surface-900"
                    value={additionalFormData.cityGroupType ?? ''}
                    onChange={e => setAdditionalFormData({ ...additionalFormData, cityGroupType: e.target.value || null })}
                    required
                  >
                    <option value="">그룹 형태 선택</option>
                    {cityGroupTypeOptions.map(label => (
                      <option key={label} value={label}>{label}</option>
                    ))}
                  </select>
                ) : (
                  <p className="text-[11px] text-orange-600 dark:text-orange-400">
                    설정 &gt; 시비 그룹형태 이력을 먼저 등록해주세요.
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="additional-regdate" className="text-xs font-medium text-surface-750 dark:text-surface-300">등록일자 *</label>
                <input id="additional-regdate" required type="date" className="input w-full py-1.5 text-sm bg-white dark:bg-surface-900" value={additionalFormData.registrationDate} onChange={e => setAdditionalFormData({...additionalFormData, registrationDate: e.target.value})} max={new Date().toISOString().split('T')[0]} />
              </div>
              <div className="space-y-1 flex items-center pt-5">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={additionalFormData.isActive} onChange={e => setAdditionalFormData({...additionalFormData, isActive: e.target.checked})} className="w-4 h-4 text-primary-600 rounded border-surface-300" />
                  <span className="text-sm font-medium text-surface-700 dark:text-surface-300 font-semibold">활성 상태</span>
                </label>
              </div>
            </div>

            <div className="p-3.5 bg-primary-50/40 dark:bg-primary-900/10 rounded-xl border border-primary-100 dark:border-primary-900/20 space-y-3 mt-2">
              <span className="text-xs font-bold text-primary-600 dark:text-primary-400">변경 사항 이력 기록</span>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="additional-ym" className="text-xs font-medium text-surface-700 dark:text-surface-300">적용 시작 월 *</label>
                  <input id="additional-ym" required type="month" className="input w-full py-1 text-xs bg-white dark:bg-surface-900" value={additionalFormData.appliedYearMonth} onChange={e => setAdditionalFormData({ ...additionalFormData, appliedYearMonth: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <label htmlFor="additional-reason" className="text-xs font-medium text-surface-700 dark:text-surface-300">변경 사유 *</label>
                  <input id="additional-reason" required placeholder="예: 등급 조정" type="text" className="input w-full py-1 text-xs bg-white dark:bg-surface-900" value={additionalFormData.changeReason} onChange={e => setAdditionalFormData({ ...additionalFormData, changeReason: e.target.value })} />
                </div>
              </div>
            </div>
          </div>

          <div className="flex gap-2 pt-2">
            <button type="button" onClick={handleCancelAdditional} className="btn btn-outline flex-1 py-1.5 text-xs">취소</button>
            <button type="submit" className="btn btn-primary flex-1 py-1.5 text-xs">추가 정보 저장</button>
          </div>
        </form>
      ) : (() => {
        // 이력에서 현재 월 기준 적용 중인 시비 시간 계산
        const now = new Date();
        const currentYM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const sortedHistory = (selectedB.history || [])
          .filter(h => h.appliedYearMonth <= currentYM)
          .sort((a, b) => b.appliedYearMonth.localeCompare(a.appliedYearMonth));
        const currentHistoryCityHours = sortedHistory[0]?.cityHours;
        // 이력 기반 값 우선, 없으면 문서 필드 폴백
        const effectiveCityHours = currentHistoryCityHours ?? selectedB.cityHours;
        const hasCityHours = effectiveCityHours != null && effectiveCityHours > 0;
        const effectiveGroupType = sortedHistory[0]?.cityGroupType ?? selectedB.cityGroupType ?? null;
        // 시비 "값"과 별개로, 이번 달 실제 시비 적용 여부(월별 토글)를 확인
        const currentMonthEnabled =
          monthlyActivities.find(m => m.yearMonth === currentYM)?.cityHoursEnabled ?? false;

        return (
        <div className="grid grid-cols-2 gap-4 bg-surface-50/50 dark:bg-surface-900/30 p-3.5 rounded-xl border border-surface-200/60 dark:border-surface-800/50">
          <div>
            <p className="font-semibold text-surface-400 text-xs mb-0.5">월 배정시간(국비)</p>
            <p className="text-surface-800 dark:text-surface-100 font-medium">{selectedB.allottedHours}시간</p>
          </div>
          <div>
            <p className="font-semibold text-surface-400 text-xs mb-0.5">
              시비 시간 <span className="font-normal text-surface-400">({currentYM} 기준)</span>
              {hasCityHours && effectiveGroupType && (
                <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full bg-orange-50 text-orange-600 dark:bg-orange-900/20 dark:text-orange-400 border border-orange-200/50 dark:border-orange-800/30 align-middle">{effectiveGroupType}</span>
              )}
            </p>
            {!hasCityHours ? (
              <p className="text-surface-800 dark:text-surface-100 font-medium"><span className="text-surface-400">미신청</span></p>
            ) : currentMonthEnabled ? (
              <p className="text-surface-800 dark:text-surface-100 font-medium">
                <span className="text-orange-600 dark:text-orange-400 font-semibold">{effectiveCityHours}시간/월</span>
                <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-900/20 dark:text-emerald-450 border border-emerald-200/50 dark:border-emerald-800/30 align-middle">이번 달 적용</span>
              </p>
            ) : (
              <p className="text-surface-800 dark:text-surface-100 font-medium">
                <span className="text-surface-400">이번 달 미적용</span>
                <span className="ml-1 text-[11px] text-surface-400">(등록값 {effectiveCityHours}시간/월)</span>
              </p>
            )}
          </div>
          <div>
            <p className="font-semibold text-surface-400 text-xs mb-0.5">상태</p>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className={`w-2 h-2 rounded-full ${selectedB.isActive ? 'bg-green-500' : 'bg-surface-450'}`}></span>
              <p className="text-surface-800 dark:text-surface-100 font-medium">
                {selectedB.isActive ? '활성' : '비활성'}
              </p>
            </div>
          </div>
          <div>
            <p className="font-semibold text-surface-400 text-xs mb-0.5">등록일자</p>
            <p className="text-surface-800 dark:text-surface-100 font-medium">{selectedB.registrationDate || <span className="text-orange-500">미설정</span>}</p>
          </div>
        </div>
        );
      })()}
    </div>
  );
}

export default React.memo(BeneficiaryAdditionalInfo);
