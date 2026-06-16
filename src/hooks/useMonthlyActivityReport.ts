import { useState } from 'react';
import { format } from 'date-fns';
import { useMonthlyDataFetch } from './monthlyActivityReport/useMonthlyDataFetch';
import { useMonthlyCalculations } from './monthlyActivityReport/useMonthlyCalculations';
import { useMonthlyDownloads } from './monthlyActivityReport/useMonthlyDownloads';

// Export these for backwards compatibility if anyone imports them from here
export { calculateDurationHours, DEFAULT_TEMPLATE } from './monthlyActivityReport/utils';

export function useMonthlyActivityReport(organizationId?: string) {
  // currentMonth = 실제로 데이터가 로드된 '적용 월'(페칭·계산·다운로드 기준).
  // selectedMonth = 헤더에서 사용자가 둘러보는 '선택 월'. [조회]를 눌러야 적용 월로 커밋된다.
  // → 월을 ◀/▶/피커로 바꿔도 페칭하지 않고, [조회] 시에만 1회 페칭한다(중간 월 낭비 제거).
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [selectedClient, setSelectedClient] = useState('');
  
  const [editingRecordClient, setEditingRecordClient] = useState<string | null>(null);
  const [editingRecordDate, setEditingRecordDate] = useState<string | null>(null);
  
  const {
    plans,
    records,
    setRecords,
    beneficiaries,
    classMatchings,
    programs,
    employees,
    holidays,
    organization,
    dailyPlanTemplatesData,
    monthlyActivities,
    cityHoursSettings,
    vouchers,
    loading,
    refetch
  } = useMonthlyDataFetch(organizationId, currentMonth);

  const {
    activeClients,
    client,
    assignedStaff,
    assignedStaffName,
    discrepancies,
    reportData
  } = useMonthlyCalculations({
    currentMonth,
    selectedClient,
    plans,
    records,
    beneficiaries,
    classMatchings,
    programs,
    employees,
    holidays,
    organization,
    dailyPlanTemplatesData,
    monthlyActivities,
    cityHoursSettings,
    vouchers
  });

  const { handlePdfDownload } = useMonthlyDownloads({
    currentMonth,
    selectedClient,
    client,
    assignedStaff,
    reportData
  });

  // 월 이동/선택은 '선택 월'만 바꾼다(페칭 미발생). [조회] 시 적용 월로 커밋한다.
  const handlePrevMonth = () => setSelectedMonth(new Date(selectedMonth.getFullYear(), selectedMonth.getMonth() - 1, 1));
  const handleNextMonth = () => setSelectedMonth(new Date(selectedMonth.getFullYear(), selectedMonth.getMonth() + 1, 1));
  const handleSearch = () => setCurrentMonth(selectedMonth);
  const isMonthDirty = format(selectedMonth, 'yyyy-MM') !== format(currentMonth, 'yyyy-MM');

  return {
    loading,
    currentMonth,
    selectedMonth,
    setSelectedMonth,
    handlePrevMonth,
    handleNextMonth,
    handleSearch,
    isMonthDirty,
    setCurrentMonth,
    selectedClient,
    setSelectedClient,
    editingRecordClient,
    setEditingRecordClient,
    editingRecordDate,
    setEditingRecordDate,
    activeClients,
    client,
    assignedStaff,
    assignedStaffName,
    discrepancies,
    reportData,
    handlePdfDownload,
    // dependencies for modal
    classMatchings,
    plans,
    records,
    setRecords,
    beneficiaries,
    employees,
    organization,
    dailyPlanTemplatesData,
    monthlyActivities,
    vouchers,
    refetch
  };
}
