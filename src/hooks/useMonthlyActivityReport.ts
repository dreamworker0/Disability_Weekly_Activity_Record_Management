import { useState } from 'react';
import { useMonthlyDataFetch } from './monthlyActivityReport/useMonthlyDataFetch';
import { useMonthlyCalculations } from './monthlyActivityReport/useMonthlyCalculations';
import { useMonthlyDownloads } from './monthlyActivityReport/useMonthlyDownloads';

// Export these for backwards compatibility if anyone imports them from here
export { calculateDurationHours, DEFAULT_TEMPLATE } from './monthlyActivityReport/utils';

export function useMonthlyActivityReport(organizationId?: string) {
  const [currentMonth, setCurrentMonth] = useState(new Date());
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
    vouchers,
    dailyPlanTemplatesData,
    monthlyActivities,
    cityHoursSettings,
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
    vouchers,
    dailyPlanTemplatesData,
    monthlyActivities,
    cityHoursSettings
  });

  const { handlePdfDownload } = useMonthlyDownloads({
    currentMonth,
    selectedClient,
    client,
    assignedStaff,
    reportData
  });

  const handlePrevMonth = () => setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1));
  const handleNextMonth = () => setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1));

  return {
    loading,
    currentMonth,
    handlePrevMonth,
    handleNextMonth,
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
    vouchers,
    dailyPlanTemplatesData,
    monthlyActivities,
    refetch
  };
}
