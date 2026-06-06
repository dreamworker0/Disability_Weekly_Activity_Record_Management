import { Edit2 } from 'lucide-react';
import type { Dispatch, SetStateAction, FormEvent } from 'react';
import { getBeneficiaryEmoji, FEMALE_EMOJIS, MALE_EMOJIS } from '../../../lib/emojiUtils';
import { getBeneficiaryHoursForMonth } from '../../../lib/beneficiaryUtils';
import { useBeneficiaryMonthlyActivities } from '../../../hooks/useBeneficiaryMonthlyActivities';
import type { Beneficiary, BeneficiaryBasicFormData, BeneficiaryAdditionalFormData } from '../../../types/beneficiary';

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
}

/** 선택된 당사자의 상세 패널(기본정보/추가정보/이력 타임라인). BeneficiaryManager에서 추출. */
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
}: Props) {
  const { monthlyActivities } = useBeneficiaryMonthlyActivities(orgId, selectedBeneficiaryId);
  const selectedB = beneficiaries.find(b => b.id === selectedBeneficiaryId);
  if (!selectedB) return null;

  // 시비 적용 타임라인: 월별 활동 기록이 있는 달 전체를 시간순으로, 적용/미적용 여부와 함께 표시
  const cityTimeline = monthlyActivities
    .filter(m => m.yearMonth)
    .map(m => ({
      ym: m.yearMonth,
      enabled: m.cityHoursEnabled,
      cityHours: getBeneficiaryHoursForMonth(selectedB, m.yearMonth).cityHours,
    }))
    .sort((a, b) => b.ym.localeCompare(a.ym));

  const usedEmojisBasic = new Set(
    beneficiaries
      .filter(b => b.id !== editingBasicId && b.emoji)
      .map(b => b.emoji as string)
  );
  const emojiPoolBasic = (basicFormData.gender === '여' ? FEMALE_EMOJIS : MALE_EMOJIS)
    .filter(em => !usedEmojisBasic.has(em));

  return (
                <div className="glass-card p-6 border-t-4 border-t-primary-500 animate-fade-in shadow-glass-lg max-h-[calc(100vh-8rem)] overflow-y-auto">
                  <div className="flex justify-between items-start mb-6">
                    <h3 className="text-lg font-bold text-surface-900 dark:text-surface-100">당사자 정보</h3>
                    <div className="flex items-center gap-2">
                      <button onClick={() => setSelectedBeneficiaryId(null)} className="text-surface-400 hover:text-surface-600 bg-surface-50 hover:bg-surface-100 dark:bg-surface-800 dark:hover:bg-surface-700 p-1.5 rounded-lg" title="닫기">
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col items-center text-center mb-6">
                      <div className={`w-20 h-20 rounded-full flex items-center justify-center text-4xl mb-3 ${!selectedB.isActive ? 'bg-surface-100 dark:bg-surface-800' : 'bg-primary-50 dark:bg-primary-900/20'}`}>
                          {getBeneficiaryEmoji(selectedB.id, selectedB.gender, selectedB.emoji)}
                      </div>
                      <h4 className="text-lg font-bold text-surface-900 dark:text-surface-100">{selectedB.name}</h4>
                      <div className="flex gap-2 mt-2">
                          {!selectedB.isActive && <span className="badge badge-neutral text-xs">비활성</span>}
                      </div>
                  </div>
                  
                  {/* 상세 정보 구획 */}
                  <div className="space-y-6 border-t border-surface-200 dark:border-surface-700 pt-6 text-sm">
                    {/* 섹션 1: 당사자 기본 정보 */}
                    <div className="space-y-3">
                      <div className="flex justify-between items-center">
                        <h5 className="font-bold text-xs text-primary-600 dark:text-primary-400 uppercase tracking-wider">당사자 기본 정보</h5>
                        {editingBasicId !== selectedB.id && (
                          <button
                            onClick={() => handleEditBasic(selectedB)}
                            className="text-xs font-semibold text-primary-500 hover:text-primary-600 flex items-center gap-1 bg-primary-50 hover:bg-primary-100 dark:bg-primary-900/20 dark:hover:bg-primary-900/30 px-2.5 py-1 rounded-lg transition-colors border border-primary-200/50 dark:border-primary-800/30"
                          >
                            <Edit2 className="w-3 h-3" /> 기본정보 수정
                          </button>
                        )}
                      </div>

                      {editingBasicId === selectedB.id ? (
                        <form onSubmit={handleSaveBasic} className="space-y-4 bg-surface-50 dark:bg-surface-800/50 p-4 rounded-xl border border-surface-200 dark:border-surface-700 animate-fade-in text-left">
                          {/* 이모티콘 선택 */}
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <span id="emoji-group-label-basic" className="text-xs font-medium text-surface-750 dark:text-surface-300">이모티콘</span>
                              {basicFormData.emoji && (
                                <button
                                  type="button"
                                  onClick={() => setBasicFormData({ ...basicFormData, emoji: undefined })}
                                  className="text-xs text-surface-400 hover:text-primary-500 transition-colors font-medium"
                                >
                                  초기화
                                </button>
                              )}
                            </div>
                            <div 
                              role="group" 
                              aria-labelledby="emoji-group-label-basic" 
                              className="grid grid-cols-6 gap-1 p-2 bg-white dark:bg-surface-900 rounded-xl border border-surface-200 dark:border-surface-700 max-h-36 overflow-y-auto shadow-inner"
                            >
                              {emojiPoolBasic.map((em) => (
                                <button
                                  key={em}
                                  type="button"
                                  aria-pressed={basicFormData.emoji === em}
                                  onClick={() => setBasicFormData({ ...basicFormData, emoji: em })}
                                  className={`text-xl p-1 rounded-lg transition-all hover:bg-primary-100 dark:hover:bg-primary-900/30 ${
                                    basicFormData.emoji === em
                                      ? 'bg-primary-100 dark:bg-primary-900/40 ring-2 ring-primary-500 scale-110'
                                      : ''
                                  }`}
                                  title={em}
                                >
                                  {em}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="space-y-3">
                            <div className="grid grid-cols-2 gap-3">
                              <div className="space-y-1">
                                <label htmlFor="basic-name" className="text-xs font-medium text-surface-750 dark:text-surface-300">이름 *</label>
                                <input id="basic-name" required type="text" className="input w-full py-1.5 text-sm bg-white dark:bg-surface-900" value={basicFormData.name} onChange={e => setBasicFormData({...basicFormData, name: e.target.value})} />
                              </div>
                              <div className="space-y-1">
                                <label htmlFor="basic-birthdate" className="text-xs font-medium text-surface-750 dark:text-surface-300">생년월일 *</label>
                                <input id="basic-birthdate" required type="date" className="input w-full py-1.5 text-sm bg-white dark:bg-surface-900" value={basicFormData.birthDate} onChange={e => setBasicFormData({...basicFormData, birthDate: e.target.value})} min="1900-01-01" max={new Date().toISOString().split('T')[0]} />
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                              <div className="space-y-1">
                                <label htmlFor="basic-gender" className="text-xs font-medium text-surface-750 dark:text-surface-300">성별 *</label>
                                <select id="basic-gender" className="input w-full py-1.5 text-sm bg-white dark:bg-surface-900" value={basicFormData.gender} onChange={e => setBasicFormData({...basicFormData, gender: e.target.value as '남'|'여'})}>
                                  <option value="남">남성</option>
                                  <option value="여">여성</option>
                                </select>
                              </div>
                              <div className="space-y-1">
                                <label htmlFor="basic-disability" className="text-xs font-medium text-surface-750 dark:text-surface-300">장애유형 *</label>
                                <select id="basic-disability" className="input w-full py-1.5 text-sm bg-white dark:bg-surface-900" value={basicFormData.disabilityType} onChange={e => setBasicFormData({...basicFormData, disabilityType: e.target.value})}>
                                  <option value="지적">지적장애</option>
                                  <option value="자폐성">자폐성장애</option>
                                  <option value="지체">지체장애</option>
                                  <option value="뇌병변">뇌병변장애</option>
                                  <option value="기타">기타</option>
                                </select>
                              </div>
                            </div>

                            <div className="space-y-1">
                              <label htmlFor="basic-note" className="text-xs font-medium text-surface-750 dark:text-surface-300">특이사항</label>
                              <textarea id="basic-note" className="input w-full min-h-[60px] resize-none py-1.5 text-sm bg-white dark:bg-surface-900" value={basicFormData.note} onChange={e => setBasicFormData({...basicFormData, note: e.target.value})} placeholder="복용 약물, 주의사항 등" />
                            </div>
                          </div>

                          <div className="flex gap-2 pt-2">
                            <button type="button" onClick={handleCancelBasic} className="btn btn-outline flex-1 py-1.5 text-xs">취소</button>
                            <button type="submit" className="btn btn-primary flex-1 py-1.5 text-xs">기본 정보 저장</button>
                          </div>
                        </form>
                      ) : (
                        <div className="grid grid-cols-2 gap-4 bg-surface-50/50 dark:bg-surface-900/30 p-3.5 rounded-xl border border-surface-200/60 dark:border-surface-800/50">
                          <div>
                            <p className="font-semibold text-surface-400 text-xs mb-0.5">생년월일</p>
                            <p className="text-surface-800 dark:text-surface-100 font-medium">{selectedB.birthDate}</p>
                          </div>
                          <div>
                            <p className="font-semibold text-surface-400 text-xs mb-0.5">성별</p>
                            <p className="text-surface-800 dark:text-surface-100 font-medium">{selectedB.gender}</p>
                          </div>
                          <div className="col-span-2">
                            <p className="font-semibold text-surface-400 text-xs mb-0.5">장애유형</p>
                            <p className="text-surface-800 dark:text-surface-100 font-medium">{selectedB.disabilityType}장애</p>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 섹션 2: 현재 당사자 추가 정보 */}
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
                            <p className="font-semibold text-surface-400 text-xs mb-0.5">시비 시간 <span className="font-normal text-surface-400">({currentYM} 기준)</span></p>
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

                    {/* 특이사항 */}
                    {editingBasicId !== selectedB.id && selectedB.note && (
                      <div className="space-y-1.5">
                        <p className="font-semibold text-surface-400 text-xs">특이사항</p>
                        <p className="text-surface-800 dark:text-surface-100 font-medium bg-surface-50/50 dark:bg-surface-900/30 p-3 rounded-xl whitespace-pre-wrap border border-surface-200/60 dark:border-surface-800/50">{selectedB.note}</p>
                      </div>
                    )}

                    {/* 섹션: 시비 적용 타임라인 (월별 토글 기준, 적용/미적용 전체) */}
                    {editingAdditionalId !== selectedB.id && cityTimeline.length > 0 && (
                      <div className="border-t border-surface-200 dark:border-surface-700 pt-6">
                        <h5 className="font-bold text-xs text-orange-600 dark:text-orange-400 uppercase tracking-wider mb-4">시비 적용 타임라인</h5>
                        <div className="flex flex-col gap-2">
                          {cityTimeline.map(m => (
                            <div
                              key={m.ym}
                              className={`flex items-center justify-between px-3 py-2 rounded-lg border ${
                                m.enabled
                                  ? 'bg-orange-50/60 dark:bg-orange-900/15 border-orange-200/50 dark:border-orange-800/40'
                                  : 'bg-surface-50 dark:bg-surface-800/30 border-surface-200/60 dark:border-surface-700/50'
                              }`}
                            >
                              <span className="text-xs font-semibold text-surface-700 dark:text-surface-200">{m.ym}</span>
                              {m.enabled ? (
                                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-orange-600 dark:text-orange-400">
                                  시비 적용
                                  {m.cityHours != null && m.cityHours > 0 && (
                                    <span className="font-semibold">· {m.cityHours}시간/월</span>
                                  )}
                                </span>
                              ) : (
                                <span className="text-[11px] font-medium text-surface-400">미적용</span>
                              )}
                            </div>
                          ))}
                        </div>
                        <p className="mt-2 text-[10px] text-surface-400">※ 반별 매칭 화면에서 월별 활동을 저장한 달의 시비 적용/미적용 내역입니다.</p>
                      </div>
                    )}

                    {/* 섹션 3: 적용 히스토리 타임라인 */}
                    {selectedB.history && selectedB.history.length > 0 && (
                      <div className="border-t border-surface-200 dark:border-surface-700 pt-6">
                        <h5 className="font-bold text-xs text-primary-600 dark:text-primary-400 uppercase tracking-wider mb-4">변경 이력 (적용 히스토리)</h5>
                        <div className="relative border-l-2 border-primary-200 dark:border-primary-800 ml-2 space-y-5">
                          {selectedB.history
                            .slice()
                            .sort((a, b) => b.appliedYearMonth.localeCompare(a.appliedYearMonth))
                            .map((h, i) => {
                              const isCurrentActive = h.isActive;
                              return (
                                <div key={i} className="relative pl-6 group">
                                  {/* 타임라인 점 */}
                                  <span className="absolute -left-[7px] top-1.5 flex h-3 w-3 items-center justify-center rounded-full bg-primary-500 ring-4 ring-white dark:ring-surface-900 group-hover:scale-110 transition-transform"></span>
                                  <div className="flex flex-col gap-1.5 p-3.5 bg-surface-50 dark:bg-surface-800/30 rounded-xl border border-surface-200 dark:border-surface-750 hover:border-primary-400/50 dark:hover:border-primary-500/30 transition-all shadow-sm">
                                    <div className="flex items-center justify-between flex-wrap gap-2">
                                      <span className="text-xs font-extrabold text-primary-600 dark:text-primary-400">{h.appliedYearMonth} 적용분부터</span>
                                      {h.updatedAt && (
                                        <span className="text-[10px] text-surface-400 font-medium">
                                          {new Date(h.updatedAt).toLocaleDateString('ko-KR')} 기록
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1.5 flex-wrap mt-1">
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-primary-50 text-primary-600 dark:bg-primary-900/30 dark:text-primary-400 border border-primary-200/50 dark:border-primary-800/50">
                                        국비 {h.allottedHours}시간
                                      </span>
                                      {h.cityHours ? (
                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-orange-50 text-orange-600 dark:bg-orange-900/30 dark:text-orange-400 border border-orange-200/50 dark:border-orange-800/50">
                                          시비 {h.cityHours}시간
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-50 text-slate-500 dark:bg-surface-800 dark:text-surface-400 border border-slate-200/50 dark:border-surface-700">
                                          시비 미신청
                                        </span>
                                      )}
                                      <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                                        isCurrentActive 
                                          ? 'bg-emerald-50 text-emerald-600 border-emerald-200/50 dark:bg-emerald-900/20 dark:text-emerald-450 dark:border-emerald-800/30' 
                                          : 'bg-rose-50 text-rose-600 border-rose-200/50 dark:bg-rose-900/20 dark:text-rose-450 dark:border-rose-800/30'
                                      }`}>
                                        {isCurrentActive ? '활성' : '비활성'}
                                      </span>
                                    </div>
                                    {h.reason && (
                                      <div className="mt-2 text-[11px] text-surface-500 dark:text-surface-400 bg-white dark:bg-surface-800/40 p-2 rounded-lg border border-surface-150 dark:border-surface-700/50 italic">
                                        사유: {h.reason}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                        </div>
                      </div>
                    )}
                  </div>

                </div>
  );
}
