import React, { useMemo } from 'react';
import { Edit2 } from 'lucide-react';
import type { ActivityRecord } from '../../../../types/activityRecord';
import type { ActivityPlan } from '../../../../types/activityPlan';
import { mergeTimeIntervals, formatTimeIntervals } from '../../../../lib/timeIntervalMerge';

interface Props {
  records: ActivityRecord[];
  plans: ActivityPlan[];
  selectedDate: string;
  selectedClient: string;
  dynamicSlots: string[];
  hiddenSlots: string[];
  getSlotDefaultTime: (slot: string) => { start: string; end: string };
  handleAddOrUpdate: (record: ActivityRecord | undefined, plan: ActivityPlan | undefined, timeSlot: string, field: string, value: string) => void;
}

export function ActivityDailyNoteSection({
  records,
  plans,
  selectedDate,
  selectedClient,
  dynamicSlots,
  hiddenSlots,
  getSlotDefaultTime,
  handleAddOrUpdate
}: Props) {
  const { dailyNoteRecord, dailyNotePlan, initialNote, isExplicitlyCleared, isDefaultNote, hiddenSlotTimesStr } = useMemo(() => {
    const dRecord = records.find(r => r.date === selectedDate && r.timeSlot === '기타' && r.beneficiaryId === selectedClient);
    const dPlan = plans.find(p => p.date === selectedDate && p.timeSlot === '기타' && p.clientId === selectedClient);
    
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
    
    const mergedTimes = mergeTimeIntervals(times);
    const hiddenStr = formatTimeIntervals(mergedTimes);
    
    const savedNote = dRecord?.activityNote ?? dPlan?.note ?? '';
    const explicitlyCleared = dRecord !== undefined && dRecord.activityNote === '';
    
    const defaultNote = savedNote.trim().endsWith("예) 병원방문") || savedNote === `${hiddenStr} 미이용`;
    
    let initNote = savedNote;
    if (explicitlyCleared) {
      initNote = '';
    } else if (!savedNote || defaultNote) {
      initNote = mergedTimes.length > 0 ? `${hiddenStr} 미이용` : '';
    }

    return {
      dailyNoteRecord: dRecord,
      dailyNotePlan: dPlan,
      initialNote: initNote,
      isExplicitlyCleared: explicitlyCleared,
      isDefaultNote: defaultNote,
      hiddenSlotTimesStr: hiddenStr
    };
  }, [records, plans, selectedDate, selectedClient, dynamicSlots, hiddenSlots, getSlotDefaultTime]);

  const placeholderText = "종합 특이사항 또는 결석 사유를 입력하세요.";

  return (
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
        <textarea
          key={`note-${hiddenSlotTimesStr}-${isExplicitlyCleared ? 'cleared' : isDefaultNote ? 'default' : 'custom'}`}
          className="input w-full resize-y min-h-[100px] text-sm leading-relaxed bg-white dark:bg-surface-900 border-amber-200 dark:border-amber-800/50 focus:border-amber-500 focus:ring-amber-500"
          placeholder={placeholderText}
          defaultValue={initialNote}
          onBlur={(e) => {
            const currentValue = e.target.value;
            if (currentValue !== dailyNoteRecord?.activityNote) {
              if (dailyNoteRecord === undefined && currentValue === '' && initialNote === '') {
                return;
              }
              handleAddOrUpdate(dailyNoteRecord, dailyNotePlan, '기타', 'activityNote', currentValue);
            }
          }}
        />
      </div>
    </div>
  );
}

export default React.memo(ActivityDailyNoteSection);
