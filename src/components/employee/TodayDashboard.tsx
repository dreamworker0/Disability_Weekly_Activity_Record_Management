import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useTodayDashboard } from '../../hooks/useTodayDashboard';
import { useAuth } from '../../hooks/useAuth';
import { format, addDays, isSameDay, isBefore, startOfDay, isWeekend } from 'date-fns';
import { toast } from '../../lib/notify';
import type { ClassMatching } from '../../types/classMatching';
import type { ActivityRecord } from '../../types/activityRecord';
import { addActivityRecord, updateActivityRecord, deleteActivityRecord } from '../../lib/firestore/activityRecords';
import { terminationErrorMessage } from '../../lib/firestore/terminationGuard';
import ConfirmModal from '../../components/common/ConfirmModal';

import TodayHeader from './TodayDashboard/TodayHeader';
import GroupTabs from './TodayDashboard/GroupTabs';
import BeneficiaryList from './TodayDashboard/BeneficiaryList';
import RecordModal, { ModalState, RecordFormData } from './TodayDashboard/RecordModal';

/**
 * 기준일부터 거슬러 올라가며 첫 운영일을 찾는다(최대 14일).
 *
 * 주말에 운영하지 않는 기관에서 일요일에 앱을 열면 아무것도 없는 일요일 화면이 떴다.
 * 활동지원사가 그 시점에 볼 것은 **가장 최근 운영일**(보통 금요일)의 기록이므로 그 날로 연다.
 * 날짜 화살표가 이미 같은 규칙으로 휴무일을 건너뛰므로 판정 기준을 그대로 공유한다.
 */
function lastWorkingDayOnOrBefore(from: Date, isNonWorking: (d: Date) => boolean): Date {
  let candidate = startOfDay(from);
  for (let i = 0; i < 14 && isNonWorking(candidate); i++) {
    candidate = addDays(candidate, -1);
  }
  return candidate;
}

export default function TodayDashboard() {
  const [activeModal, setActiveModal] = useState<ModalState | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<string | null>(() => {
    return localStorage.getItem('employee_selectedGroup') || null;
  });

  useEffect(() => {
    if (selectedGroup) {
      localStorage.setItem('employee_selectedGroup', selectedGroup);
    } else {
      localStorage.removeItem('employee_selectedGroup');
    }
  }, [selectedGroup]);
  // 첫 화면 날짜: 주말이면 즉시 직전 운영일로 연다(공휴일은 아래 useEffect 에서 보정 —
  // 휴일 목록은 조회가 끝나야 알 수 있다). 사용자가 날짜를 고른 뒤에는 절대 자동으로 옮기지 않는다.
  const [selectedDate, setSelectedDate] = useState<Date>(() => lastWorkingDayOnOrBefore(new Date(), isWeekend));
  const [shiftedFromNonWorkingToday, setShiftedFromNonWorkingToday] = useState(() => isWeekend(new Date()));
  const dateTouchedRef = useRef(false);
  const holidayShiftDoneRef = useRef(false);
  const [showCalendar, setShowCalendar] = useState(false);
  const [expandedBenId, setExpandedBenId] = useState<string | null>(null);
  const [calendarMonth, setCalendarMonth] = useState<Date>(new Date());
  const { isLoading, plans, beneficiaries, myMatchings, myGroups, todayRecords, holidays, templates, employees, monthlyActivities, refresh, fetchedDateStr } = useTodayDashboard(selectedDate);
  const { userData } = useAuth();
  const [currentTime, setCurrentTime] = useState(new Date());

  const today = startOfDay(new Date());
  const sevenDaysAgo = addDays(today, -7);
  const isTodayDate = isSameDay(selectedDate, today);
  const isReadOnly = isBefore(startOfDay(selectedDate), sevenDaysAgo);

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  const selectedDateStr = format(selectedDate, 'yyyy-MM-dd');

  /**
   * 휴무일 판정 — 주말 또는 공휴일.
   *
   * 기관 설정(excludeWeekends/scheduleSettings)을 읽지 않고 주말을 항상 휴무로 본다.
   * 날짜 화살표가 예전부터 같은 규칙으로 움직여 왔고, 앱 기본값도 '주말 제외'다
   * (resolveExclusionSettings 의 fallback). 주말에도 운영하는 기관이 생기면 이 함수와
   * 첫 화면 날짜 보정에 기관 설정을 넘겨야 한다 — 그때는 '오늘 보기'로 우회할 수 있다.
   */
  const isNonWorkingDay = useCallback((date: Date): boolean => {
    if (isWeekend(date)) return true;
    const dateStr = format(date, 'yyyy-MM-dd');
    return !!holidays[dateStr];
  }, [holidays]);

  const findNextWorkingDay = useCallback((fromDate: Date, direction: 'prev' | 'next'): Date => {
    const step = direction === 'prev' ? -1 : 1;
    let candidate = addDays(fromDate, step);
    let maxIterations = 14;
    while (maxIterations > 0) {
      if (!isNonWorkingDay(candidate)) return candidate;
      candidate = addDays(candidate, step);
      maxIterations--;
    }
    return candidate;
  }, [isNonWorkingDay]);

  // 공휴일 목록이 도착한 뒤 한 번만 보정한다 — 오늘이 공휴일이면 직전 운영일로 옮긴다.
  // (사용자가 이미 날짜를 골랐으면 건드리지 않는다)
  useEffect(() => {
    if (dateTouchedRef.current || holidayShiftDoneRef.current) return;
    if (Object.keys(holidays).length === 0) return;   // 아직 로드 전
    holidayShiftDoneRef.current = true;
    if (!isNonWorkingDay(selectedDate)) return;
    setSelectedDate(prev => lastWorkingDayOnOrBefore(prev, isNonWorkingDay));
    setShiftedFromNonWorkingToday(true);
  }, [holidays, isNonWorkingDay, selectedDate]);

  const currentMinutes = currentTime.getHours() * 60 + currentTime.getMinutes();

  const [recordData, setRecordData] = useState<RecordFormData>({
    bodyTemp: '36.5',
    supportContent: '',
    notes: '',
    startTime: '',
    endTime: '',
    attendance: 'present',
  });

  const [recordToDelete, setRecordToDelete] = useState<string | null>(null);
  // 현장 모바일 네트워크에서 응답이 느려 저장 버튼을 두 번 누르면 활동기록이 중복 생성된다.
  // 이 기록은 바우처 정산의 근거 데이터라 중복이 정산 오류로 이어진다 → 진행 중 재제출을 막는다.
  const [isSaving, setIsSaving] = useState(false);

  // memo 된 BeneficiaryList 에 넘기는 핸들러 — useCallback 으로 안정화해 불필요한 리렌더 방지
  const handleOpenMatchingModal = useCallback((match: ClassMatching) => {
    setActiveModal({
      mode: 'create',
      source: 'matching',
      beneficiaryId: match.beneficiaryId,
      defaultStartTime: '',
      defaultEndTime: ''
    });
    setRecordData({
      bodyTemp: '36.5',
      supportContent: '',
      notes: '',
      startTime: '',
      endTime: '',
      attendance: 'present',
    });
  }, []);

  const handleOpenEditModal = useCallback((record: ActivityRecord) => {
    setActiveModal({
      mode: 'edit',
      source: 'matching',
      beneficiaryId: record.beneficiaryId,
      recordId: record.id,
      defaultStartTime: record.startTime || '',
      defaultEndTime: record.endTime || '',
      originalStatus: record.status ?? undefined,
    });
    setRecordData({
      bodyTemp: record.bodyTemp || '36.5',
      supportContent: record.supportContent || '',
      notes: record.specialNote || '',
      startTime: record.startTime || '',
      endTime: record.endTime || '',
      attendance: record.status === 'absent' ? 'absent' : 'present',
    });
  }, []);

  const handleSaveRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeModal || !userData?.organizationId || !userData?.id) return;
    if (isSaving) return; // 진행 중 재제출 방지 (중복 기록 생성 차단)

    setIsSaving(true);
    try {
      const ben = beneficiaries[activeModal.beneficiaryId];
      const todayStrFormat = format(selectedDate, 'yyyy-MM-dd');
      
      const isAbsent = recordData.attendance === 'absent';

      // 상태 결정:
      //  - 결석: 항상 'absent'
      //  - 출석 신규: 'pending_review'(관리자 검토 대기)
      //  - 출석 편집 + 기존이 결석: 'pending_review'로 복귀
      //  - 출석 편집(그 외): 기존 상태 유지(status 미포함)
      let statusPayload: { status?: 'absent' | 'pending_review' } = {};
      if (isAbsent) {
        statusPayload = { status: 'absent' };
      } else if (activeModal.mode === 'create' || activeModal.originalStatus === 'absent') {
        statusPayload = { status: 'pending_review' };
      }

      const recordPayload = {
        beneficiaryId: activeModal.beneficiaryId,
        beneficiaryName: ben?.name || '알수없음',
        date: todayStrFormat,
        // 결석이면 등원/하원·활동내용은 비운다(무의미)
        startTime: isAbsent ? '' : recordData.startTime,
        endTime: isAbsent ? '' : recordData.endTime,
        programCategory: '',
        supportContent: isAbsent ? '' : recordData.supportContent,
        bodyTemp: recordData.bodyTemp,
        specialNote: recordData.notes, // 결석 사유도 여기에 저장
        paymentApproved: false,
        paymentModified: false,
        ...statusPayload,
      };

      const successMsg = isAbsent
        ? (activeModal.mode === 'edit' ? '결석 처리가 수정되었습니다.' : '결석으로 등록되었습니다.')
        : (activeModal.mode === 'edit' ? '활동 일지가 수정되었습니다.' : '활동 일지가 등록되었습니다.');

      if (activeModal.mode === 'edit' && activeModal.recordId) {
        await updateActivityRecord(activeModal.recordId, recordPayload);
        toast.success(successMsg);
      } else {
        await addActivityRecord(userData.organizationId, userData.id, recordPayload);
        toast.success(successMsg);
      }
      
      refresh();
      setActiveModal(null);
    } catch (err) {
      // 종결일 차단은 재시도해도 성공하지 않으므로 이유를 그대로 보여준다.
      toast.error(terminationErrorMessage(err) ?? '일지 저장에 실패했습니다.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteRecord = async () => {
    if (!recordToDelete) return;
    try {
      await deleteActivityRecord(recordToDelete);
      toast.success('활동 일지가 삭제되었습니다.');
      refresh();
    } catch {
      toast.error('일지 삭제에 실패했습니다.');
    } finally {
      setRecordToDelete(null);
    }
  };

  // memo 된 BeneficiaryList 에 넘기는 파생 컬렉션 — useMemo 로 참조 안정화 (조기 return 앞에서 계산해 hooks 규칙 준수)
  const filteredPlans = useMemo(
    () => (selectedGroup ? plans.filter(p => p.group === selectedGroup) : plans),
    [plans, selectedGroup]
  );
  const filteredMatchings = useMemo(
    () => (selectedGroup ? myMatchings.filter(m => m.group === selectedGroup) : myMatchings),
    [myMatchings, selectedGroup]
  );
  const matchingsByGroup = useMemo(
    () => filteredMatchings.reduce((acc, m) => {
      if (!acc[m.group]) acc[m.group] = [];
      acc[m.group].push(m);
      return acc;
    }, {} as Record<string, ClassMatching[]>),
    [filteredMatchings]
  );

  const isTransitioning = fetchedDateStr !== selectedDateStr;
  if (isLoading || isTransitioning) {
    return (
      <div className="flex justify-center items-center h-[50vh] animate-fade-in">
        <span className="animate-spin text-primary-500 text-3xl">⏳</span>
      </div>
    );
  }

  /** 사용자가 직접 날짜를 움직이면 자동 보정을 멈추고 안내도 내린다 */
  const pickDate = (date: Date) => {
    dateTouchedRef.current = true;
    setShiftedFromNonWorkingToday(false);
    setSelectedDate(startOfDay(date));
  };
  const handlePrevDay = () => pickDate(findNextWorkingDay(selectedDate, 'prev'));
  const handleNextDay = () => pickDate(findNextWorkingDay(selectedDate, 'next'));
  const handleDateSelect = (date: Date) => {
    pickDate(date);
    setShowCalendar(false);
  };
  /** 휴무일 안내의 '오늘 보기' — 휴무일이라도 그날 기록을 봐야 할 때가 있다 */
  const handleGoToToday = () => pickDate(today);

  return (
    <div className="space-y-8 animate-fade-in pb-20">
      <TodayHeader
        selectedDate={selectedDate}
        onPrevDay={handlePrevDay}
        onNextDay={handleNextDay}
        onDateSelect={handleDateSelect}
        isReadOnly={isReadOnly}
        sevenDaysAgo={sevenDaysAgo}
        today={today}
        showCalendar={showCalendar}
        setShowCalendar={setShowCalendar}
        calendarMonth={calendarMonth}
        setCalendarMonth={setCalendarMonth}
        shiftedFromNonWorkingToday={shiftedFromNonWorkingToday}
        onGoToToday={handleGoToToday}
      />

      <GroupTabs 
        myGroups={myGroups} 
        selectedGroup={selectedGroup} 
        onSelectGroup={setSelectedGroup} 
      />

      <BeneficiaryList
        matchingsByGroup={matchingsByGroup}
        beneficiaries={beneficiaries}
        todayRecords={todayRecords}
        monthlyActivities={monthlyActivities}
        expandedBenId={expandedBenId}
        setExpandedBenId={setExpandedBenId}
        currentUserId={userData?.uid || userData?.id}
        templates={templates}
        filteredPlans={filteredPlans}
        isReadOnly={isReadOnly}
        handleOpenMatchingModal={handleOpenMatchingModal}
        handleOpenEditModal={handleOpenEditModal}
        setRecordToDelete={setRecordToDelete}
        employees={employees}
        isTodayDate={isTodayDate}
        currentMinutes={currentMinutes}
        targetDateStr={selectedDateStr}
      />

      {activeModal && (
        <RecordModal
          activeModal={activeModal}
          onClose={() => setActiveModal(null)}
          onSave={handleSaveRecord}
          isReadOnly={isReadOnly}
          isSaving={isSaving}
          recordData={recordData}
          setRecordData={setRecordData}
          beneficiaryName={beneficiaries[activeModal.beneficiaryId]?.name || '미지정'}
        />
      )}

      <ConfirmModal
        open={!!recordToDelete}
        onCancel={() => setRecordToDelete(null)}
        onConfirm={handleDeleteRecord}
        title="기록 삭제"
        message="이 활동 기록을 삭제하시겠습니까?"
        confirmText="삭제"
        cancelText="취소"
        confirmColor="danger"
      />
    </div>
  );
}
