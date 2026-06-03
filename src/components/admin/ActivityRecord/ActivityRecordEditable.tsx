import { CheckCircle2, AlertCircle, Clock, Trash2, Edit3, Plus, Edit2 } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ActivityRecord } from '../../../types/activityRecord';
import type { ActivityPlan } from '../../../types/activityPlan';
import type { Program } from '../../../types/program';
import type { User as AppUser } from '../../../types/user';

interface ActivityRecordEditableProps {
  dynamicSlots: string[];
  hiddenSlots: string[];
  records: ActivityRecord[];
  plans: ActivityPlan[];
  selectedDate: string;
  selectedClient: string;
  clientGroup: string;
  getSlotDefaultTime: (slot: string) => { start: string; end: string };
  programs: Program[];
  editingSlot: string | null;
  setEditingSlot: React.Dispatch<React.SetStateAction<string | null>>;
  handleAddOrUpdate: (record: ActivityRecord | undefined, plan: ActivityPlan | undefined, timeSlot: string, field: string, value: string) => void;
  handleSlotDelete: (slot: string, record: ActivityRecord | undefined) => void;
  handleSlotRestore: (slot: string, record: ActivityRecord | undefined) => void;
  handleSubstituteStaffChange: (record: ActivityRecord | undefined, staffId: string, staffName: string) => void;
  employees: AppUser[];
}

// 자동완성 및 직접 입력을 지원하는 콤보박스 컴포넌트
function ProgramCombobox({
  initialValue,
  programs,
  slot,
  onSave,
  onCancel
}: {
  initialValue: string;
  programs: Program[];
  slot: string;
  onSave: (val: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initialValue || '');

  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-2 animate-fade-in w-full">
      <div className="relative w-full">
        <input
          list={`program-list-${slot}`}
          className="input w-full text-sm py-2 px-3 pr-8 bg-white dark:bg-surface-900 border-primary-300 focus:border-primary-500 shadow-inner"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="프로그램을 직접 입력하거나 선택하세요"
          autoFocus
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onSave(value);
            } else if (e.key === 'Escape') {
              onCancel();
            }
          }}
        />
        {/* 네이티브 드롭다운 화살표(datalist가 있을 때 브라우저가 자동 표시하지만 조금 더 명시적인 힌트를 원할 수 있음) */}
        <datalist id={`program-list-${slot}`}>
          {programs.map(p => (
            <option key={p.id} value={p.subCategory} />
          ))}
        </datalist>
      </div>
      <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-auto">
        <button 
          type="button"
          onClick={() => onSave(value)}
          className="btn btn-primary text-xs px-3 py-2 whitespace-nowrap shadow-sm"
        >
          저장
        </button>
        <button 
          type="button"
          onClick={onCancel}
          className="btn btn-outline text-xs px-3 py-2 whitespace-nowrap"
        >
          취소
        </button>
      </div>
    </div>
  );
}

export function ActivityRecordEditable({
  dynamicSlots,
  hiddenSlots,
  records,
  plans,
  selectedDate,
  selectedClient,
  clientGroup,
  getSlotDefaultTime,
  programs,
  editingSlot,
  setEditingSlot,
  handleAddOrUpdate,
  handleSlotDelete,
  handleSlotRestore,
  handleSubstituteStaffChange,
  employees
}: ActivityRecordEditableProps) {
  return (
    <div className="space-y-4 animate-fade-in">
      {(() => {
        const isValidTime = (t?: string | null) => !!t && t.trim().length > 2 && t.includes(':');
        const items: { start: string; node: ReactNode }[] = [];

        // 템플릿 슬롯 카드
        dynamicSlots.forEach(slot => {
          if (hiddenSlots.includes(slot)) return;

          const record = records.find(r => r.date === selectedDate && r.timeSlot === slot && r.beneficiaryId === selectedClient);
          const plan = plans.find(p => p.date === selectedDate && p.timeSlot === slot && p.clientId === selectedClient);
          const groupPlan = plans.find(p => p.date === selectedDate && p.timeSlot === slot && p.group === clientGroup && !p.clientId);

          const isCompleted = record?.status === 'completed';

          const displayProgram = record?.programCategory || plan?.program || plan?.planTitle || groupPlan?.program || groupPlan?.planTitle;
          const defaultTime = getSlotDefaultTime(slot);
          const displayStartTime = isValidTime(record?.startTime) ? record?.startTime : (isValidTime(plan?.startTime) ? plan?.startTime : (isValidTime(groupPlan?.startTime) ? groupPlan?.startTime : defaultTime.start));
          const displayEndTime = isValidTime(record?.endTime) ? record?.endTime : (isValidTime(plan?.endTime) ? plan?.endTime : (isValidTime(groupPlan?.endTime) ? groupPlan?.endTime : defaultTime.end));

          items.push({ start: displayStartTime || '', node: (
          <div key={slot} className="card bg-white dark:bg-surface-900 shadow-sm border border-surface-200 dark:border-surface-700 rounded-xl overflow-hidden mb-3">
            {/* Header */}
            <div className="bg-surface-50 dark:bg-surface-800 border-b border-surface-200 dark:border-surface-700 px-3 py-2.5 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wider text-primary-700 dark:text-primary-400 bg-primary-100 dark:bg-primary-900/30 px-2.5 py-1 rounded-md shrink-0">
                  <Clock className="w-4 h-4" />
                  {slot}
                </div>
                
                <div className="flex items-center gap-2 shrink-0">
                  {isCompleted ? (
                    <span className="badge bg-emerald-100 text-emerald-700 flex items-center gap-1.5 px-2 py-1 whitespace-nowrap">
                      <CheckCircle2 className="w-3.5 h-3.5" /> 변경완료
                    </span>
                  ) : (
                    <span className="badge bg-amber-100 text-amber-700 flex items-center gap-1.5 px-2 py-1 whitespace-nowrap">
                      <AlertCircle className="w-3.5 h-3.5" /> 미변경
                    </span>
                  )}
                  <button 
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      handleSlotDelete(slot, record);
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 dark:bg-red-900/20 dark:hover:bg-red-900/40 dark:text-red-400 rounded-md transition-colors border border-red-100 dark:border-red-900/30 whitespace-nowrap"
                    title={`${slot} 항목 삭제`}
                  >
                    <Trash2 className="w-3.5 h-3.5" /> 삭제
                  </button>
                </div>
              </div>
              
              <div className="flex items-center gap-1.5 w-full">
                <input 
                  type="time" 
                  className="input text-sm py-1 px-2 w-full max-w-[130px] bg-white dark:bg-surface-900 border-surface-200 dark:border-surface-700 focus:ring-primary-500 focus:border-primary-500 shadow-sm" 
                  value={displayStartTime || ''}
                  onChange={(e) => handleAddOrUpdate(record, plan || groupPlan, slot, 'startTime', e.target.value)}
                />
                <span className="text-surface-400 font-medium shrink-0">~</span>
                <input 
                  type="time" 
                  className="input text-sm py-1 px-2 w-full max-w-[130px] bg-white dark:bg-surface-900 border-surface-200 dark:border-surface-700 focus:ring-primary-500 focus:border-primary-500 shadow-sm" 
                  value={displayEndTime || ''}
                  onChange={(e) => handleAddOrUpdate(record, plan || groupPlan, slot, 'endTime', e.target.value)}
                />
              </div>
            </div>

            {/* Body */}
            <div className="p-3">
              <div className="space-y-2">
                <label className="text-xs font-bold text-surface-500 flex items-center gap-1">
                  진행 프로그램
                  {!isCompleted && <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>}
                </label>
                {editingSlot === slot ? (
                  <ProgramCombobox
                    initialValue={displayProgram || ''}
                    programs={programs}
                    slot={slot}
                    onSave={(val) => {
                      handleAddOrUpdate(record, plan || groupPlan, slot, 'programCategory', val);
                      setEditingSlot(null);
                    }}
                    onCancel={() => setEditingSlot(null)}
                  />
                ) : (
                  <div className="flex items-center justify-between bg-surface-50 dark:bg-surface-800/50 border border-surface-200 dark:border-surface-700 rounded-lg px-3 py-2 transition-colors hover:bg-surface-100 dark:hover:bg-surface-800">
                    <span className={`text-sm ${displayProgram ? 'text-surface-900 dark:text-surface-100 font-medium' : 'text-surface-400'}`}>
                      {displayProgram || '진행된 프로그램이 없습니다.'}
                    </span>
                    <button 
                      onClick={() => setEditingSlot(slot)}
                      className="flex items-center gap-1 text-xs font-medium text-primary-600 hover:text-primary-700 dark:text-primary-400 dark:hover:text-primary-300 px-2 py-1 rounded hover:bg-primary-50 dark:hover:bg-primary-900/20 transition-colors"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> 수정
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
          ) });
        });

        // 추가 기록(삽입/분할 조각) 카드 — 시간순 병합 위해 같은 items 에 push
        const consumed = new Set<string>();
        dynamicSlots.forEach(slot => {
          const rec = records.find(r => r.date === selectedDate && r.timeSlot === slot && r.beneficiaryId === selectedClient);
          if (rec?.id) consumed.add(rec.id);
        });
        records
          .filter(r => r.date === selectedDate && r.beneficiaryId === selectedClient && r.status !== 'hidden' && r.timeSlot !== '기타' && !!r.id && !consumed.has(r.id))
          .forEach(record => {
              const editKey = `__extra__${record.id}`;
              const isCompleted = record.status === 'completed';
              const displayProgram = record.programCategory;
              const label = record.timeSlot || '추가';
              items.push({ start: record.startTime || '', node: (
                <div key={editKey} className="card bg-white dark:bg-surface-900 shadow-sm border border-primary-200 dark:border-primary-800/40 rounded-xl overflow-hidden mb-3">
                  <div className="bg-primary-50/50 dark:bg-primary-900/10 border-b border-primary-100 dark:border-primary-800/30 px-3 py-2.5 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wider text-primary-700 dark:text-primary-400 bg-primary-100 dark:bg-primary-900/30 px-2.5 py-1 rounded-md shrink-0">
                        <Clock className="w-4 h-4" />
                        {label}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {isCompleted ? (
                          <span className="badge bg-emerald-100 text-emerald-700 flex items-center gap-1.5 px-2 py-1 whitespace-nowrap">
                            <CheckCircle2 className="w-3.5 h-3.5" /> 변경완료
                          </span>
                        ) : (
                          <span className="badge bg-amber-100 text-amber-700 flex items-center gap-1.5 px-2 py-1 whitespace-nowrap">
                            <AlertCircle className="w-3.5 h-3.5" /> 미변경
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleSlotDelete(record.timeSlot || '', record); }}
                          className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 dark:bg-red-900/20 dark:hover:bg-red-900/40 dark:text-red-400 rounded-md transition-colors border border-red-100 dark:border-red-900/30 whitespace-nowrap"
                          title="항목 삭제"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> 삭제
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 w-full">
                      <input
                        type="time"
                        className="input text-sm py-1 px-2 w-full max-w-[130px] bg-white dark:bg-surface-900 border-surface-200 dark:border-surface-700 focus:ring-primary-500 focus:border-primary-500 shadow-sm"
                        value={record.startTime || ''}
                        onChange={(e) => handleAddOrUpdate(record, undefined, record.timeSlot || '', 'startTime', e.target.value)}
                      />
                      <span className="text-surface-400 font-medium shrink-0">~</span>
                      <input
                        type="time"
                        className="input text-sm py-1 px-2 w-full max-w-[130px] bg-white dark:bg-surface-900 border-surface-200 dark:border-surface-700 focus:ring-primary-500 focus:border-primary-500 shadow-sm"
                        value={record.endTime || ''}
                        onChange={(e) => handleAddOrUpdate(record, undefined, record.timeSlot || '', 'endTime', e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="p-3">
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-surface-500 flex items-center gap-1">진행 프로그램</label>
                      {editingSlot === editKey ? (
                        <ProgramCombobox
                          initialValue={displayProgram || ''}
                          programs={programs}
                          slot={editKey}
                          onSave={(val) => { handleAddOrUpdate(record, undefined, record.timeSlot || '', 'programCategory', val); setEditingSlot(null); }}
                          onCancel={() => setEditingSlot(null)}
                        />
                      ) : (
                        <div className="flex items-center justify-between bg-surface-50 dark:bg-surface-800/50 border border-surface-200 dark:border-surface-700 rounded-lg px-3 py-2 transition-colors hover:bg-surface-100 dark:hover:bg-surface-800">
                          <span className={`text-sm ${displayProgram ? 'text-surface-900 dark:text-surface-100 font-medium' : 'text-surface-400'}`}>
                            {displayProgram || '진행된 프로그램이 없습니다.'}
                          </span>
                          <button
                            onClick={() => setEditingSlot(editKey)}
                            className="flex items-center gap-1 text-xs font-medium text-primary-600 hover:text-primary-700 dark:text-primary-400 dark:hover:text-primary-300 px-2 py-1 rounded hover:bg-primary-50 dark:hover:bg-primary-900/20 transition-colors"
                          >
                            <Edit3 className="w-3.5 h-3.5" /> 수정
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) });
          });

        items.sort((a, b) => (a.start || '').localeCompare(b.start || ''));
        return items.map(it => it.node);
      })()}

      {/* 삭제된 항목 복원 섹션 */}
      {(() => {
        const hiddenSlotNames = dynamicSlots.filter(s => hiddenSlots.includes(s));
        if (hiddenSlotNames.length === 0) return null;

        return (
          <div className="flex flex-wrap gap-2 mt-4 pt-4 border-t border-surface-200 dark:border-surface-700 border-dashed">
            <span className="text-sm text-surface-500 dark:text-surface-400 flex items-center mr-1">삭제된 항목 복원:</span>
            {hiddenSlotNames.map(slot => {
              const record = records.find(r => r.date === selectedDate && r.timeSlot === slot && r.beneficiaryId === selectedClient && r.status === 'hidden');
              return (
                <button
                  key={`restore-${slot}`}
                  onClick={() => handleSlotRestore(slot, record)}
                  className="btn btn-outline text-xs px-2.5 py-1.5 flex items-center gap-1 hover:bg-surface-100 dark:hover:bg-surface-800"
                  title={`${slot} 복원`}
                >
                  <Plus className="w-3.5 h-3.5" /> {slot}
                </button>
              );
            })}
          </div>
        );
      })()}
      
      {/* 일일 종합 특이사항 (결석/조퇴 등) 섹션 */}
      <div className="card bg-amber-50 dark:bg-amber-900/10 shadow-sm border border-amber-200 dark:border-amber-800/30 rounded-xl overflow-hidden mt-6 mb-3">
        <div className="bg-amber-100/50 dark:bg-amber-900/20 border-b border-amber-200 dark:border-amber-800/30 px-3 py-2.5">
          <h3 className="font-bold text-amber-800 dark:text-amber-300 flex items-center gap-2">
            <Edit2 className="w-4 h-4" /> 일일 종합 특이사항 (결석/조퇴 사유 등)
          </h3>
          <p className="text-xs text-amber-600 dark:text-amber-400/80 mt-1">
            이날 하루의 전반적인 특이사항이나 결석 사유가 있다면 여기에 종합해서 적어주세요. (예: "(결) 14:00~18:00 컨디션 저하")
          </p>
        </div>
        <div className="p-3">
          {(() => {
            const dailyNoteRecord = records.find(r => r.date === selectedDate && r.timeSlot === '기타' && r.beneficiaryId === selectedClient);
            const dailyNotePlan = plans.find(p => p.date === selectedDate && p.timeSlot === '기타' && p.clientId === selectedClient);
            
            const times: {start: string, end: string}[] = [];
            
            dynamicSlots.forEach(slot => {
              if (slot === '기타') return;
              
              const isHidden = hiddenSlots.includes(slot);
              const record = records.find(r => r.date === selectedDate && r.timeSlot === slot && r.beneficiaryId === selectedClient);
              const plan = plans.find(p => p.date === selectedDate && p.timeSlot === slot && p.clientId === selectedClient);
              const defaultTime = getSlotDefaultTime(slot);
              
              const planStart = (plan?.startTime?.includes(':') ? plan.startTime as string : defaultTime.start);
              const planEnd = (plan?.endTime?.includes(':') ? plan.endTime as string : defaultTime.end);
              
              if (isHidden) {
                times.push({ start: planStart, end: planEnd });
              } else {
                const recordStart = (record?.startTime?.includes(':') ? record.startTime as string : planStart);
                const recordEnd = (record?.endTime?.includes(':') ? record.endTime as string : planEnd);
                
                if (recordStart > planStart) {
                   times.push({ start: planStart, end: recordStart });
                }
                if (recordEnd < planEnd) {
                   times.push({ start: recordEnd, end: planEnd });
                }
              }
            });
            
            times.sort((a, b) => a.start.localeCompare(b.start));
            const mergedTimes: {start: string, end: string}[] = [];
            times.forEach(t => {
              if (mergedTimes.length === 0) {
                mergedTimes.push(t);
              } else {
                const last = mergedTimes[mergedTimes.length - 1];
                if (t.start <= last.end) {
                  if (t.end > last.end) last.end = t.end;
                } else {
                  mergedTimes.push(t);
                }
              }
            });

            const hiddenSlotTimesStr = mergedTimes.map(t => `${t.start}~${t.end}`).join(', ');
            const placeholderText = "종합 특이사항 또는 결석 사유를 입력하세요.";
            
            const savedNote = dailyNoteRecord?.activityNote ?? dailyNotePlan?.note ?? '';
            const isExplicitlyCleared = dailyNoteRecord !== undefined && dailyNoteRecord.activityNote === '';
            
            const isDefaultNote = savedNote.trim().endsWith("예) 병원방문") || savedNote === `${hiddenSlotTimesStr} 미이용`;
            
            let initialNote = savedNote;
            if (isExplicitlyCleared) {
              initialNote = '';
            } else if (!savedNote || isDefaultNote) {
              initialNote = mergedTimes.length > 0 ? `${hiddenSlotTimesStr} 미이용` : '';
            }

            return (
              <textarea
                key={`note-${hiddenSlotTimesStr}-${isExplicitlyCleared ? 'cleared' : isDefaultNote ? 'default' : 'custom'}`}
                className="input w-full resize-y min-h-[100px] text-sm leading-relaxed bg-white dark:bg-surface-900 border-amber-200 dark:border-amber-800/50 focus:border-amber-500 focus:ring-amber-500"
                placeholder={placeholderText}
                defaultValue={initialNote}
                onBlur={(e) => {
                  const currentValue = e.target.value;
                  if (currentValue !== dailyNoteRecord?.activityNote) {
                    // 원래 아무 값도 없었고 초기 화면에도 빈 칸이었는데 그냥 나간 경우는 저장 스킵
                    if (dailyNoteRecord === undefined && currentValue === '' && initialNote === '') {
                      return;
                    }
                    handleAddOrUpdate(dailyNoteRecord, dailyNotePlan, '기타', 'activityNote', currentValue);
                  }
                }}
              />
            );
          })()}
        </div>
      </div>
      
      {/* 일일 대체인력 설정 섹션 */}
      <div className="card bg-surface-50 dark:bg-surface-800/50 shadow-sm border border-surface-200 dark:border-surface-700 rounded-xl overflow-hidden mb-3">
        <div className="bg-surface-100/50 dark:bg-surface-700/30 border-b border-surface-200 dark:border-surface-700 px-3 py-2.5">
          <h3 className="font-bold text-surface-800 dark:text-surface-200 flex items-center gap-2">
            <Edit2 className="w-4 h-4" /> 일일 대체인력 설정
          </h3>
          <p className="text-xs text-surface-500 dark:text-surface-400 mt-1">
            이날 담당 직원이 휴가 등으로 인해 변경된 경우 대체인력을 선택해주세요. 대체인력을 선택하면 월별 활동기록지의 서비스 제공자 이름이 변경됩니다.
          </p>
        </div>
        <div className="p-3">
          {(() => {
            const dailyNoteRecord = records.find(r => r.date === selectedDate && r.timeSlot === '기타' && r.beneficiaryId === selectedClient);
            const dailyNotePlan = plans.find(p => p.date === selectedDate && p.timeSlot === '기타' && p.clientId === selectedClient);
            return (
              <select
                className="input w-full text-sm py-2 px-3 bg-white dark:bg-surface-900 border-surface-300 dark:border-surface-600 focus:border-primary-500"
                value={dailyNoteRecord?.substituteStaffId || dailyNotePlan?.substituteStaffUid || ''}
                onChange={(e) => {
                  const staffId = e.target.value;
                  if (!staffId) {
                    handleSubstituteStaffChange(dailyNoteRecord, '', '');
                    return;
                  }
                  const staff = employees.find(emp => emp.id === staffId);
                  if (staff) {
                    handleSubstituteStaffChange(dailyNoteRecord, staff.id, staff.name);
                  }
                }}
              >
                <option value="">대체인력을 선택하지 않음 (기존 담당자 유지)</option>
                {employees.map(emp => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name}
                  </option>
                ))}
              </select>
            );
          })()}
        </div>
      </div>
    </div>
  );
}
