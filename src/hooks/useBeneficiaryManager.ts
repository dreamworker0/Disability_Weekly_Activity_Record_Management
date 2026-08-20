import { useState, useEffect, useCallback } from 'react';
import { useAuth } from './useAuth';
import { useAuditView } from './useAuditView';
import { getBeneficiaries, addBeneficiary, updateBeneficiary, deleteBeneficiary, deleteBeneficiaryHistoryEntry } from '../lib/firestore/beneficiaries';
import { BeneficiaryHasReferencesError, BeneficiaryDeletionCheckFailedError } from '../lib/firestore/beneficiaryDeletionGuard';
import { getOrganization } from '../lib/firestore';
import { getCityHoursSettings } from '../lib/firestore/cityHoursSettings';
import { getCityGroupTypeSettings } from '../lib/firestore/cityGroupTypeSettings';
import { getApplicableGroupTypes } from '../types/cityGroupTypeSetting';
import { getBeneficiaryHoursForMonth, isTerminatedAsOf } from '../lib/beneficiaryUtils';
import { toLocalDateStr } from '../lib/dateUtils';
import type { Beneficiary, BeneficiaryFormData, BeneficiaryBasicFormData, BeneficiaryAdditionalFormData } from '../types/beneficiary';
import type { Organization } from '../types/organization';
import { useConfirmStore } from '../store/useConfirmStore';
import { toast } from '../lib/notify';
import { logger } from '../lib/logger';

/** 신규 등록/편집 폼 상태 — 이력 기록 필드(appliedYearMonth, changeReason)를 포함한다. */
export type BeneficiaryFormState = BeneficiaryFormData & {
  assignedStaffUids: string[];
  appliedYearMonth: string;
  changeReason: string;
};

/**
 * 종결일자와 이용 상태(isActive)의 정합성을 한 곳에서 맞춘다.
 *
 * 두 필드를 각각 저장하게 두면 "종결일자는 있는데 이용 중"인 모순 문서가 생기고,
 * 그 뒤로는 어느 쪽이 진실인지 화면마다 달라진다. 저장 경로는 반드시 이 함수를 통과한다.
 *
 * @returns 저장할 값. `error` 가 있으면 저장을 중단하고 그 문구를 사용자에게 알린다.
 */
function resolveTermination(
  input: { registrationDate?: string; terminationDate?: string; isActive: boolean },
  todayStr: string
): { terminationDate: string; isActive: boolean; error?: string } {
  const terminationDate = (input.terminationDate || '').substring(0, 10);
  const registrationDate = (input.registrationDate || '').substring(0, 10);

  if (terminationDate && registrationDate && terminationDate < registrationDate) {
    return { terminationDate, isActive: input.isActive, error: '종결일자는 등록일자보다 앞설 수 없습니다.' };
  }
  // 미래 종결일자(예정 종결)는 허용한다. 종결이 확정된 시점에 미리 걸어두면 그 날짜가 지난 뒤의
  // 기록·계획 입력이 자동으로 막히고(activityRecords/activityPlans 저장 가드), 상태 전환은
  // syncTerminatedBeneficiaries 스케줄러가 매일 자정에 맡는다.

  // 종결일자가 있으면 그것이 진실 — 이용 상태는 파생값이다.
  // 아직 오지 않은 종결일자는 "이용 중"으로 남는다(isTerminatedAsOf 가 오늘과 비교).
  // 종결일자가 없으면 기존 문서처럼 체크박스 값을 그대로 존중한다(하위 호환).
  return { terminationDate, isActive: !isTerminatedAsOf({ terminationDate, isActive: input.isActive }, todayStr) };
}

export function useBeneficiaryManager() {
  const { userData } = useAuth();
  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [currentCityHoursDefault, setCurrentCityHoursDefault] = useState<number | null>(null);
  // 현재 월 기준 적용 중인 시비 그룹형태 이름 목록 (추가정보 폼의 그룹형태 select 옵션)
  const [cityGroupTypeOptions, setCityGroupTypeOptions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  // 접속기록 — 이용자 목록에는 장애유형(민감정보)이 들어간다. 목록이 실제로 뜬 뒤 1회만 남긴다.
  useAuditView({
    resource: 'beneficiaries',
    screen: 'BeneficiaryManager',
    subjectIds: beneficiaries.map(b => b.id),
    queryCond: '기관 이용자 전체',
    enabled: !loading && beneficiaries.length > 0,
  });

  const [searchTerm, setSearchTerm] = useState('');
  /** 종결된 이용자를 목록에서 감출지 여부 (기본: 표시) */
  const [hideTerminated, setHideTerminated] = useState(false);

  // Bulk Input Modal state
  const [isBulkInputModalOpen, setIsBulkInputModalOpen] = useState(false);

  // Panel & Form state
  const [selectedBeneficiaryId, setSelectedBeneficiaryId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  
  // 구획별 수정 상태 추가
  const [editingBasicId, setEditingBasicId] = useState<string | null>(null);
  const [editingAdditionalId, setEditingAdditionalId] = useState<string | null>(null);

  const now = new Date();
  const currentYM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const today = toLocalDateStr(now);

  const [basicFormData, setBasicFormData] = useState<BeneficiaryBasicFormData>({
    name: '',
    birthDate: '',
    gender: '남',
    disabilityType: '지적',
    emoji: undefined,
    note: '',
  });

  const [additionalFormData, setAdditionalFormData] = useState<BeneficiaryAdditionalFormData>({
    allottedHours: 132,
    cityHours: null,
    cityGroupType: null,
    isActive: true,
    registrationDate: today,
    terminationDate: '',
    appliedYearMonth: currentYM,
    changeReason: '',
  });

  const [formData, setFormData] = useState<BeneficiaryFormState>({
    name: '',
    birthDate: '',
    gender: '남',
    allottedHours: 132,
    cityGroupType: null,
    disabilityType: '지적',
    group: '',
    emoji: undefined,
    note: '',
    registrationDate: today,
    terminationDate: '',
    isActive: true,
    assignedStaffUids: [],
    appliedYearMonth: currentYM,
    changeReason: '',
  });

  const confirm = useConfirmStore(state => state.confirm);

  const fetchData = useCallback(async () => {
    if (!userData?.organizationId) return;
    try {
      setLoading(true);
      const [benData, orgData, cityHoursData, groupTypeData] = await Promise.all([
        getBeneficiaries(userData.organizationId),
        getOrganization(userData.organizationId),
        getCityHoursSettings(userData.organizationId),
        getCityGroupTypeSettings(userData.organizationId).catch(() => []),
      ]);
      setBeneficiaries(benData);
      setOrganization(orgData as Organization | null);
      // 현재 월 기준 적용 중인 시비 시간 계산
      const now = new Date();
      const currentYM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const applicable = cityHoursData
        .filter(s => s.effectiveFrom <= currentYM)
        .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
      setCurrentCityHoursDefault(applicable[0]?.cityHours ?? null);
      // 현재 월 기준 적용 중인 시비 그룹형태 이름 목록
      setCityGroupTypeOptions(
        getApplicableGroupTypes(groupTypeData, currentYM).map(g => g.label).filter(Boolean)
      );
    } catch (error) {
      logger.error('Error fetching data:', error);
      toast.error('데이터를 불러오는데 실패했습니다.');
    } finally {
      setLoading(false);
    }
  }, [userData]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleEditBeneficiary = (b: Beneficiary) => {
    setEditingId(b.id);
    setFormData({
      name: b.name,
      birthDate: b.birthDate,
      gender: b.gender,
      allottedHours: b.allottedHours,
      cityHours: b.cityHours,
      // 조회 월 기준 유효 그룹형태를 폼에 실어 준다. 비워 두면 저장 시 이력·문서에서 지워진다.
      cityGroupType: getBeneficiaryHoursForMonth(b, currentYM).cityGroupType ?? null,
      disabilityType: b.disabilityType,
      group: b.group || '',
      emoji: b.emoji || undefined,
      note: b.note || '',
      registrationDate: b.registrationDate || today,
      terminationDate: b.terminationDate || '',
      isActive: b.isActive,
      assignedStaffUids: b.assignedStaffUids || [],
      appliedYearMonth: currentYM,
      changeReason: '정책/배정 정보 수정',
    });
    setShowAddForm(false);
  };

  const handleAddNew = () => {
    setEditingId(null);
    setSelectedBeneficiaryId(null);
    setFormData({
      name: '',
      birthDate: '',
      gender: '남',
      allottedHours: 132,
      cityGroupType: null,
      disabilityType: '지적',
      group: '',
      emoji: undefined,
      note: '',
      registrationDate: today,
      terminationDate: '',
      isActive: true,
      assignedStaffUids: [],
      appliedYearMonth: currentYM,
      changeReason: '',
    });
    setShowAddForm(true);
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setShowAddForm(false);
  };

  const handleEditBasic = (b: Beneficiary) => {
    setEditingBasicId(b.id);
    setEditingAdditionalId(null); // 다른 편집 모드는 닫기
    setBasicFormData({
      name: b.name,
      birthDate: b.birthDate,
      gender: b.gender,
      disabilityType: b.disabilityType,
      emoji: b.emoji || undefined,
      note: b.note || '',
    });
  };

  const handleCancelBasic = () => {
    setEditingBasicId(null);
  };

  const handleSaveBasic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.organizationId || !editingBasicId) return;

    try {
      await updateBeneficiary(editingBasicId, {
        name: basicFormData.name,
        birthDate: basicFormData.birthDate,
        gender: basicFormData.gender,
        disabilityType: basicFormData.disabilityType,
        emoji: basicFormData.emoji || undefined,
        note: basicFormData.note || ''
      });
      toast.success('기본 정보가 수정되었습니다.');
      setEditingBasicId(null);
      fetchData();
    } catch (error) {
      logger.error('Error saving basic info:', error);
      toast.error('기본 정보 저장에 실패했습니다.');
    }
  };

  const handleEditAdditional = (b: Beneficiary) => {
    setEditingAdditionalId(b.id);
    setEditingBasicId(null); // 다른 편집 모드는 닫기
    setAdditionalFormData({
      allottedHours: b.allottedHours,
      cityHours: b.cityHours || null,
      cityGroupType: getBeneficiaryHoursForMonth(b, currentYM).cityGroupType ?? null,
      isActive: b.isActive,
      registrationDate: b.registrationDate || today,
      terminationDate: b.terminationDate || '',
      appliedYearMonth: currentYM,
      changeReason: '정책 및 배정 정보 변경',
    });
  };

  const handleCancelAdditional = () => {
    setEditingAdditionalId(null);
  };

  const handleSaveAdditional = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.organizationId || !editingAdditionalId) return;

    try {
      const original = beneficiaries.find(b => b.id === editingAdditionalId);
      if (!original) return;

      const termination = resolveTermination(additionalFormData, today);
      if (termination.error) {
        toast.error(termination.error);
        return;
      }

      let newHistory = original.history || [];

      // 시비 미신청(cityHours null)이면 그룹형태도 저장하지 않는다.
      const cityGroupType = additionalFormData.cityHours
        ? (additionalFormData.cityGroupType || null)
        : null;

      // 시비를 신청했는데 그룹형태가 없으면 저장을 막는다. select 에 required 를 걸어 두었지만
      // 설정에 그룹형태 이력이 없으면 select 자체가 렌더되지 않아 그대로 저장되고, 그 당사자는
      // 단가를 정할 수 없어 통계 시비 정산표에서 조용히 빠진다(2026-06 김종호).
      if (additionalFormData.cityHours && !cityGroupType) {
        toast.error(
          cityGroupTypeOptions.length === 0
            ? '설정 > 시비 그룹형태에서 단가를 먼저 등록해야 시비를 신청할 수 있습니다.'
            : '시비를 신청하려면 그룹형태를 선택하세요. (시비 금액 계산에 필요합니다)',
        );
        return;
      }

      // 항상 명시적으로 이력 추가
      const historyItem = {
        appliedYearMonth: additionalFormData.appliedYearMonth || currentYM,
        allottedHours: additionalFormData.allottedHours,
        cityHours: additionalFormData.cityHours || null,
        cityGroupType,
        isActive: termination.isActive,
        updatedAt: new Date().toISOString(),
        reason: additionalFormData.changeReason || '정책 정보 변경'
      };

      newHistory = [
        ...newHistory.filter(h => h.appliedYearMonth !== historyItem.appliedYearMonth),
        historyItem
      ];

      await updateBeneficiary(editingAdditionalId, {
        allottedHours: additionalFormData.allottedHours,
        cityHours: additionalFormData.cityHours || null,
        cityGroupType,
        isActive: termination.isActive,
        registrationDate: additionalFormData.registrationDate,
        terminationDate: termination.terminationDate,
        history: newHistory
      });

      toast.success('추가 정보가 수정되었습니다.');
      setEditingAdditionalId(null);
      fetchData();
    } catch (error) {
      logger.error('Error saving additional info:', error);
      toast.error('추가 정보 저장에 실패했습니다.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.organizationId) return;

    try {
      const { appliedYearMonth, changeReason, ...rawFormData } = formData;

      const termination = resolveTermination(formData, today);
      if (termination.error) {
        toast.error(termination.error);
        return;
      }

      // 시비 신청 + 그룹형태 없음 조합을 막는다. 이 폼에는 오랫동안 그룹형태 입력란이 없어
      // '시비 44시간 신청'만 체크된 채 등록된 당사자가 생겼고, 단가를 정할 수 없어 통계 시비
      // 정산표에서 통째로 빠졌다(2026-06 김종호의 '최초 시스템 등록' 이력).
      const formGroupType = formData.cityHours ? (formData.cityGroupType || null) : null;
      if (formData.cityHours && !formGroupType) {
        toast.error(
          cityGroupTypeOptions.length === 0
            ? '설정 > 시비 그룹형태에서 단가를 먼저 등록해야 시비를 신청할 수 있습니다.'
            : '시비를 신청하려면 그룹형태를 선택하세요. (시비 금액 계산에 필요합니다)',
        );
        return;
      }
      // 종결일자·이용 상태는 항상 정합화된 값으로 저장한다 (폼 값 직접 저장 금지)
      const policyFields = {
        ...rawFormData,
        terminationDate: termination.terminationDate,
        isActive: termination.isActive,
      };

      if (editingId) {
        const original = beneficiaries.find(b => b.id === editingId);
        let newHistory = original?.history || [];

        const isPolicyChanged = !original ||
          original.allottedHours !== formData.allottedHours ||
          original.cityHours !== formData.cityHours ||
          (original.cityGroupType ?? null) !== (formData.cityGroupType ?? null) ||
          original.isActive !== termination.isActive ||
          original.registrationDate !== formData.registrationDate ||
          (original.terminationDate || '') !== termination.terminationDate ||
          original.note !== formData.note;

        if (isPolicyChanged) {
          // 그룹형태를 이력에 반드시 싣는다 — 아래에서 같은 적용 월의 기존 이력을 덮어쓰기
          // 때문에, 빼먹으면 배정시간만 고쳐도 그 달 그룹형태가 이력에서 사라지고 통계 시비
          // 표에서 당사자가 통째로 빠진다. 시비 미신청이면 null 로 맞춘다.
          const appliedYM = formData.appliedYearMonth || currentYM;
          const historyItem = {
            appliedYearMonth: appliedYM,
            allottedHours: formData.allottedHours,
            cityHours: formData.cityHours || null,
            cityGroupType: formGroupType,
            isActive: termination.isActive,
            updatedAt: new Date().toISOString(),
            reason: formData.changeReason || '정책 정보 변경'
          };

          newHistory = [
            ...newHistory.filter(h => h.appliedYearMonth !== historyItem.appliedYearMonth),
            historyItem
          ];
        }

        await updateBeneficiary(editingId, {
          ...policyFields,
          history: newHistory
        });
        toast.success('수정되었습니다.');
      } else {
        const firstYM = formData.registrationDate ? formData.registrationDate.substring(0, 7) : currentYM;
        const initialHistory = [{
          appliedYearMonth: firstYM,
          allottedHours: formData.allottedHours,
          cityHours: formData.cityHours || null,
          // 최초 등록 이력에도 그룹형태를 남긴다. 예전에는 이 항목이 빠져 있어서, 시비를
          // 신청한 채 등록된 당사자가 그룹형태 없는 이력 하나만 갖게 됐다(2026-06 김종호).
          cityGroupType: formGroupType,
          isActive: termination.isActive,
          updatedAt: new Date().toISOString(),
          reason: '최초 시스템 등록'
        }];

        await addBeneficiary(userData.organizationId, {
          ...policyFields,
          history: initialHistory
        });
        toast.success('등록되었습니다.');
      }
      handleCancelEdit();
      fetchData();
    } catch (error) {
      logger.error('Error saving beneficiary:', error);
      toast.error('저장에 실패했습니다.');
    }
  };

  const handleDelete = useCallback(async (b: Beneficiary) => {
    const orgId = userData?.organizationId;
    if (!orgId) return;

    const isConfirmed = await confirm({
      title: '삭제 확인',
      message: `'${b.name}' 이용자를 삭제하시겠습니까?\n이 작업은 되돌릴 수 없습니다.\n활동기록이 있는 이용자는 삭제되지 않습니다 — 서비스를 마쳤다면 종결 처리를 사용하세요.`,
      confirmText: '삭제',
      confirmColor: 'danger'
    });

    if (isConfirmed) {
      try {
        await deleteBeneficiary(orgId, b.id, b.name);
        toast.success('삭제되었습니다.');
        fetchData();
      } catch (error) {
        // 가드가 던진 에러는 무엇이 몇 건 걸렸는지와 대안이 문구에 이미 들어 있으므로
        // 그대로 보여준다. 그 외 실패만 일반 문구로 덮는다.
        const guardMessage =
          error instanceof BeneficiaryHasReferencesError ||
            error instanceof BeneficiaryDeletionCheckFailedError
            ? error.message
            : null;

        if (error instanceof BeneficiaryHasReferencesError) {
          // 가드가 설계대로 막은 정상 경로다(사용자는 사유 토스트를 본다). 진단용으로 무엇이
          // 몇 건 걸렸는지만 콘솔에 남긴다 — 이름이 든 message 는 넣지 않는다.
          logger.info('이용자 삭제 거부(참조 남음):', error.references);
        } else if (!(error instanceof BeneficiaryDeletionCheckFailedError)) {
          // 확인 실패는 가드가 원인과 함께 이미 보고했다. 여기서 또 부르면 한 번의 실패가
          // Sentry 에 2건으로 쌓인다.
          logger.error('Error deleting:', error);
        }
        toast.error(guardMessage ?? '삭제에 실패했습니다.');
      }
    }
  }, [userData?.organizationId, confirm, fetchData]);

  /**
   * 변경 이력 1건 삭제. 잘못된 적용 연월로 저장된 항목(예: 6월로 넣으려다 기본값 8월로 저장)을
   * 정리하는 용도다. 이력은 배정시간·시비·그룹형태의 월별 근거이므로 삭제 영향을 문구로
   * 알리고 확인을 받는다. 마지막 1건은 남긴다(이력이 비면 과거 달이 현재 값으로 계산된다).
   */
  const handleDeleteHistory = useCallback(async (b: Beneficiary, appliedYearMonth: string) => {
    if (!userData?.organizationId) return;
    if ((b.history?.length ?? 0) <= 1) {
      toast.error('변경 이력은 최소 1건이 남아 있어야 합니다.');
      return;
    }

    const isConfirmed = await confirm({
      title: '변경 이력 삭제',
      message:
        `'${b.name}' 의 ${appliedYearMonth} 적용 이력을 삭제하시겠습니까?\n\n` +
        `${appliedYearMonth} 이후 달의 배정시간·시비·그룹형태는 그 이전 이력 기준으로 다시 계산됩니다.\n` +
        '이 작업은 되돌릴 수 없습니다.',
      confirmText: '삭제',
      confirmColor: 'danger',
    });
    if (!isConfirmed) return;

    try {
      await deleteBeneficiaryHistoryEntry(b.id, appliedYearMonth);
      toast.success(`${appliedYearMonth} 적용 이력을 삭제했습니다.`);
      fetchData();
    } catch (error) {
      logger.error('Error deleting beneficiary history:', error);
      toast.error(error instanceof Error ? error.message : '변경 이력 삭제에 실패했습니다.');
    }
  }, [userData?.organizationId, confirm, fetchData]);

  const handleToggleActive = useCallback(async (b: Beneficiary, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!userData?.organizationId) return;
    
    try {
      const now = new Date();
      const currentYM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const todayStr = toLocalDateStr(now);
      const wasTerminated = isTerminatedAsOf(b, todayStr);
      const nextActive = wasTerminated;

      // 토글은 종결일자까지 함께 갱신한다. 상태만 뒤집으면 "비활성인데 종결일자 없음" 문서가
      // 계속 생겨 월 경계 정리(과거 월 목록에서 빠지는 동작)가 영원히 켜지지 않는다.
      // 이미 종결일자가 있으면 존중하고, 없을 때만 오늘로 채운다.
      const nextTerminationDate = nextActive ? '' : (b.terminationDate || todayStr);

      const historyItem = {
        appliedYearMonth: currentYM,
        allottedHours: b.allottedHours,
        cityHours: b.cityHours || null,
        cityGroupType: getBeneficiaryHoursForMonth(b, currentYM).cityGroupType ?? null,
        isActive: nextActive,
        updatedAt: now.toISOString(),
        reason: nextActive ? '당사자 이용 재개' : `당사자 종결 처리 (종결일자 ${nextTerminationDate})`
      };

      const newHistory = [
        ...(b.history || []).filter(h => h.appliedYearMonth !== historyItem.appliedYearMonth),
        historyItem
      ];

      await updateBeneficiary(b.id, {
        isActive: nextActive,
        terminationDate: nextTerminationDate,
        history: newHistory
      });
      toast.success(
        nextActive
          ? '이용 재개로 변경되었습니다. (종결일자 해제)'
          : `종결 처리되었습니다. (종결일자 ${nextTerminationDate}) 날짜는 상세에서 수정할 수 있습니다.`
      );
      fetchData();
    } catch (error) {
      logger.error('Error toggling active status:', error);
      toast.error('상태 변경에 실패했습니다.');
    }
  }, [userData?.organizationId, fetchData]);

  const terminatedCount = beneficiaries.filter(b => isTerminatedAsOf(b, today)).length;

  const filtered = beneficiaries
    .filter(b => b.name.includes(searchTerm) || b.disabilityType.includes(searchTerm))
    // 기본값은 '표시' — 숨김을 기본으로 두면 이용자가 사라진 것처럼 보인다.
    .filter(b => !hideTerminated || !isTerminatedAsOf(b, today))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    userData,
    beneficiaries,
    organization,
    currentCityHoursDefault,
    cityGroupTypeOptions,
    handleDeleteHistory,
    loading,
    searchTerm,
    setSearchTerm,
    hideTerminated,
    setHideTerminated,
    terminatedCount,
    isBulkInputModalOpen,
    setIsBulkInputModalOpen,
    selectedBeneficiaryId,
    setSelectedBeneficiaryId,
    editingId,
    setEditingId,
    editingBasicId,
    setEditingBasicId,
    editingAdditionalId,
    setEditingAdditionalId,
    showAddForm,
    setShowAddForm,
    formData,
    setFormData,
    basicFormData,
    setBasicFormData,
    additionalFormData,
    setAdditionalFormData,
    handleEditBeneficiary,
    handleEditBasic,
    handleCancelBasic,
    handleSaveBasic,
    handleEditAdditional,
    handleCancelAdditional,
    handleSaveAdditional,
    handleAddNew,
    handleCancelEdit,
    handleSave,
    handleDelete,
    handleToggleActive,
    filtered,
    fetchData,
  };
}
