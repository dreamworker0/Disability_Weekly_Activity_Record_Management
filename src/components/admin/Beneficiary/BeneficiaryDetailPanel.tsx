import React, { useMemo } from 'react';
import type { Dispatch, SetStateAction, FormEvent } from 'react';
import { getBeneficiaryHoursForMonth } from '../../../lib/beneficiaryUtils';
import { useBeneficiaryMonthlyActivities } from '../../../hooks/useBeneficiaryMonthlyActivities';
import type { Beneficiary, BeneficiaryBasicFormData, BeneficiaryAdditionalFormData } from '../../../types/beneficiary';

import BeneficiaryHeader from './DetailPanel/BeneficiaryHeader';
import BeneficiaryBasicInfo from './DetailPanel/BeneficiaryBasicInfo';
import BeneficiaryAdditionalInfo from './DetailPanel/BeneficiaryAdditionalInfo';
import BeneficiaryTimeline from './DetailPanel/BeneficiaryTimeline';

interface Props {
  orgId: string;
  selectedBeneficiaryId: string;
  beneficiaries: Beneficiary[];
  setSelectedBeneficiaryId: (id: string | null) => void;
  editingBasicId: string | null;
  editingAdditionalId: string | null;
  basicFormData: BeneficiaryBasicFormData;
  setBasicFormData: Dispatch<SetStateAction<BeneficiaryBasicFormData>>;
  additionalFormData: BeneficiaryAdditionalFormData;
  setAdditionalFormData: Dispatch<SetStateAction<BeneficiaryAdditionalFormData>>;
  handleEditBasic: (b: Beneficiary) => void;
  handleCancelBasic: () => void;
  handleSaveBasic: (e: FormEvent) => void;
  handleEditAdditional: (b: Beneficiary) => void;
  handleCancelAdditional: () => void;
  handleSaveAdditional: (e: FormEvent) => void;
  cityHoursDefault: number | null;
  cityGroupTypeOptions: string[];
  /** 변경 이력 1건 삭제 (확인 모달 포함) */
  handleDeleteHistory: (b: Beneficiary, appliedYearMonth: string) => void;
}

export default function BeneficiaryDetailPanel({
  orgId,
  selectedBeneficiaryId,
  beneficiaries,
  setSelectedBeneficiaryId,
  editingBasicId,
  editingAdditionalId,
  basicFormData,
  setBasicFormData,
  additionalFormData,
  setAdditionalFormData,
  handleEditBasic,
  handleCancelBasic,
  handleSaveBasic,
  handleEditAdditional,
  handleCancelAdditional,
  handleSaveAdditional,
  cityHoursDefault,
  cityGroupTypeOptions,
  handleDeleteHistory,
}: Props) {
  const { monthlyActivities } = useBeneficiaryMonthlyActivities(orgId, selectedBeneficiaryId);
  const selectedB = useMemo(() => beneficiaries.find(b => b.id === selectedBeneficiaryId), [beneficiaries, selectedBeneficiaryId]);

  const cityTimeline = useMemo(() => {
    if (!selectedB) return [];
    return monthlyActivities
      .filter(m => m.yearMonth)
      .map(m => ({
        ym: m.yearMonth,
        enabled: m.cityHoursEnabled,
        cityHours: getBeneficiaryHoursForMonth(selectedB, m.yearMonth).cityHours,
      }))
      .sort((a, b) => b.ym.localeCompare(a.ym));
  }, [monthlyActivities, selectedB]);
  
  if (!selectedB) return null;

  return (
    <div className="glass-card p-6 border-t-4 border-t-primary-500 animate-fade-in shadow-glass-lg max-h-[calc(100vh-8rem)] overflow-y-auto">
      <div className="flex justify-between items-start mb-6">
        <h3 className="text-lg font-bold text-surface-900 dark:text-surface-100">당사자 정보</h3>
        <div className="flex items-center gap-2">
          <button onClick={() => setSelectedBeneficiaryId(null)} className="text-surface-500 dark:text-surface-400 hover:text-surface-600 bg-surface-50 hover:bg-surface-100 dark:bg-surface-800 dark:hover:bg-surface-700 p-1.5 rounded-lg" title="닫기">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>

      <BeneficiaryHeader selectedB={selectedB} />
      
      {/* 상세 정보 구획 */}
      <div className="space-y-6 border-t border-surface-200 dark:border-surface-700 pt-6 text-sm">
        {/* 섹션 1: 당사자 기본 정보 */}
        <BeneficiaryBasicInfo 
          selectedB={selectedB}
          editingBasicId={editingBasicId}
          basicFormData={basicFormData}
          setBasicFormData={setBasicFormData}
          handleEditBasic={handleEditBasic}
          handleCancelBasic={handleCancelBasic}
          handleSaveBasic={handleSaveBasic}
          beneficiaries={beneficiaries}
        />

        {/* 섹션 2: 현재 당사자 추가 정보 */}
        <BeneficiaryAdditionalInfo 
          selectedB={selectedB}
          editingAdditionalId={editingAdditionalId}
          additionalFormData={additionalFormData}
          setAdditionalFormData={setAdditionalFormData}
          handleEditAdditional={handleEditAdditional}
          handleCancelAdditional={handleCancelAdditional}
          handleSaveAdditional={handleSaveAdditional}
          cityHoursDefault={cityHoursDefault}
          cityGroupTypeOptions={cityGroupTypeOptions}
          monthlyActivities={monthlyActivities}
        />

        {/* 특이사항 */}
        {editingBasicId !== selectedB.id && selectedB.note && (
          <div className="space-y-1.5">
            <p className="font-semibold text-surface-500 dark:text-surface-400 text-xs">특이사항</p>
            <p className="text-surface-800 dark:text-surface-100 font-medium bg-surface-50/50 dark:bg-surface-900/30 p-3 rounded-xl whitespace-pre-wrap border border-surface-200/60 dark:border-surface-800/50">{selectedB.note}</p>
          </div>
        )}

        {/* 섹션 3: 시비 적용 타임라인 & 변경 이력 */}
        {editingAdditionalId !== selectedB.id && (
          <BeneficiaryTimeline
            selectedB={selectedB}
            cityTimeline={cityTimeline}
            onDeleteHistory={ym => handleDeleteHistory(selectedB, ym)}
          />
        )}
      </div>

    </div>
  );
}
