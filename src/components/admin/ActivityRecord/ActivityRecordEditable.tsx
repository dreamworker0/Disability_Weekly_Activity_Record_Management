import React, { useMemo } from 'react';
import type { ActivityRecord } from '../../../types/activityRecord';
import type { ActivityPlan } from '../../../types/activityPlan';
import type { Program } from '../../../types/program';
import type { User as AppUser } from '../../../types/user';

import ActivitySlotCard from './Editable/ActivitySlotCard';
import ActivityExtraSlotCard from './Editable/ActivityExtraSlotCard';
import ActivityRestoreSection from './Editable/ActivityRestoreSection';
import ActivityDailyNoteSection from './Editable/ActivityDailyNoteSection';
import ActivitySubstituteStaffSection from './Editable/ActivitySubstituteStaffSection';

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

  // 렌더링에 필요한 아이템들을 수집하고 정렬
  const sortedItems = useMemo(() => {
    const items: { start: string; node: React.ReactNode }[] = [];

    // 템플릿 슬롯 카드
    dynamicSlots.forEach(slot => {
      if (hiddenSlots.includes(slot)) return;

      const record = records.find(r => r.date === selectedDate && r.timeSlot === slot && r.beneficiaryId === selectedClient);
      const plan = plans.find(p => p.date === selectedDate && p.timeSlot === slot && p.clientId === selectedClient);
      const groupPlan = plans.find(p => p.date === selectedDate && p.timeSlot === slot && p.group === clientGroup && !p.clientId);
      const defaultTime = getSlotDefaultTime(slot);

      const displayStartTime = record?.startTime || plan?.startTime || groupPlan?.startTime || defaultTime.start;

      items.push({
        start: displayStartTime,
        node: (
          <ActivitySlotCard
            key={`slot-${slot}`}
            slot={slot}
            record={record}
            plan={plan}
            groupPlan={groupPlan}
            programs={programs}
            editingSlot={editingSlot}
            setEditingSlot={setEditingSlot}
            handleAddOrUpdate={handleAddOrUpdate}
            handleSlotDelete={handleSlotDelete}
            defaultTime={defaultTime}
          />
        )
      });
    });

    // 추가 기록 카드
    const consumed = new Set<string>();
    dynamicSlots.forEach(slot => {
      const rec = records.find(r => r.date === selectedDate && r.timeSlot === slot && r.beneficiaryId === selectedClient);
      if (rec?.id) consumed.add(rec.id);
    });

    records
      .filter(r => r.date === selectedDate && r.beneficiaryId === selectedClient && r.status !== 'hidden' && r.timeSlot !== '기타' && !!r.id && !consumed.has(r.id))
      .forEach(record => {
        const editKey = `__extra__${record.id}`;
        items.push({
          start: record.startTime || '',
          node: (
            <ActivityExtraSlotCard
              key={editKey}
              record={record}
              programs={programs}
              editingSlot={editingSlot}
              setEditingSlot={setEditingSlot}
              handleAddOrUpdate={handleAddOrUpdate}
              handleSlotDelete={handleSlotDelete}
            />
          )
        });
      });

    items.sort((a, b) => (a.start || '').localeCompare(b.start || ''));
    return items.map(it => it.node);
  }, [
    dynamicSlots, hiddenSlots, records, plans, selectedDate, selectedClient, clientGroup,
    getSlotDefaultTime, programs, editingSlot, setEditingSlot, handleAddOrUpdate, handleSlotDelete
  ]);

  return (
    <div className="space-y-4 animate-fade-in">
      {sortedItems}

      {/* 삭제된 항목 복원 섹션 */}
      <ActivityRestoreSection
        hiddenSlots={hiddenSlots}
        dynamicSlots={dynamicSlots}
        records={records}
        selectedDate={selectedDate}
        selectedClient={selectedClient}
        handleSlotRestore={handleSlotRestore}
      />
      
      {/* 일일 종합 특이사항 (결석/조퇴 등) 섹션 */}
      <ActivityDailyNoteSection
        records={records}
        plans={plans}
        selectedDate={selectedDate}
        selectedClient={selectedClient}
        dynamicSlots={dynamicSlots}
        hiddenSlots={hiddenSlots}
        getSlotDefaultTime={getSlotDefaultTime}
        handleAddOrUpdate={handleAddOrUpdate}
      />
      
      {/* 일일 대체인력 설정 섹션 */}
      <ActivitySubstituteStaffSection
        records={records}
        plans={plans}
        selectedDate={selectedDate}
        selectedClient={selectedClient}
        employees={employees}
        handleSubstituteStaffChange={handleSubstituteStaffChange}
      />
    </div>
  );
}
