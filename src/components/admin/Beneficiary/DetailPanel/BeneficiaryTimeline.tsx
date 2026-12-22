import React from 'react';
import type { Beneficiary } from '../../../../types/beneficiary';

interface CityTimelineItem {
  ym: string;
  enabled: boolean;
  cityHours: number | null;
}

interface Props {
  selectedB: Beneficiary;
  cityTimeline: CityTimelineItem[];
  /** 변경 이력 1건 삭제 (적용 연월 기준). 확인 모달은 호출 측에서 띄운다. */
  onDeleteHistory: (appliedYearMonth: string) => void;
}

function BeneficiaryTimeline({ selectedB, cityTimeline, onDeleteHistory }: Props) {
  // 마지막 1건은 지울 수 없다 — 이력이 비면 월 기준 조회가 문서의 현재 값으로 폴백해
  // 과거 달 배정시간·시비가 통째로 바뀐다.
  const canDeleteHistory = (selectedB.history?.length ?? 0) > 1;
  return (
    <>
      {/* 시비 적용 타임라인 (월별 토글 기준, 적용/미적용 전체) */}
      {cityTimeline.length > 0 && (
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
                  <span className="text-[11px] font-medium text-surface-500 dark:text-surface-400">미적용</span>
                )}
              </div>
            ))}
          </div>
          <p className="mt-2 text-[10px] text-surface-500 dark:text-surface-400">※ 반별 매칭 화면에서 월별 활동을 저장한 달의 시비 적용/미적용 내역입니다.</p>
        </div>
      )}

      {/* 변경 이력 타임라인 */}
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
                    <span className="absolute -left-[7px] top-1.5 flex h-3 w-3 items-center justify-center rounded-full bg-primary-500 ring-4 ring-white dark:ring-surface-900 group-hover:scale-110 transition-transform"></span>
                    <div className="flex flex-col gap-1.5 p-3.5 bg-surface-50 dark:bg-surface-800/30 rounded-xl border border-surface-200 dark:border-surface-750 hover:border-primary-400/50 dark:hover:border-primary-500/30 transition-all shadow-sm">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <span className="text-xs font-extrabold text-primary-600 dark:text-primary-400">{h.appliedYearMonth} 적용분부터</span>
                        <span className="flex items-center gap-2">
                          {h.updatedAt && (
                            <span className="text-[10px] text-surface-500 dark:text-surface-400 font-medium">
                              {new Date(h.updatedAt).toLocaleDateString('ko-KR')} 기록
                            </span>
                          )}
                          {canDeleteHistory && (
                            <button
                              type="button"
                              onClick={() => onDeleteHistory(h.appliedYearMonth)}
                              aria-label={`${h.appliedYearMonth} 적용 변경 이력 삭제`}
                              title="이 변경 이력을 삭제합니다"
                              className="text-surface-500 dark:text-surface-400 hover:text-rose-500 dark:hover:text-rose-400 p-1 -m-1 rounded transition-colors"
                            >
                              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor" aria-hidden="true">
                                <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
                              </svg>
                            </button>
                          )}
                        </span>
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
                        {/* 그룹형태는 시비 금액 산정의 단가 키다. 배지에서 빼 두었더니 "시비 44시간"만
                            보이는 이력이 그룹형태 없이 저장된 것을 화면에서 알 수 없었다(2026-06 김보기:
                            시비는 적용됐지만 그룹형태가 없어 통계 시비 표에서 빠졌다). */}
                        {h.cityHours ? (
                          h.cityGroupType ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-orange-50 text-orange-600 dark:bg-orange-900/30 dark:text-orange-400 border border-orange-200/50 dark:border-orange-800/50">
                              그룹형태 {h.cityGroupType}
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-700 dark:bg-amber-900/25 dark:text-amber-400 border border-amber-300/60 dark:border-amber-700/50"
                              title="그룹형태가 없으면 시간당 단가를 정할 수 없어 통계의 시비 정산표에서 제외됩니다"
                            >
                              ⚠ 그룹형태 미지정
                            </span>
                          )
                        ) : null}
                        <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                          isCurrentActive 
                            ? 'bg-emerald-50 text-emerald-600 border-emerald-200/50 dark:bg-emerald-900/20 dark:text-emerald-450 dark:border-emerald-800/30' 
                            : 'bg-rose-50 text-rose-600 border-rose-200/50 dark:bg-rose-900/20 dark:text-rose-450 dark:border-rose-800/30'
                        }`}>
                          {isCurrentActive ? '이용 중' : '종결'}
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
    </>
  );
}

export default React.memo(BeneficiaryTimeline);
