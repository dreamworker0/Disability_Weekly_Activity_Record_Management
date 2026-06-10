import React, { useMemo } from 'react';
import { Edit2 } from 'lucide-react';
import type { ActivityRecord } from '../../../../types/activityRecord';
import type { ActivityPlan } from '../../../../types/activityPlan';
import type { User as AppUser } from '../../../../types/user';

interface Props {
  records: ActivityRecord[];
  plans: ActivityPlan[];
  selectedDate: string;
  selectedClient: string;
  employees: AppUser[];
  handleSubstituteStaffChange: (record: ActivityRecord | undefined, staffId: string, staffName: string) => void;
}

export function ActivitySubstituteStaffSection({
  records,
  plans,
  selectedDate,
  selectedClient,
  employees,
  handleSubstituteStaffChange
}: Props) {
  const { dailyNoteRecord, dailyNotePlan } = useMemo(() => {
    return {
      dailyNoteRecord: records.find(r => r.date === selectedDate && r.timeSlot === '기타' && r.beneficiaryId === selectedClient),
      dailyNotePlan: plans.find(p => p.date === selectedDate && p.timeSlot === '기타' && p.clientId === selectedClient)
    };
  }, [records, plans, selectedDate, selectedClient]);

  return (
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
      </div>
    </div>
  );
}

export default React.memo(ActivitySubstituteStaffSection);
