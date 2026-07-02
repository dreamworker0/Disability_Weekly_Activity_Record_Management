import { useState, useEffect, useMemo, useCallback } from 'react';
import { useAuth } from './useAuth';
import { getBeneficiaries } from '../lib/firestore/beneficiaries';
import { getOrganizationMembers, getOrganization } from '../lib/firestore';
import { getClassMatchings, saveClassMatchingsAndGroups } from '../lib/firestore/classMatchings';
import { getBeneficiaryMonthlyActivitiesByMonth } from '../lib/firestore/beneficiaryMonthlyActivities';
import { getDailyPlanTemplates } from '../lib/firestore/dailyPlanTemplates';
import { getGroupsForYearMonth } from '../lib/groupHistory';
import { toLocalDateStr } from '../lib/dateUtils';
import type { Beneficiary } from '../types/beneficiary';
import type { DailyPlanTemplate } from '../types/dailyPlanTemplate';
import type { User } from '../types/user';
import type { Organization } from '../types/organization';
import type { ClassMatching } from '../types/classMatching';
import type { BeneficiaryMonthlyActivity } from '../types/beneficiaryMonthlyActivity';
import toast from 'react-hot-toast';
import { logger } from '../lib/logger';

export function useClassMatchingManager() {
  const { userData } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [staffs, setStaffs] = useState<User[]>([]);
  const [groups, setGroups] = useState<string[]>([]);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [groupHistory, setGroupHistory] = useState<{ yearMonth: string; groups: string[] }[]>([]);
  const [matchings, setMatchings] = useState<ClassMatching[]>([]);
  const [savedMatchings, setSavedMatchings] = useState<ClassMatching[]>([]); // 저장된 스냅샷
  const [deletedMatchingIds, setDeletedMatchingIds] = useState<string[]>([]);

  const today = new Date();
  const [selectedYear, setSelectedYear] = useState(today.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(today.getMonth() + 1);
  const yearMonth = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;

  // Group Manager
  const [isGroupManagerOpen, setIsGroupManagerOpen] = useState(false);
  const [localGroups, setLocalGroups] = useState<string[]>([]);

  // 미배정 영역 이용자 검색
  const [unassignedSearch, setUnassignedSearch] = useState('');

  // 당사자 수정 모달
  const [editingBeneficiary, setEditingBeneficiary] = useState<Beneficiary | null>(null);
  const [templates, setTemplates] = useState<DailyPlanTemplate[]>([]);
  const [monthlyActivities, setMonthlyActivities] = useState<BeneficiaryMonthlyActivity[]>([]);

  // 반별 일정 입력 패널
  const [selectedGroupForPlan, setSelectedGroupForPlan] = useState<string | null>(null);
  const todayStr = toLocalDateStr();
  const [planDate, setPlanDate] = useState<string>(todayStr);

  const fetchData = async () => {
    if (!userData?.organizationId) return;
    setLoading(true);
    try {
      const [y, m] = yearMonth.split('-');
      let prevY = parseInt(y);
      let prevM = parseInt(m) - 1;
      if (prevM === 0) { prevY -= 1; prevM = 12; }
      const prevYearMonth = `${prevY}-${String(prevM).padStart(2, '0')}`;

      const [benData, staffData, orgData, matchingData, prevMatchingData, monthlyActs] = await Promise.all([
        getBeneficiaries(userData.organizationId),
        getOrganizationMembers(userData.organizationId),
        getOrganization(userData.organizationId),
        getClassMatchings(userData.organizationId, yearMonth),
        getClassMatchings(userData.organizationId, prevYearMonth),
        getBeneficiaryMonthlyActivitiesByMonth(userData.organizationId, yearMonth),
      ]);

      setBeneficiaries(benData);
      // 칩 이름 해석을 위해 퇴사·비활성·휴직자를 포함한 전체 멤버를 보관한다.
      // (새 담당자로 "배정 가능한" 후보는 아래 assignableStaffs에서 재직자만 추린다)
      setStaffs(staffData.filter(s => s.role !== 'superAdmin') as User[]);
      if (orgData) {
        setOrganization(orgData as Organization);
        setGroups(getGroupsForYearMonth(orgData as Organization, yearMonth));
        setGroupHistory((orgData as Organization).groupHistory || []);
      }
      const tmplData = await getDailyPlanTemplates(userData.organizationId);
      setTemplates(tmplData);
      setMonthlyActivities(monthlyActs);

      const activeBeneficiaries = benData.filter(b => {
        if (!b.isActive) return false;
        if (!b.registrationDate) return true;
        return b.registrationDate.substring(0, 7) <= yearMonth;
      });

      const allMatchings = activeBeneficiaries.map(ben => {
        const existing = matchingData.find(m => m.beneficiaryId === ben.id);
        if (existing) return existing;
        const prev = prevMatchingData.find(m => m.beneficiaryId === ben.id);
        if (prev) return { ...prev, id: `temp-${Date.now()}-${ben.id}-${Math.random().toString(36).substring(2,9)}`, yearMonth, createdAt: toLocalDateStr() } as ClassMatching;
        return { id: `temp-${Date.now()}-${ben.id}-${Math.random().toString(36).substring(2,9)}`, organizationId: userData.organizationId, yearMonth, group: '', beneficiaryId: ben.id, staffId: '', reasonForReducedHours: '', authorName: userData.name || userData.email || '', createdAt: toLocalDateStr() } as ClassMatching;
      });

      const inactiveMatchings = matchingData.filter(m => {
        if (activeBeneficiaries.some(b => b.id === m.beneficiaryId)) return false;
        const ben = benData.find(b => b.id === m.beneficiaryId);
        if (ben && ben.registrationDate && ben.registrationDate.substring(0, 7) > yearMonth) return false;
        return true;
      });

      const finalMatchings = [...allMatchings, ...inactiveMatchings];
      setMatchings(finalMatchings);
      setSavedMatchings(JSON.parse(JSON.stringify(finalMatchings))); // 깊은 복사 스냅샷
      setDeletedMatchingIds([]);
    } catch (error) {
      logger.error('Error in ClassMatching fetchData', error);
      toast.error('데이터를 불러오는데 실패했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { fetchData(); }, [userData?.organizationId, yearMonth]);

  const handleSaveGroups = () => {
    if (!userData?.organizationId) return;

    const newGroups = localGroups.map(g => g.trim()).filter(Boolean);
    const history = [...groupHistory];
    const existingIdx = history.findIndex(h => h.yearMonth === yearMonth);
    const newHistory = [...history];
    
    // 최초 저장 시, 기존 반 설정값을 이전 달력의 이력으로 보존
    if (history.length === 0 && organization?.beneficiaryGroups) {
      const [y, m] = yearMonth.split('-');
      let prevY = parseInt(y);
      let prevM = parseInt(m) - 1;
      if (prevM === 0) { prevY -= 1; prevM = 12; }
      const prevYearMonth = `${prevY}-${String(prevM).padStart(2, '0')}`;
      
      newHistory.push({ yearMonth: prevYearMonth, groups: organization.beneficiaryGroups });
    }

    if (existingIdx >= 0) {
      newHistory[existingIdx] = { yearMonth, groups: newGroups };
    } else {
      newHistory.push({ yearMonth, groups: newGroups });
    }

    // 내림차순 정렬
    newHistory.sort((a, b) => b.yearMonth.localeCompare(a.yearMonth));

    // 삭제된 반에 속한 이용자를 미배정으로 전환 (로컬 상태만)
    const removedGroups = groups.filter(g => !newGroups.includes(g));
    if (removedGroups.length > 0) {
      setMatchings(prev => prev.map(m =>
        removedGroups.includes(m.group) ? { ...m, group: '', staffId: '', staffIds: [] } : m
      ));
    }
    
    setGroups(newGroups);
    setGroupHistory(newHistory);
    setIsGroupManagerOpen(false);
    toast.success('반 목록이 변경되었습니다 (저장 버튼을 누르면 적용됩니다).');
  };

  const handleSaveAll = async () => {
    if (!userData?.organizationId) return;
    setSaving(true);
    try {
      const toSave = matchings.map(m => m.id.startsWith('temp-') ? { ...m, id: '' } : m);
      await saveClassMatchingsAndGroups(
        userData.organizationId,
        toSave,
        deletedMatchingIds,
        groups,
        groupHistory
      );
      toast.success('모든 변경사항이 저장되었습니다.');
      await fetchData(); // fetchData 내부에서 savedMatchings도 갱신됨
    } catch (err) {
      logger.error('Error in handleSaveAll transaction', err);
      toast.error('저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const getGroupStaffIds = (group: string): string[] => {
    const m = matchings.find(m2 => m2.group === group);
    if (!m) return [];
    if (m.staffIds && m.staffIds.length > 0) return m.staffIds;
    if (m.staffId) return [m.staffId];
    return [];
  };

  // 이용자를 특정 반에 배정
  const assignToGroup = (beneficiaryId: string, group: string) => {
    const staffIds = getGroupStaffIds(group);
    const staffId = staffIds[0] || '';
    setMatchings(prev => prev.map(m => m.beneficiaryId === beneficiaryId ? { ...m, group, staffIds, staffId } : m));
  };

  // 이용자를 반에서 제거 (미배정으로)
  const removeFromGroup = (beneficiaryId: string) => {
    setMatchings(prev => prev.map(m => m.beneficiaryId === beneficiaryId ? { ...m, group: '', staffId: '', staffIds: [] } : m));
  };

  // 반의 담당 인력(복수) 변경
  const setGroupStaffs = (group: string, newStaffIds: string[]) => {
    const staffId = newStaffIds[0] || '';
    setMatchings(prev => prev.map(m => m.group === group ? { ...m, staffIds: newStaffIds, staffId } : m));
  };

  // 반의 미등록 담당자명(퇴사자 등) 조회/변경 — 등록 직원이 없을 때 출력 담당자명으로 사용
  const getGroupStaffNameOverride = (group: string): string =>
    matchings.find(m => m.group === group)?.staffNameOverride || '';

  const setGroupStaffNameOverride = (group: string, name: string) => {
    setMatchings(prev => prev.map(m => m.group === group ? { ...m, staffNameOverride: name } : m));
  };

  // 검색 키 입력마다 전체가 재렌더되므로 파생값들은 원본이 바뀔 때만 재계산한다.
  const beneficiaryNameMap = useMemo(() => new Map(beneficiaries.map(b => [b.id, b.name])), [beneficiaries]);
  const getBeneficiaryName = useCallback((id: string) => beneficiaryNameMap.get(id) || id, [beneficiaryNameMap]);

  const prevMonth = () => { if (selectedMonth === 1) { setSelectedYear(y => y - 1); setSelectedMonth(12); } else setSelectedMonth(m => m - 1); };
  const nextMonth = () => { if (selectedMonth === 12) { setSelectedYear(y => y + 1); setSelectedMonth(1); } else setSelectedMonth(m => m + 1); };
  /** input type="month" 에서 직접 'YYYY-MM' 값을 받아 세팅 */
  const setYearMonth = (ym: string) => {
    const [y, m] = ym.split('-');
    setSelectedYear(parseInt(y, 10));
    setSelectedMonth(parseInt(m, 10));
  };

  const unassigned = useMemo(() => matchings.filter(m => !m.group), [matchings]);
  const filteredUnassigned = useMemo(
    () => unassigned.filter(m => getBeneficiaryName(m.beneficiaryId).includes(unassignedSearch)),
    [unassigned, getBeneficiaryName, unassignedSearch]
  );

  // 현재 상태와 저장된 스냅샷 비교 → 미저장 변경 감지
  const isDirty = useMemo(() => {
    if (deletedMatchingIds.length > 0) return true;
    if (matchings.length !== savedMatchings.length) return true;
    const toKey = (m: ClassMatching) => JSON.stringify({
      id: m.id.startsWith('temp-') ? '__new__' : m.id,
      beneficiaryId: m.beneficiaryId,
      group: m.group,
      staffId: m.staffId,
      staffIds: [...(m.staffIds ?? [])].sort(),
      staffNameOverride: m.staffNameOverride ?? '',
    });
    const currentKeys = new Set(matchings.map(toKey));
    const savedKeys = new Set(savedMatchings.map(toKey));
    if (currentKeys.size !== savedKeys.size) return true;
    for (const k of currentKeys) if (!savedKeys.has(k)) return true;
    return false;
  }, [deletedMatchingIds, matchings, savedMatchings]);

  // 새로 배정 가능한 후보 = 재직(active) 직원만. status 미설정 레거시 데이터는 재직으로 간주.
  const assignableStaffs = useMemo(() => staffs.filter(s => (s.status ?? 'active') === 'active'), [staffs]);

  return {
    userData,
    loading,
    saving,
    beneficiaries,
    setBeneficiaries,
    staffs,
    assignableStaffs,
    groups,
    matchings,
    selectedYear,
    selectedMonth,
    yearMonth,
    isGroupManagerOpen,
    setIsGroupManagerOpen,
    localGroups,
    setLocalGroups,
    unassignedSearch,
    setUnassignedSearch,
    editingBeneficiary,
    setEditingBeneficiary,
    templates,
    monthlyActivities,
    selectedGroupForPlan,
    setSelectedGroupForPlan,
    planDate,
    setPlanDate,
    handleSaveGroups,
    handleSaveAll,
    getGroupStaffIds,
    assignToGroup,
    removeFromGroup,
    setGroupStaffs,
    getGroupStaffNameOverride,
    setGroupStaffNameOverride,
    getBeneficiaryName,
    prevMonth,
    nextMonth,
    setYearMonth,
    unassigned,
    filteredUnassigned,
    isDirty,
  };
}
