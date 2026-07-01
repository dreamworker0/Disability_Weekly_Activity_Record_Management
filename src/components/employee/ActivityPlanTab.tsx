import { useState, useEffect } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { 
  format, addMonths, subMonths, startOfMonth, endOfMonth, 
  startOfWeek, endOfWeek, eachDayOfInterval, isSameMonth, isSameDay, parseISO
} from 'date-fns';
import { ko } from 'date-fns/locale';
import { ChevronLeft, ChevronRight, Plus, X, Calendar as CalendarIcon, Clock, User, FileText, Trash2, Edit2 } from 'lucide-react';
import { getActivityPlansByMonth, addActivityPlan, updateActivityPlan, deleteActivityPlan } from '../../lib/firestore/activityPlans';
import { getBeneficiaries } from '../../lib/firestore/beneficiaries';
import { getCustomHolidays } from '../../lib/firestore';
import { fetchPublicHolidays } from '../../lib/holidayApi';
import { TIME_SLOTS } from '../../types/activityPlan';
import type { ActivityPlan, ActivityPlanFormData, TimeSlot } from '../../types/activityPlan';
import type { Beneficiary } from '../../types/beneficiary';
import { useConfirmStore } from '../../store/useConfirmStore';
import toast from 'react-hot-toast';
import { logger } from '../../lib/logger';

export default function ActivityPlanTab() {
  const { userData } = useAuth();
  const confirm = useConfirmStore(state => state.confirm);

  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [plans, setPlans] = useState<ActivityPlan[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [loading, setLoading] = useState(false);
  const [holidays, setHolidays] = useState<Record<string, string>>({});

  // Modal states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [planType, setPlanType] = useState<'1:1' | 'group'>('1:1');
  const [formData, setFormData] = useState<Partial<ActivityPlanFormData>>({
    date: format(new Date(), 'yyyy-MM-dd'),
    activityType: '신체활동지원',
    startTime: '09:00',
    endTime: '12:00',
    beneficiaryId: '',
    group: '',
    program: '',
    timeSlot: '오전',
  });

  const fetchPlans = async () => {
    if (!userData?.organizationId) return;
    try {
      setLoading(true);
      const yearMonth = format(currentMonth, 'yyyy-MM');
      const data = await getActivityPlansByMonth(userData.organizationId, yearMonth);
      // 로그인한 직원의 계획만 필터링 (필요시 관리자는 전체 조회하게 분기할 수 있음)
      setPlans(data.filter(p => p.staffUid === userData.uid || p.createdBy === userData.uid));

      // 공휴일 목록
      const year = currentMonth.getFullYear();
      const [publicHolidays, customHolidays] = await Promise.all([
        fetchPublicHolidays(year),
        getCustomHolidays(userData.organizationId)
      ]);
      const holidayMap: Record<string, string> = { ...publicHolidays };
      customHolidays.forEach((h) => {
        holidayMap[h.date] = h.name;
      });
      setHolidays(holidayMap);
    } catch (error) {
      logger.error('Error fetching plans:', error);
        toast.error('월간 계획을 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  };

  const fetchBeneficiaries = async () => {
    if (!userData?.organizationId) return;
    try {
      const data = await getBeneficiaries(userData.organizationId);
      // 자신에게 매칭된 당사자만 필터링하거나 전체를 보여줄 수 있음. 
      // 일단 전체 활성 사용자 보여주되, 배정된 사람을 상단에 올리는 방식도 가능. 여기서는 활성 사용자만 필터링.
      setBeneficiaries(data.filter(b => b.isActive));
    } catch (error) {
      logger.error('이용자 목록 로드 실패:', error);
      toast.error('이용자 목록을 불러오지 못했습니다. 잠시 후 다시 시도해주세요.');
    }
  };

  useEffect(() => {
    fetchPlans();
    fetchBeneficiaries();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentMonth, userData?.organizationId, userData?.uid]);

  const handlePrevMonth = () => setCurrentMonth(subMonths(currentMonth, 1));
  const handleNextMonth = () => setCurrentMonth(addMonths(currentMonth, 1));

  // Calendar Days
  const startDay = startOfWeek(startOfMonth(currentMonth), { weekStartsOn: 0 });
  const endDay = endOfWeek(endOfMonth(currentMonth), { weekStartsOn: 0 });
  const days = eachDayOfInterval({ start: startDay, end: endDay });

  const getPlansForDay = (date: Date) => {
    const dateStr = format(date, 'yyyy-MM-dd');
    return plans.filter(p => p.date === dateStr);
  };

  const handleDayClick = (date: Date) => {
    setSelectedDate(date);
    setEditingId(null);
    setPlanType('1:1');
    setFormData({
      date: format(date, 'yyyy-MM-dd'),
      activityType: '신체활동지원',
      startTime: '09:00',
      endTime: '12:00',
      beneficiaryId: beneficiaries.length > 0 ? beneficiaries[0].id : '',
      staffUid: userData?.uid,
      group: '',
      program: '',
      timeSlot: '오전',
    });
    setIsModalOpen(true);
  };

  const handleEditPlan = (e: React.MouseEvent | React.KeyboardEvent, plan: ActivityPlan) => {
    e.stopPropagation();
    setSelectedDate(parseISO(plan.date));
    setEditingId(plan.id);
    setPlanType(plan.group ? 'group' : '1:1');
    setFormData({
      date: plan.date,
      activityType: plan.activityType || '신체활동지원',
      startTime: plan.startTime || '09:00',
      endTime: plan.endTime || '12:00',
      beneficiaryId: plan.beneficiaryId || '',
      staffUid: plan.staffUid || userData?.uid,
      group: plan.group || '',
      program: plan.program || '',
      timeSlot: plan.timeSlot || '오전',
    });
    setIsModalOpen(true);
  };

  const handleDeletePlan = async (e: React.MouseEvent | React.KeyboardEvent, id: string) => {
    e.stopPropagation();
    const ok = await confirm({
      title: '일정 삭제',
      message: '이 일정을 삭제하시겠습니까?',
      confirmText: '삭제',
      confirmColor: 'danger',
    });
    if (ok) {
      try {
        await deleteActivityPlan(id);
        toast.success('일정이 삭제되었습니다.');
        fetchPlans();
      } catch (err) {
        logger.error(err);
        toast.error('삭제에 실패했습니다.');
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.organizationId || !userData?.uid) return;
    if (!formData.beneficiaryId) {
      toast.error('당사자를 선택해주세요.');
      return;
    }

    try {
      const planData = {
        ...formData,
        staffUid: userData.uid, // 항상 자신으로 고정 (직원 기준)
      } as ActivityPlanFormData;

      if (planType === '1:1') {
        delete planData.group;
        delete planData.program;
        delete planData.timeSlot;
      } else {
        delete planData.startTime;
        delete planData.endTime;
        delete planData.activityType;
      }

      if (editingId) {
        await updateActivityPlan(editingId, planData);
        toast.success('일정이 수정되었습니다.');
      } else {
        await addActivityPlan(userData.organizationId, userData.uid, planData);
        toast.success('일정이 등록되었습니다.');
      }
      setIsModalOpen(false);
      fetchPlans();
    } catch (err) {
      logger.error(err);
        toast.error('일정 저장에 실패했습니다.');
    }
  };

  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-xl font-bold text-surface-900 dark:text-surface-50 flex items-center gap-2">
            <CalendarIcon className="w-5 h-5 text-primary-500" />
            월간 활동 계획
          </h2>
          <p className="text-sm text-surface-500 dark:text-surface-400 mt-1">예정된 서비스 일정을 캘린더에서 관리하세요.</p>
        </div>
        
        <div className="flex items-center gap-4 w-full sm:w-auto bg-surface-50 dark:bg-surface-800/50 p-2 rounded-xl justify-between">
          <button aria-label="이전 달" onClick={handlePrevMonth} className="p-2 hover:bg-surface-200 dark:hover:bg-surface-700 rounded-lg transition-colors">
            <ChevronLeft className="w-5 h-5 text-surface-600 dark:text-surface-300" />
          </button>
          <span className="font-bold text-lg text-surface-900 dark:text-surface-50 min-w-[120px] text-center">
            {format(currentMonth, 'yyyy년 M월', { locale: ko })}
          </span>
          <button aria-label="다음 달" onClick={handleNextMonth} className="p-2 hover:bg-surface-200 dark:hover:bg-surface-700 rounded-lg transition-colors">
            <ChevronRight className="w-5 h-5 text-surface-600 dark:text-surface-300" />
          </button>
        </div>
      </div>

      <div className="card overflow-hidden">
        {/* Calendar Header */}
        <div className="grid grid-cols-7 border-b border-surface-100 dark:border-surface-800 bg-surface-50 dark:bg-surface-800/30">
          {WEEKDAYS.map((day, i) => (
            <div key={day} className={`p-3 text-center text-sm font-semibold ${i === 0 ? 'text-red-500' : i === 6 ? 'text-blue-500' : 'text-surface-600 dark:text-surface-400'}`}>
              {day}
            </div>
          ))}
        </div>

        {/* Calendar Grid */}
        <div className="grid grid-cols-7 auto-rows-[minmax(120px,auto)] relative">
          {loading && (
            <div role="status" aria-label="불러오는 중" className="absolute inset-0 bg-white/50 dark:bg-surface-900/50 z-10 flex items-center justify-center backdrop-blur-sm">
              <span className="animate-spin text-primary-500 text-3xl">⏳</span>
            </div>
          )}
          {days.map((day, idx) => {
            const isCurrentMonth = isSameMonth(day, currentMonth);
            const isToday = isSameDay(day, new Date());
            const dayPlans = getPlansForDay(day);
            const dateStr = format(day, 'yyyy-MM-dd');
            const isHoliday = !!holidays[dateStr];

            return (
              <div 
                key={day.toString()} 
                role="button"
                tabIndex={0}
                onClick={() => handleDayClick(day)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleDayClick(day);
                  }
                }}
                className={`
                  min-h-[120px] border-b border-r border-surface-100 dark:border-surface-800 p-2 cursor-pointer transition-colors hover:bg-surface-50 dark:hover:bg-surface-800/50 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary-500
                  ${!isCurrentMonth ? 'bg-surface-50/50 dark:bg-surface-900/50' : 'bg-white dark:bg-surface-900'}
                  ${idx % 7 === 6 ? 'border-r-0' : ''}
                `}
              >
                <div className="flex justify-between items-start mb-1">
                  <span className={`
                    text-sm font-medium w-7 h-7 flex items-center justify-center rounded-full
                    ${isToday ? 'bg-primary-500 text-white shadow-sm' : 
                      isHoliday || idx % 7 === 0 ? 'text-red-500' : 
                      idx % 7 === 6 ? 'text-blue-500' : 
                      'text-surface-700 dark:text-surface-300'
                    }
                    ${!isCurrentMonth && !isToday ? 'opacity-40' : ''}
                  `} title={isHoliday ? holidays[dateStr] : undefined}>
                    {format(day, 'd')}
                  </span>
                </div>

                <div className="space-y-1.5 mt-2">
                  {dayPlans.map(plan => {
                    const ben = beneficiaries.find(b => b.id === plan.beneficiaryId);
                    return (
                      <div 
                        key={plan.id}
                        role="button"
                        tabIndex={0}
                        onClick={(e) => handleEditPlan(e, plan)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleEditPlan(e, plan);
                          }
                        }}
                        className={`text-xs p-1.5 rounded-md border truncate transition-colors flex flex-col gap-0.5 group relative focus:outline-none focus:ring-2 focus:ring-primary-500 ${
                          plan.group 
                            ? 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 border-amber-100 dark:border-amber-800/50 hover:bg-amber-100 dark:hover:bg-amber-800/50'
                            : 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300 border-primary-100 dark:border-primary-800/50 hover:bg-primary-100 dark:hover:bg-primary-800/50'
                        }`}
                        title={plan.group ? `[${plan.timeSlot}] ${ben?.name} - ${plan.group}반 (${plan.program})` : `${plan.startTime}~${plan.endTime} ${ben?.name} - ${plan.activityType}`}
                      >
                        <div className="font-semibold flex justify-between items-center">
                          <span>{plan.group ? plan.timeSlot : plan.startTime}</span>
                          <button
                            aria-label="일정 삭제"
                            onClick={(e) => handleDeletePlan(e, plan.id)}
                            className="opacity-0 group-hover:opacity-100 p-0.5 text-red-500 hover:bg-red-100 dark:hover:bg-red-900/50 rounded absolute right-1 top-1 z-10 bg-white/80 dark:bg-surface-900/80"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                        <div className="truncate opacity-90">{ben?.name || '당사자 미지정'}</div>
                        <div className="truncate text-[10px] opacity-75">{plan.group ? `${plan.group}반 / ${plan.program}` : plan.activityType}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Plan Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-fade-in">
          <div className="bg-white dark:bg-surface-900 rounded-2xl shadow-xl w-full max-w-md overflow-hidden flex flex-col">
            <div className="p-5 border-b border-surface-100 dark:border-surface-800 flex justify-between items-center bg-surface-50/50 dark:bg-surface-800/30">
              <h3 className="text-lg font-bold text-surface-900 dark:text-surface-50 flex items-center gap-2">
                {editingId ? <Edit2 className="w-5 h-5 text-primary-500" /> : <Plus className="w-5 h-5 text-primary-500" />}
                {format(selectedDate, 'M월 d일 (E)', { locale: ko })} 일정 {editingId ? '수정' : '등록'}
              </h3>
              <button aria-label="닫기" onClick={() => setIsModalOpen(false)} className="p-1 text-surface-400 hover:text-surface-600 rounded-lg hover:bg-surface-100 dark:hover:bg-surface-800">
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <form id="plan-form" onSubmit={handleSubmit} className="p-5 space-y-4">
              <div className="flex bg-surface-100 dark:bg-surface-800 p-1 rounded-lg">
                <button
                  type="button"
                  className={`flex-1 py-1.5 text-sm font-medium rounded-md transition-colors ${planType === '1:1' ? 'bg-white dark:bg-surface-700 shadow text-primary-600 dark:text-primary-400' : 'text-surface-500 dark:text-surface-400 hover:text-surface-700 dark:hover:text-surface-300'}`}
                  onClick={() => setPlanType('1:1')}
                >
                  1:1 활동지원
                </button>
                <button
                  type="button"
                  className={`flex-1 py-1.5 text-sm font-medium rounded-md transition-colors ${planType === 'group' ? 'bg-white dark:bg-surface-700 shadow text-amber-600 dark:text-amber-400' : 'text-surface-500 dark:text-surface-400 hover:text-surface-700 dark:hover:text-surface-300'}`}
                  onClick={() => setPlanType('group')}
                >
                  집단 주간활동
                </button>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="plan-beneficiary" className="text-sm font-medium text-surface-700 dark:text-surface-300 flex items-center gap-1">
                  <User className="w-4 h-4" />
                  당사자 선택 *
                </label>
                <select 
                  id="plan-beneficiary"
                  required 
                  className="input w-full bg-white dark:bg-surface-900"
                  value={formData.beneficiaryId || ''}
                  onChange={e => setFormData({...formData, beneficiaryId: e.target.value})}
                >
                  <option value="" disabled>당사자를 선택하세요</option>
                  {beneficiaries.map(b => (
                    <option key={b.id} value={b.id}>{b.name} ({b.disabilityType}장애)</option>
                  ))}
                </select>
              </div>

              {planType === '1:1' ? (
                <>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label htmlFor="plan-start-time" className="text-sm font-medium text-surface-700 dark:text-surface-300 flex items-center gap-1">
                        <Clock className="w-4 h-4" />
                        시작 시간 *
                      </label>
                      <input 
                        id="plan-start-time"
                        type="time" 
                        required 
                        className="input w-full"
                        value={formData.startTime || ''}
                        onChange={e => setFormData({...formData, startTime: e.target.value})}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="plan-end-time" className="text-sm font-medium text-surface-700 dark:text-surface-300 flex items-center gap-1">
                        <Clock className="w-4 h-4" />
                        종료 시간 *
                      </label>
                      <input 
                        id="plan-end-time"
                        type="time" 
                        required 
                        className="input w-full"
                        value={formData.endTime || ''}
                        onChange={e => setFormData({...formData, endTime: e.target.value})}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="plan-activity-type" className="text-sm font-medium text-surface-700 dark:text-surface-300 flex items-center gap-1">
                      <FileText className="w-4 h-4" />
                      활동 유형 *
                    </label>
                    <select 
                      id="plan-activity-type"
                      required 
                      className="input w-full"
                      value={formData.activityType || ''}
                      onChange={e => setFormData({...formData, activityType: e.target.value})}
                    >
                      <option value="신체활동지원">신체활동지원 (목욕, 세면, 식사 등)</option>
                      <option value="가사활동지원">가사활동지원 (청소, 세탁, 취사 등)</option>
                      <option value="사회활동지원">사회활동지원 (등하교, 출퇴근, 외출 동행 등)</option>
                      <option value="기타활동지원">기타활동지원</option>
                    </select>
                  </div>
                </>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <label htmlFor="plan-time-slot" className="text-sm font-medium text-surface-700 dark:text-surface-300 flex items-center gap-1">
                      <Clock className="w-4 h-4" />
                      시간대 *
                    </label>
                    <select 
                      id="plan-time-slot"
                      required 
                      className="input w-full bg-white dark:bg-surface-900"
                      value={formData.timeSlot || ''}
                      onChange={e => setFormData({...formData, timeSlot: e.target.value as TimeSlot})}
                    >
                      {TIME_SLOTS.map(slot => (
                        <option key={slot} value={slot}>{slot}</option>
                      ))}
                    </select>
                  </div>
                  
                  <div className="space-y-1.5">
                    <label htmlFor="plan-group" className="text-sm font-medium text-surface-700 dark:text-surface-300 flex items-center gap-1">
                      <User className="w-4 h-4" />
                      반 이름 *
                    </label>
                    <input 
                      id="plan-group"
                      type="text" 
                      required 
                      placeholder="예: A, 하늘, 햇살 등"
                      className="input w-full"
                      value={formData.group || ''}
                      onChange={e => setFormData({...formData, group: e.target.value})}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="plan-program" className="text-sm font-medium text-surface-700 dark:text-surface-300 flex items-center gap-1">
                      <FileText className="w-4 h-4" />
                      프로그램명 *
                    </label>
                    <input 
                      id="plan-program"
                      type="text" 
                      required 
                      placeholder="예: 미술교실, 딸기따기체험 등"
                      className="input w-full"
                      value={formData.program || ''}
                      onChange={e => setFormData({...formData, program: e.target.value})}
                    />
                  </div>
                </>
              )}
            </form>

            <div className="p-5 border-t border-surface-100 dark:border-surface-800 bg-surface-50 dark:bg-surface-800/30 flex justify-end gap-3">
              <button type="button" onClick={() => setIsModalOpen(false)} className="btn btn-outline">
                취소
              </button>
              <button type="submit" form="plan-form" className="btn btn-primary">
                {editingId ? '수정 내용 저장' : '일정 등록'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
