import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useAuth } from './useAuth';
import { useAuditView } from './useAuditView';
import { useToast } from './useToast';
import { useConfirm } from './useConfirm';
import { getBeneficiaries } from '../lib/firestore/beneficiaries';
import { getOrgMemberDirectory, getOrganization } from '../lib/firestore';
import { getClassMatchings, saveClassMatchingsAndGroups } from '../lib/firestore/classMatchings';
import {
  getBeneficiaryMonthlyActivitiesByMonth,
  saveDailyPlanTemplateAssignments,
} from '../lib/firestore/beneficiaryMonthlyActivities';
import { getDailyPlanTemplates } from '../lib/firestore/dailyPlanTemplates';
import { getGroupsForYearMonth } from '../lib/groupHistory';
import { isMeaningfulClassMatching } from '../lib/classMatchingUtils';
import { toLocalDateStr, getPrevYearMonth } from '../lib/dateUtils';
import { isTerminatedBeforeMonth } from '../lib/beneficiaryUtils';
import type { Beneficiary } from '../types/beneficiary';
import type { DailyPlanTemplate } from '../types/dailyPlanTemplate';
import type { User } from '../types/user';
import type { Organization } from '../types/organization';
import type { ClassMatching } from '../types/classMatching';
import type { BeneficiaryMonthlyActivity } from '../types/beneficiaryMonthlyActivity';
import { logger } from '../lib/logger';

/**
 * 이 행을 Firestore 문서로 남겨야 하는가.
 *
 * 1. 반·담당인력이 있으면 당연히 남긴다.
 * 2. **비어 있어도** 이미 이 달 문서가 있으면(=`temp-` 가 아니면) 남긴다. 빈 문서는 "이 달은
 *    미배정" 이라는 기록이다. 예전에는 이걸 지웠는데, 지우면 다음 조회에서 전월 배정이 다시
 *    이월돼 **반에서 뺀 이용자가 저장 후 원래 반으로 되돌아왔다**. 반을 삭제한 경우엔 되돌아간
 *    반이 목록에 없어 카드도 미배정 목록도 아닌 곳으로 사라져 "이용자가 함께 삭제된" 것처럼 보였다.
 * 3. 비어 있고 문서도 없지만 **전월 배정을 이월해 보여 주던 행**이면 남긴다 — 사용자가 그 이월분을
 *    직접 비운 것이므로, 빈 문서로 그 의사를 기록해야 다음 달 조회가 또 이월하지 않는다.
 * 4. 그 외(한 번도 배정된 적 없는 빈칸)는 남기지 않는다 — 정보가 없는 문서를 양산하지 않는다.
 *
 * 빈 문서가 남더라도 이용자 삭제를 막지는 않는다. 삭제 가드가 내용 없는 매칭을 "함께 지울 것"
 * 으로 분류한다(`beneficiaryDeletionGuard`).
 */
function shouldPersistMatching(m: ClassMatching, carriedOverIds: Set<string>): boolean {
  if (isMeaningfulClassMatching(m)) return true;
  if (!m.id.startsWith('temp-')) return true;
  return carriedOverIds.has(m.beneficiaryId);
}

export function useClassMatchingManager() {
  const { userData } = useAuth();
  // react-hot-toast는 <Toaster/>가 앱에 없어 아무것도 렌더되지 않는다 → 프로젝트 공용 토스트 사용
  const { showToast } = useToast();
  const { confirm } = useConfirm();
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
  /**
   * 이 달 문서가 없어 **전월 배정을 이월해 보여 주고 있는** 이용자 id.
   *
   * 이 사람들의 행을 비우는 것(반에서 빼기·반 삭제)은 "아무것도 안 한 빈칸"이 아니라
   * **"이 달은 미배정"이라는 명시적 의사**다. 그래서 비어 있어도 문서를 남겨야 한다 —
   * 남기지 않으면 다음 조회에서 전월 배정이 또 이월돼 되돌려진다.
   */
  const [carriedOverIds, setCarriedOverIds] = useState<Set<string>>(new Set());

  const today = new Date();
  const [selectedYear, setSelectedYear] = useState(today.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(today.getMonth() + 1);
  const yearMonth = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;

  // 접속기록 — 반 편성은 이용자·직원 명단을 함께 연다. 월을 바꾸면 다른 열람으로 본다.
  useAuditView({
    resource: 'classMatchings',
    screen: 'ClassMatchingManager',
    subjectIds: beneficiaries.map(b => b.id),
    queryCond: yearMonth,
    enabled: !loading && beneficiaries.length > 0,
  });

  // Group Manager
  const [isGroupManagerOpen, setIsGroupManagerOpen] = useState(false);
  const [localGroups, setLocalGroups] = useState<string[]>([]);

  // 미배정 영역 이용자 검색
  const [unassignedSearch, setUnassignedSearch] = useState('');

  // 당사자 수정 모달
  const [editingBeneficiary, setEditingBeneficiary] = useState<Beneficiary | null>(null);
  const [templates, setTemplates] = useState<DailyPlanTemplate[]>([]);
  const [monthlyActivities, setMonthlyActivities] = useState<BeneficiaryMonthlyActivity[]>([]);

  // 하루 계획틀 배정 초안 — { beneficiaryId: templateId }. '' 는 '미지정으로 되돌림'.
  // 반 배정과 동일하게 상단 '저장' 버튼 하나로 함께 커밋한다(저장 개념을 둘로 나누지 않기 위함).
  const [templateDrafts, setTemplateDrafts] = useState<Record<string, string>>({});
  // 비동기 작업(전월 승계)이 await 후에도 **최신** 초안을 볼 수 있게 하는 거울.
  // 클로저에 잡힌 templateDrafts 는 그 사이 사용자가 고른 값을 반영하지 못한다.
  const templateDraftsRef = useRef(templateDrafts);
  templateDraftsRef.current = templateDrafts;

  // 반별 일정 입력 패널
  const [selectedGroupForPlan, setSelectedGroupForPlan] = useState<string | null>(null);
  const todayStr = toLocalDateStr();
  const [planDate, setPlanDate] = useState<string>(todayStr);

  /**
   * 월 데이터 전체 재조회.
   * @param options.silentError 실패 토스트를 띄우지 않는다 — 저장 직후 재조회처럼
   *   호출자가 더 정확한 문구로 알릴 때 사용(토스트 두 개가 겹치는 것을 막는다).
   * @returns 성공 여부
   */
  const fetchData = async (options?: { silentError?: boolean }): Promise<boolean> => {
    if (!userData?.organizationId) return false;
    setLoading(true);
    try {
      const prevYearMonth = getPrevYearMonth(yearMonth);

      const [benData, staffData, orgData, matchingData, prevMatchingData, monthlyActs] = await Promise.all([
        getBeneficiaries(userData.organizationId),
        // '반별 매칭'은 직원에게 위임 가능한 메뉴다 — users 직접 조회는 규칙상 거부되므로
        // 권한에 맞는 경로를 고르는 디렉터리를 쓴다.
        getOrgMemberDirectory(userData.organizationId),
        getOrganization(userData.organizationId),
        getClassMatchings(userData.organizationId, yearMonth),
        getClassMatchings(userData.organizationId, prevYearMonth),
        getBeneficiaryMonthlyActivitiesByMonth(userData.organizationId, yearMonth),
      ]);

      setBeneficiaries(benData);
      // 칩 이름 해석을 위해 퇴사·비활성·휴직자를 포함한 전체 멤버를 보관한다.
      // (새 담당자로 "배정 가능한" 후보는 아래 assignableStaffs에서 재직자만 추린다)
      setStaffs(staffData.filter(s => s.role !== 'superAdmin') as User[]);
      let monthGroups: string[] = [];
      if (orgData) {
        monthGroups = getGroupsForYearMonth(orgData as Organization, yearMonth);
        setOrganization(orgData as Organization);
        setGroups(monthGroups);
        setGroupHistory((orgData as Organization).groupHistory || []);
      }
      const tmplData = await getDailyPlanTemplates(userData.organizationId);
      setTemplates(tmplData);
      setMonthlyActivities(monthlyActs);

      // 해당 월에 실제로 이용 중이던 사람만 편성 대상으로 둔다.
      // 종결일자가 있으면 그 월 경계가 진실이므로, 종결 처리된 사람도 **종결월까지는** 과거 월
      // 화면에서 편성·수정할 수 있어야 한다(종결일자가 없던 시절엔 즉시 사라져 손댈 수 없었다).
      const activeBeneficiaries = benData.filter(b => {
        if (isTerminatedBeforeMonth(b, yearMonth)) return false;
        if (!b.terminationDate && !b.isActive) return false;
        if (!b.registrationDate) return true;
        return b.registrationDate.substring(0, 7) <= yearMonth;
      });

      // 전월 배정을 이월해 보여 주는 사람들 — 이 달에는 아직 문서가 없다.
      const carriedOver = new Set<string>();
      /**
       * 이 달에 없는 반으로 이월되면 **화면 어디에도 그려지지 않는다** — 반 카드는 이 달 반 목록만
       * 돌고, 미배정 목록은 `group` 이 빈 행만 담기 때문이다. 이용자가 통째로 사라진 것처럼 보이므로
       * 미배정으로 낮춰 받는다. (반 목록이 아직 비어 있는 달은 판단 근거가 없으므로 그대로 둔다 —
       * '지난달 반 구성 불러오기' 가 그 배정을 함께 되살린다.)
       */
      const carryOverOf = (prev: ClassMatching): ClassMatching =>
        monthGroups.length > 0 && prev.group && !monthGroups.includes(prev.group)
          ? { ...prev, group: '', staffId: '', staffIds: [] }
          : prev;

      const allMatchings = activeBeneficiaries.map(ben => {
        const existing = matchingData.find(m => m.beneficiaryId === ben.id);
        if (existing) return existing;
        const prevRaw = prevMatchingData.find(m => m.beneficiaryId === ben.id);
        const prev = prevRaw ? carryOverOf(prevRaw) : undefined;
        // 이월분을 그대로 물려받은 사람만 '이월 중'으로 표시한다. 위에서 미배정으로 낮춘 행은
        // 애초에 빈칸과 다를 바 없으므로, 사용자가 손대지 않는 한 빈 문서를 만들지 않는다.
        if (prev && isMeaningfulClassMatching(prev)) carriedOver.add(ben.id);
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
      // 저장 스냅샷은 **실제로 Firestore에 있는 것**만 담는다.
      // finalMatchings(전월 이월분 포함)를 스냅샷으로 쓰면, 이월된 반 배정이 화면에는 보이는데
      // isDirty가 false로 계산돼 '미저장' 표시가 뜨지 않는다 → 저장 없이 나가면 그 달 배정이 사라진다.
      setSavedMatchings(JSON.parse(JSON.stringify(matchingData)));
      setCarriedOverIds(carriedOver);
      setDeletedMatchingIds([]);
      setTemplateDrafts({}); // 월 전환·재조회 시 계획틀 초안도 함께 초기화
      return true;
    } catch (error) {
      logger.error('Error in ClassMatching fetchData', error);
      if (!options?.silentError) showToast('데이터를 불러오는데 실패했습니다.', 'error');
      return false;
    } finally {
      setLoading(false);
    }
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { fetchData(); }, [userData?.organizationId, yearMonth]);

  /**
   * 화면의 변경사항을 한 번에 커밋한다(반 목록 + 매칭 + 하루 계획틀 배정).
   * @param overrides setState 직후처럼 **상태에 아직 반영되지 않은 값**으로 저장해야 할 때 넘긴다.
   * @returns Firestore 쓰기 성공 여부(재조회 실패는 성공으로 본다 — 데이터는 이미 저장됐다)
   */
  const commitAll = async (overrides?: {
    groups?: string[];
    groupHistory?: { yearMonth: string; groups: string[] }[];
    matchings?: ClassMatching[];
    successMessage?: string;
  }): Promise<boolean> => {
    if (!userData?.organizationId) return false;
    const nextGroups = overrides?.groups ?? groups;
    const nextGroupHistory = overrides?.groupHistory ?? groupHistory;
    const nextMatchings = overrides?.matchings ?? matchings;
    setSaving(true);
    try {
      const toSave = nextMatchings
        .filter(m => shouldPersistMatching(m, carriedOverIds))
        .map(m => m.id.startsWith('temp-') ? { ...m, id: '' } : m);
      await saveClassMatchingsAndGroups(
        userData.organizationId,
        toSave,
        deletedMatchingIds,
        nextGroups,
        nextGroupHistory
      );
      // 계획틀 배정은 별도 컬렉션(beneficiaryMonthlyActivities)이라 트랜잭션에 넣을 수 없다.
      // 반 배정이 성공한 뒤에만 이어서 쓴다(둘 다 멱등이므로 실패 시 재시도 안전).
      const templateEntries = Object.entries(templateDrafts).map(
        ([beneficiaryId, dailyPlanTemplateId]) => ({ beneficiaryId, dailyPlanTemplateId })
      );
      await saveDailyPlanTemplateAssignments(userData.organizationId, yearMonth, templateEntries);

      // 쓰기는 이미 끝났다. 재조회는 화면 동기화 단계이므로 결과를 구분해 알린다 —
      // 재조회가 실패하면 초안이 비워지지 않아 '미저장' 표시가 남으므로, 성공 토스트만 띄우면
      // 화면과 말이 어긋난다. 반대로 저장 성공 사실을 아예 알리지 않는 것도 정확하지 않다.
      const reloaded = await fetchData({ silentError: true });
      if (reloaded) {
        showToast(overrides?.successMessage ?? '모든 변경사항이 저장되었습니다.', 'success');
      } else {
        showToast('저장은 완료됐지만 화면을 새로 불러오지 못했습니다. 새로고침해 주세요.', 'warning');
      }
      return true;
    } catch (err) {
      logger.error('Error in ClassMatching commitAll transaction', err);
      showToast('저장에 실패했습니다.', 'error');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAll = () => commitAll();

  /**
   * '반 관리' 모달의 저장 — **누르는 즉시 Firestore 에 반영한다.**
   *
   * 예전에는 로컬 상태만 바꾸고 상단 '저장'을 눌러야 커밋됐다. 그런데 모달 안내문은
   * "여기서 저장한 반 목록은 N월부터 적용됩니다" 라고 말하고 버튼 이름도 '저장'이라,
   * 사용자는 이미 저장된 것으로 본다. 게다가 isDirty 는 반 목록 변경을 보지 않으므로
   * '미저장' 배지도 뜨지 않는다 → 반을 지우고 화면을 떠나면 조용히 원복됐다.
   * ("반 관리에서 반을 지워도 적용이 안 된다" 제보)
   *
   * 반 목록(organizations)과 그 반에 속했던 매칭 정리는 한 트랜잭션으로 함께 나간다.
   * 둘을 쪼개면 없는 반을 가리키는 매칭이 남아 다른 화면에서 이용자가 사라진다.
   * 저장 성공 후 fetchData 로 다시 읽으므로 로컬 상태를 따로 갈아끼우지 않는다.
   */
  const handleSaveGroups = async () => {
    const saved = await saveGroupList(
      localGroups.map(g => g.trim()).filter(Boolean),
      '반 목록이 저장되었습니다.',
    );
    // 실패하면 모달을 열어 둔다 — 여기서 닫으면 방금 편집한 목록이 사라져 처음부터 다시 입력해야 한다.
    if (saved) setIsGroupManagerOpen(false);
  };

  /** 이 달의 반 목록을 newGroups 로 바꾸고 즉시 커밋한다. @returns 저장 성공 여부 */
  const saveGroupList = async (newGroups: string[], successMessage: string): Promise<boolean> => {
    if (!userData?.organizationId) return false;

    const history = [...groupHistory];
    const existingIdx = history.findIndex(h => h.yearMonth === yearMonth);
    const newHistory = [...history];

    // 최초 저장 시, 기존 반 설정값을 이전 달력의 이력으로 보존
    if (history.length === 0 && organization?.beneficiaryGroups) {
      const prevYearMonth = getPrevYearMonth(yearMonth);
      newHistory.push({ yearMonth: prevYearMonth, groups: organization.beneficiaryGroups });
    }

    if (existingIdx >= 0) {
      newHistory[existingIdx] = { yearMonth, groups: newGroups };
    } else {
      newHistory.push({ yearMonth, groups: newGroups });
    }

    // 내림차순 정렬
    newHistory.sort((a, b) => b.yearMonth.localeCompare(a.yearMonth));

    // 삭제된 반에 속한 이용자는 미배정으로 되돌린다. 되돌릴 인원이 있으면 되묻는다 —
    // 이제 즉시 저장이라 되돌리기가 쉽지 않다(담당 인력 지정도 함께 지워진다).
    const removedGroups = groups.filter(g => !newGroups.includes(g));
    const affected = removedGroups.length > 0
      ? matchings.filter(m => removedGroups.includes(m.group))
      : [];
    if (affected.length > 0) {
      const ok = await confirm({
        title: '반 삭제',
        message: `${removedGroups.join(', ')} 을(를) 삭제하면 배정된 ${affected.length}명이 미배정으로 바뀌고 담당 인력 지정도 사라집니다. 계속할까요?`,
        confirmColor: 'danger',
      });
      if (!ok) return false;
    }

    const nextMatchings = removedGroups.length > 0
      ? matchings.map(m =>
          removedGroups.includes(m.group) ? { ...m, group: '', staffId: '', staffIds: [] } : m
        )
      : matchings;

    return commitAll({
      groups: newGroups,
      groupHistory: newHistory,
      matchings: nextMatchings,
      successMessage,
    });
  };

  /**
   * 지난달에 적용되던 반 목록 — 이 달이 비어 있을 때 '지난달 구성 불러오기'로 쓴다.
   * 이력 배열 훑기라 값싸고, useMemo 로 감싸면 React Compiler 가 이 훅의 메모이제이션을
   * 통째로 건너뛰므로(아래 콜백이 먼저 참조한다) 그냥 매 렌더 계산한다.
   */
  const prevMonthGroups = getGroupsForYearMonth(organization, getPrevYearMonth(yearMonth));

  /**
   * 이 달에 적용할 반 목록이 **비어 있을 때** 지난달 구성을 그대로 가져온다.
   *
   * 반 목록은 월별 이력(groupHistory)이고 `getGroupsForYearMonth` 는 대상 월 이하의 가장
   * 최근 이력을 쓴다 — 그래서 이력이 **없는** 달은 지난달을 자동으로 물려받는다. 문제는 그
   * 달에 "빈 목록" 이력이 **명시적으로** 남은 경우다(그 달에서 반을 전부 지운 적이 있으면
   * 그렇게 된다). 그 뒤 지난달에 반을 새로 만들어도 이 달은 자기 빈 이력을 계속 쓴다.
   * 빈 이력을 무시하도록 바꾸면 "이 달에는 반을 두지 않는다"는 의사를 되돌려 버리므로,
   * 되살리는 쪽을 **명시적인 버튼**으로 둔다.
   *
   * 지난달 배정(반·담당인력)은 이미 화면에 이월돼 있으므로 같은 트랜잭션에서 함께 저장된다.
   */
  const carryOverGroupsFromPrevMonth = async () => {
    if (prevMonthGroups.length === 0) return false;
    return saveGroupList(prevMonthGroups, '지난달 반 구성을 불러왔습니다.');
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
  /**
   * 이름을 못 찾으면 **문서 ID 를 그대로 내보내지 않는다.**
   *
   * 예전에는 `|| id` 라서 이용자가 삭제되면 `wqo3FTbwQSi6BI9RPX0h` 같은 내부 ID 가 이름 자리에
   * 그대로 찍혔다. 읽는 사람은 그게 누구인지도, 왜 거기 있는지도 알 수 없었다. 매칭 문서는
   * 이용자 삭제 때 함께 지워지지 않으므로(ADR-0013) 이 상태는 실제로 발생한다.
   *
   * 이름이 없다는 사실 자체가 정보다 — "삭제된 이용자" 라고 말해 주고, 정리 대상임을 알린다.
   */
  const getBeneficiaryName = useCallback(
    (id: string) => beneficiaryNameMap.get(id) || '(삭제된 이용자)',
    [beneficiaryNameMap]
  );

  // === 하루 계획틀 배정 ===

  /** Firestore에 저장돼 있는 계획틀 (초안 반영 전) */
  const savedTemplateIdMap = useMemo(
    () => new Map(monthlyActivities.map(a => [a.beneficiaryId, a.dailyPlanTemplateId ?? ''])),
    [monthlyActivities]
  );

  /** 화면에 표시할 계획틀 — 초안이 있으면 초안, 없으면 저장값 */
  const getTemplateId = useCallback(
    (beneficiaryId: string): string =>
      templateDrafts[beneficiaryId] ?? savedTemplateIdMap.get(beneficiaryId) ?? '',
    [templateDrafts, savedTemplateIdMap]
  );

  /** 미저장 초안 여부 (칩에 미저장 표시를 띄우기 위함) */
  const isTemplateDraft = useCallback(
    (beneficiaryId: string): boolean => templateDrafts[beneficiaryId] !== undefined,
    [templateDrafts]
  );

  /**
   * 초안 맵을 갱신한다. 저장값과 같아지면 초안에서 빼서 isDirty가 정확히 유지되게 한다.
   * useCallback 으로 참조를 고정해 두어야 이 함수를 쓰는 콜백들이 deps 를 정직하게 적을 수 있다
   * (매 렌더 새 함수면 exhaustive-deps 를 disable 로 가려야 하고, 그러면 진짜 누락도 함께 가려진다).
   */
  const putDraft = useCallback(
    (drafts: Record<string, string>, beneficiaryId: string, templateId: string) => {
      if (templateId === (savedTemplateIdMap.get(beneficiaryId) ?? '')) delete drafts[beneficiaryId];
      else drafts[beneficiaryId] = templateId;
    },
    [savedTemplateIdMap]
  );

  const setBeneficiaryTemplate = useCallback((beneficiaryId: string, templateId: string) => {
    setTemplateDrafts(prev => {
      const next = { ...prev };
      putDraft(next, beneficiaryId, templateId);
      return next;
    });
  }, [putDraft]);

  /**
   * 반 전체에 계획틀을 적용한다.
   * @param fillEmptyOnly true면 아직 미지정인 멤버만 채운다(기존 지정은 보존).
   * @returns 실제로 값이 바뀐 인원 수
   */
  const applyTemplateToGroup = useCallback(
    (group: string, templateId: string, fillEmptyOnly: boolean): number => {
      // 대상은 setState 콜백 밖에서 확정한다 — 콜백은 StrictMode에서 두 번 실행될 수 있어
      // 그 안에서 카운트를 누적하면 값이 부풀려진다.
      const targetIds = matchings
        .filter(m => m.group === group)
        .map(m => m.beneficiaryId)
        .filter(id => {
          const current = templateDrafts[id] ?? savedTemplateIdMap.get(id) ?? '';
          if (fillEmptyOnly && current) return false;
          return current !== templateId;
        });
      if (targetIds.length === 0) return 0;
      setTemplateDrafts(prev => {
        const next = { ...prev };
        targetIds.forEach(id => putDraft(next, id, templateId));
        return next;
      });
      return targetIds.length;
    },
    [matchings, savedTemplateIdMap, templateDrafts, putDraft]
  );

  /** 반에 배정된 이용자 중 계획틀 미지정 인원 — 실제로 조치가 필요한 대상만 센다 */
  const templateMissingCount = useMemo(
    () => matchings.filter(m => m.group && !getTemplateId(m.beneficiaryId)).length,
    [matchings, getTemplateId]
  );

  const [carryingOver, setCarryingOver] = useState(false);

  /**
   * 전월에 지정돼 있던 계획틀을 이번 달 **미지정자에게만** 채운다.
   *
   * 반 배정과 달리 자동 이월하지 않는다 — (1) 매 월 조회가 늘고, (2) 그 사이 삭제된 계획틀 id가
   * 조용히 들어오며, (3) 화면에는 보이는데 저장은 안 된 상태가 생긴다. 명시적 버튼 + 초안으로 처리한다.
   *
   * @returns filled 채운 인원 / skippedDeleted 전월 계획틀이 삭제돼 제외된 인원 / prevCount 전월 지정 인원
   */
  const carryOverTemplatesFromPrevMonth = useCallback(async () => {
    if (!userData?.organizationId) return { filled: 0, skippedDeleted: 0, prevCount: 0 };
    setCarryingOver(true);
    try {
      const prev = await getBeneficiaryMonthlyActivitiesByMonth(
        userData.organizationId,
        getPrevYearMonth(yearMonth)
      );
      const prevTemplateByBen = new Map(
        prev
          .filter(a => a.dailyPlanTemplateId)
          .map(a => [a.beneficiaryId, a.dailyPlanTemplateId as string])
      );
      const validTemplateIds = new Set(templates.map(t => t.id));

      // 조회를 기다리는 동안 사용자가 칩에서 계획틀을 골랐을 수 있다. 이 함수의 `getTemplateId`는
      // 버튼을 누른 시점 렌더의 클로저라 그 변경을 보지 못하므로, **초안 판정에는 ref의 최신값**을
      // 쓴다(초안이 바뀔 때마다 갱신됨).
      const currentTemplateId = (beneficiaryId: string) =>
        templateDraftsRef.current[beneficiaryId] ?? savedTemplateIdMap.get(beneficiaryId) ?? '';

      let filled = 0;
      let skippedDeleted = 0;
      const nextDrafts: Record<string, string> = {};
      matchings.forEach(m => {
        if (!m.group) return;                                    // 반 미배정자는 아직 대상이 아니다
        if (currentTemplateId(m.beneficiaryId)) return;           // 이미 지정·초안이면 건드리지 않는다
        const prevTemplateId = prevTemplateByBen.get(m.beneficiaryId);
        if (!prevTemplateId) return;
        if (!validTemplateIds.has(prevTemplateId)) { skippedDeleted += 1; return; }
        nextDrafts[m.beneficiaryId] = prevTemplateId;
        filled += 1;
      });

      if (filled > 0) {
        setTemplateDrafts(prevState => {
          const next = { ...prevState };
          Object.entries(nextDrafts).forEach(([id, tid]) => {
            // 최종 방어선: 이 업데이터가 실행되는 시점의 상태에도 값이 있으면 덮어쓰지 않는다.
            // (ref를 읽은 뒤 이 콜백이 실행되기까지 칩 변경이 큐에 들어갈 여지를 없앤다)
            if (next[id] ?? savedTemplateIdMap.get(id) ?? '') return;
            putDraft(next, id, tid);
          });
          return next;
        });
      }
      return { filled, skippedDeleted, prevCount: prevTemplateByBen.size };
    } catch (err) {
      logger.error('[ClassMatching] 전월 계획틀 조회 실패', err);
      throw err;
    } finally {
      setCarryingOver(false);
    }
    // getTemplateId 는 이 안에서 쓰지 않는다(ref 기반 currentTemplateId 로 대체) — deps 에 남기면
    // 초안이 바뀔 때마다 콜백이 새로 만들어진다. putDraft 는 참조가 고정돼 있다.
    // deps 에 `userData?.organizationId` 대신 `userData` 를 적는 이유: React Compiler 가 추론하는
    // 의존성과 어긋나면 이 컴포넌트의 메모이제이션 최적화가 통째로 건너뛰어진다.
  }, [userData, yearMonth, matchings, templates, savedTemplateIdMap, putDraft]);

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
    if (Object.keys(templateDrafts).length > 0) return true;
    // 비교 대상은 **저장될 행**과 **서버에 있는 행**이다. 한 번도 배정된 적 없는 빈칸은 저장도
    // 하지 않으므로 여기서도 빼야 갓 열린 새 달이 항상 미저장으로 보이지 않는다. 반대로 이월분을
    // 비운 행은 저장 대상이므로 세야 한다 — 세지 않으면 '반에서 빼기' 가 미저장으로 표시되지 않는다.
    const current = matchings.filter(m => shouldPersistMatching(m, carriedOverIds));
    // 화면이 다루지 않는 서버 문서는 비교에서 뺀다 — fetchData 가 편성 대상에서 제외한 문서
    // (예: 등록일이 이 달 이후인 이용자의 과거 문서)는 저장에서도 손대지 않으므로, 세면 저장할
    // 방법이 없는 '영구 미저장' 상태가 된다.
    const viewedIds = new Set(matchings.map(m => m.id));
    const saved = savedMatchings.filter(m => viewedIds.has(m.id));
    if (current.length !== saved.length) return true;
    const toKey = (m: ClassMatching) => JSON.stringify({
      id: m.id.startsWith('temp-') ? '__new__' : m.id,
      beneficiaryId: m.beneficiaryId,
      group: m.group,
      staffId: m.staffId,
      staffIds: [...(m.staffIds ?? [])].sort(),
      staffNameOverride: m.staffNameOverride ?? '',
    });
    const currentKeys = new Set(current.map(toKey));
    const savedKeys = new Set(saved.map(toKey));
    if (currentKeys.size !== savedKeys.size) return true;
    for (const k of currentKeys) if (!savedKeys.has(k)) return true;
    return false;
  }, [deletedMatchingIds, templateDrafts, matchings, savedMatchings, carriedOverIds]);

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
    prevMonthGroups,
    carryOverGroupsFromPrevMonth,
    getGroupStaffIds,
    assignToGroup,
    removeFromGroup,
    setGroupStaffs,
    getGroupStaffNameOverride,
    setGroupStaffNameOverride,
    getBeneficiaryName,
    getTemplateId,
    isTemplateDraft,
    setBeneficiaryTemplate,
    applyTemplateToGroup,
    templateMissingCount,
    carryOverTemplatesFromPrevMonth,
    carryingOver,
    prevMonth,
    nextMonth,
    setYearMonth,
    unassigned,
    filteredUnassigned,
    isDirty,
  };
}
