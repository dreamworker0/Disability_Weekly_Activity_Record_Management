import { useId } from 'react';
import { Link } from 'react-router-dom';
import { Users, Loader2, Save, Settings, Plus, UserPlus, ClipboardList, AlertTriangle, CalendarClock, History } from 'lucide-react';
import { getBeneficiaryEmoji } from '../../lib/emojiUtils';
import StaffMultiSelect from './ClassMatching/StaffMultiSelect';
import UnassignedChip from './ClassMatching/UnassignedChip';
import AddMemberDropdown from './ClassMatching/AddMemberDropdown';
import BeneficiaryChip from './ClassMatching/BeneficiaryChip';
import GroupTemplateBulkApply from './ClassMatching/GroupTemplateBulkApply';
import BeneficiaryEditModal from './ClassMatching/BeneficiaryEditModal';
import GroupActivityPlanPanel from './ClassMatching/GroupActivityPlanPanel';
import ErrorBoundary from '../common/ErrorBoundary';
import ModalShell from '../common/ModalShell';
import { useClassMatchingManager } from '../../hooks/useClassMatchingManager';
import { useToast } from '../../hooks/useToast';
import useEmployeeMenuPermissions from '../../hooks/useEmployeeMenuPermissions';

function ClassMatchingManager() {
  const { showToast } = useToast();
  // 특이사항·시비는 '이용자 관리' 권한 소유자만 저장할 수 있다(firestore.rules와 동일 기준).
  // 반별 매칭 권한만 위임받은 직원에게 수정 버튼을 보여주면 저장에서 막다른 실패가 난다.
  const { getPermission } = useEmployeeMenuPermissions();
  const canEditBeneficiaryInfo = getPermission('beneficiaries') === 'write';
  const groupManagerTitleId = useId();
  const {
    userData,
    loading,
    saving,
    beneficiaries,
    setBeneficiaries,
    staffs,
    assignableStaffs,
    groups,
    matchings,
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
    setYearMonth,
    unassigned,
    filteredUnassigned,
    isDirty,
  } = useClassMatchingManager();

  /** 'YYYY-MM' 의 전월을 'N월' 로 — 빈 상태 안내와 버튼 문구에 쓴다 */
  const prevMonthLabel = (() => {
    const month = Number(yearMonth.split('-')[1]);
    return `${month === 1 ? 12 : month - 1}월`;
  })();

  const handleCarryOverGroups = async () => {
    const saved = await carryOverGroupsFromPrevMonth();
    if (!saved) return;
    // 지난달 배정(반·담당인력)은 화면에 이월돼 있어 같은 저장에 함께 담긴다 — 그 사실을 알린다.
    showToast('지난달 반 구성과 배정을 이어받았습니다. 필요하면 수정 후 저장하세요.', 'info');
  };

  const handleCarryOver = async () => {
    try {
      const { filled, skippedDeleted, prevCount } = await carryOverTemplatesFromPrevMonth();
      if (filled === 0) {
        showToast(
          prevCount === 0
            ? '전월에 지정된 하루 계획틀이 없습니다.'
            : '전월 계획틀로 채울 수 있는 이용자가 없습니다.',
          'info'
        );
        return;
      }
      const skipped = skippedDeleted > 0 ? ` (${skippedDeleted}명은 전월 계획틀이 삭제되어 제외)` : '';
      showToast(
        `${filled}명에게 전월 계획틀을 불러왔습니다${skipped} — 저장 버튼을 누르면 반영됩니다.`,
        'success'
      );
    } catch {
      showToast('전월 계획틀을 불러오지 못했습니다.', 'error');
    }
  };

  return (
    <div className="space-y-5 animate-fade-in pb-64">
      {/* 헤더 */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div>
          <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-50 flex items-center gap-2">
            <Users className="w-6 h-6 text-primary-500" />
            반별 매칭
          </h1>
          <div className="flex items-center gap-2 mt-1 flex-wrap">
            <p className="text-surface-500 dark:text-surface-400">카드 형태로 반을 구성하고 이용자를 배정합니다.</p>
            {isDirty && (
              <span className="text-xs text-orange-500 dark:text-orange-400 font-medium whitespace-nowrap">● 미저장 변경 있음</span>
            )}
          </div>
        </div>
        <div className="flex gap-2 w-full sm:w-auto items-center shrink-0">
          <button onClick={() => { setLocalGroups([...groups]); setIsGroupManagerOpen(true); }} className="btn btn-outline flex-1 sm:flex-none shadow-sm">
            <Settings className="w-4 h-4 mr-2" /> 반 관리
          </button>
          <button
            onClick={handleSaveAll}
            disabled={saving}
            aria-label="반별 매칭 저장"
            className={`btn flex-1 sm:flex-none shadow-sm ${
              isDirty ? 'btn-primary' : 'btn-outline'
            }`}
          >
            {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />}
            저장
          </button>
        </div>
      </div>

      {/* 월 네비게이션 */}
      <div className="card p-3 flex items-center gap-3">
        <input
          type="month"
          value={yearMonth}
          onChange={(e) => {
            if (e.target.value) setYearMonth(e.target.value);
          }}
          className="input w-auto dark:[color-scheme:dark]"
          aria-label="반별 매칭 기준 월 선택"
        />
        {isDirty && (
          <span className="text-xs bg-orange-100 text-orange-600 dark:bg-orange-900/30 dark:text-orange-400 px-2.5 py-1 rounded-full font-medium whitespace-nowrap">미저장</span>
        )}
      </div>

      {/* 계획틀 상태 안내 — 계획틀이 아예 없으면 만드는 곳으로, 있으면 남은 미지정 인원을 알린다 */}
      {!loading && templates.length === 0 && (
        <div className="card p-3 flex flex-wrap items-center gap-2 border-l-4 border-l-amber-400">
          <CalendarClock className="w-4 h-4 text-amber-500 shrink-0" aria-hidden="true" />
          <p className="text-sm text-surface-700 dark:text-surface-200">
            등록된 <strong>하루 계획틀</strong>이 없습니다. 계획틀을 먼저 만들면 이용자에게 연결할 수 있습니다.
          </p>
          <Link to="/admin/daily-plan-templates" className="btn btn-outline btn-sm text-xs ml-auto">
            하루 계획틀 만들기
          </Link>
        </div>
      )}
      {!loading && templates.length > 0 && templateMissingCount > 0 && (
        <div className="card p-3 flex flex-wrap items-center gap-2 border-l-4 border-l-amber-400" role="status">
          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" aria-hidden="true" />
          <p className="text-sm text-surface-700 dark:text-surface-200">
            하루 계획틀 미지정 <strong className="text-amber-600 dark:text-amber-400">{templateMissingCount}명</strong>
            <span className="text-surface-500 dark:text-surface-400"> — 반 카드에서 이름 옆 계획틀을 지정해 주세요.</span>
          </p>
          {/* 계획틀은 월별 문서라 매달 다시 지정해야 한다 — 전월 값을 초안으로 끌어와 반복 입력을 없앤다 */}
          <button
            onClick={handleCarryOver}
            disabled={carryingOver}
            className="btn btn-outline btn-sm text-xs ml-auto shrink-0"
          >
            {carryingOver
              ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
              : <History className="w-3.5 h-3.5 mr-1.5" />}
            전월 계획틀 불러오기
          </button>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center p-16">
          <Loader2 className="w-8 h-8 animate-spin text-primary-500" />
        </div>
      ) : (
        <div className="flex flex-col lg:flex-row gap-5 items-start">
          {/* 왼쪽: 반 카드 그리드 */}
          <div className="flex-1 min-w-0">
            {groups.length === 0 ? (
              <div className="card p-12 text-center">
                <Users className="w-12 h-12 text-surface-300 dark:text-surface-600 mx-auto mb-3" />
                <p className="text-surface-500 dark:text-surface-400 font-medium">등록된 반이 없습니다.</p>
                <p className="text-sm text-surface-500 dark:text-surface-400 mt-1">
                  {prevMonthGroups.length > 0
                    ? `지난달(${prevMonthLabel})에는 ${prevMonthGroups.join(', ')} 이(가) 있었습니다. 그대로 이어서 쓰거나 새로 추가해 주세요.`
                    : '상단 "반 관리" 버튼으로 반을 먼저 추가해 주세요.'}
                </p>
                <div className="flex flex-wrap gap-2 justify-center mt-4">
                  {/* 지난달 구성을 그대로 잇는 길 — 이 달에 '반 없음'이 명시적으로 저장돼 있으면
                      자동 승계가 되지 않으므로(그 달의 의사를 존중), 버튼으로 되살린다. */}
                  {prevMonthGroups.length > 0 && (
                    <button
                      onClick={handleCarryOverGroups}
                      disabled={saving}
                      className="btn btn-primary"
                      aria-label={`지난달 ${prevMonthLabel} 반 구성 불러오기`}
                    >
                      {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <History className="w-4 h-4 mr-2" />}
                      지난달({prevMonthLabel}) 반 구성 불러오기
                    </button>
                  )}
                  <button
                    onClick={() => { setLocalGroups([]); setIsGroupManagerOpen(true); }}
                    className={prevMonthGroups.length > 0 ? 'btn btn-outline' : 'btn btn-primary'}
                  >
                    <Plus className="w-4 h-4 mr-2" /> 반 추가하기
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {groups.map(group => {
                  const groupMembers = matchings.filter(m => m.group === group);
                  const templateAssignedCount = groupMembers.filter(m => getTemplateId(m.beneficiaryId)).length;
                  const templateComplete = groupMembers.length > 0 && templateAssignedCount === groupMembers.length;
                  return (
                    <div key={group} className="card flex flex-col" style={{overflow: 'visible'}}>
                      {/* 카드 헤더 */}
                      <div
                        role="button"
                        tabIndex={0}
                        aria-label={`${group} 일정 입력`}
                        className="px-4 py-3 bg-primary-50 dark:bg-primary-900/20 border-b border-primary-100 dark:border-primary-800/30 flex items-center justify-between cursor-pointer hover:bg-primary-100 dark:hover:bg-primary-900/30 transition-colors"
                        onClick={() => { setSelectedGroupForPlan(group); setEditingBeneficiary(null); }}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedGroupForPlan(group); setEditingBeneficiary(null); } }}
                        title={`${group} 일정 입력`}
                      >
                        <div className="flex items-center gap-2 flex-wrap min-w-0">
                          <div className="w-7 h-7 shrink-0 rounded-lg bg-primary-500 flex items-center justify-center text-white text-xs font-bold">
                            {group.charAt(0)}
                          </div>
                          <h3 className="font-bold text-surface-900 dark:text-surface-50 truncate">{group}</h3>
                          <span className="text-xs bg-primary-100 dark:bg-primary-900/40 text-primary-600 dark:text-primary-400 px-2 py-0.5 rounded-full whitespace-nowrap shrink-0">
                            {groupMembers.length}명
                          </span>
                          {/* 계획틀 진행도 — 이름을 하나씩 눌러 확인하지 않아도 되게 카드에서 바로 보여준다 */}
                          {groupMembers.length > 0 && (
                            <span
                              className={`text-[11px] px-2 py-0.5 rounded-full font-medium whitespace-nowrap shrink-0 ${
                                templateComplete
                                  ? 'bg-surface-100 dark:bg-surface-700 text-surface-500 dark:text-surface-400'
                                  : 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400'
                              }`}
                              title="하루 계획틀 지정 현황"
                            >
                              계획틀 {templateAssignedCount}/{groupMembers.length}
                              {!templateComplete && ' ⚠'}
                            </span>
                          )}
                        </div>
                        <ClipboardList className="w-4 h-4 shrink-0 text-primary-400 opacity-60 group-hover:opacity-100" />
                      </div>

                      {/* 반 전체 계획틀 일괄 적용 */}
                      {groupMembers.length > 0 && templates.length > 0 && (
                        <GroupTemplateBulkApply
                          templates={templates}
                          onApply={(templateId, fillEmptyOnly) => {
                            const changed = applyTemplateToGroup(group, templateId, fillEmptyOnly);
                            const label = templates.find(t => t.id === templateId)?.label ?? '';
                            showToast(
                              changed === 0
                                ? '변경할 대상이 없습니다.'
                                : `${group} ${changed}명에게 "${label}" 적용 (저장 버튼을 누르면 반영됩니다)`,
                              changed === 0 ? 'info' : 'success'
                            );
                            return changed;
                          }}
                        />
                      )}

                      {/* 이용자 칩 목록 */}
                      <div className="p-3 flex-1">
                        {groupMembers.length === 0 ? (
                          <div className="flex flex-col items-center justify-center py-6 text-surface-500 dark:text-surface-600">
                            <UserPlus className="w-6 h-6 mb-1.5 opacity-50" />
                            <p className="text-xs">아래 미배정 목록에서 추가하세요</p>
                          </div>
                        ) : (
                          /* 한 줄에 한 명 — "계획틀 없는 사람"을 위아래로 훑어 찾기 쉽게 세로 목록으로 둔다 */
                          <div className="flex flex-col gap-1.5">
                            {groupMembers.map(m => {
                              const ben = beneficiaries.find(b => b.id === m.beneficiaryId);
                              const emoji = ben ? getBeneficiaryEmoji(ben.id, ben.gender) : '👤';
                              return (
                                <BeneficiaryChip
                                  key={m.id}
                                  name={getBeneficiaryName(m.beneficiaryId)}
                                  emoji={emoji}
                                  templates={templates}
                                  templateId={getTemplateId(m.beneficiaryId)}
                                  isDraft={isTemplateDraft(m.beneficiaryId)}
                                  onTemplateChange={(templateId) => setBeneficiaryTemplate(m.beneficiaryId, templateId)}
                                  onEdit={() => ben && setEditingBeneficiary(ben)}
                                  onRemove={() => removeFromGroup(m.beneficiaryId)}
                                />
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* 미배정 이용자 추가 드롭다운 */}
                      {unassigned.length > 0 && (
                        <div className="px-3 pb-3">
                          <AddMemberDropdown
                            unassigned={unassigned}
                            getBeneficiaryName={getBeneficiaryName}
                            getBeneficiaryEmoji={(id) => {
                              const b = beneficiaries.find(b => b.id === id);
                              return b ? getBeneficiaryEmoji(id, b.gender) : '👤';
                            }}
                            onAdd={(beneficiaryId) => assignToGroup(beneficiaryId, group)}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* 미배정 이용자 풀 */}
            <div className="mt-5 card overflow-hidden">
              <div className="px-4 py-3 border-b border-surface-100 dark:border-surface-700 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h3 className="font-semibold text-surface-700 dark:text-surface-200 text-sm">미배정 이용자</h3>
                  <span className="text-xs bg-surface-100 dark:bg-surface-700 text-surface-500 dark:text-surface-400 px-2 py-0.5 rounded-full">{unassigned.length}명</span>
                </div>
                <input
                  type="text"
                  value={unassignedSearch}
                  onChange={e => setUnassignedSearch(e.target.value)}
                  placeholder="이름 검색..."
                  className="input text-sm py-1 w-36"
                />
              </div>
              <div className="p-3">
                {filteredUnassigned.length === 0 ? (
                  <p className="text-center text-sm text-surface-500 dark:text-surface-400 py-4">
                    {unassigned.length === 0 ? '모든 이용자가 반에 배정되었습니다. 🎉' : '검색 결과가 없습니다.'}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {filteredUnassigned.map(m => {
                      const ben = beneficiaries.find(b => b.id === m.beneficiaryId);
                      const emoji = ben ? getBeneficiaryEmoji(ben.id, ben.gender) : '👤';
                      return (
                        <UnassignedChip
                          key={m.id}
                          name={getBeneficiaryName(m.beneficiaryId)}
                          emoji={emoji}
                          groups={groups}
                          onAssign={(group) => assignToGroup(m.beneficiaryId, group)}
                          onEdit={() => ben && setEditingBeneficiary(ben)}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 오른쪽: 인력 / 일정 입력 / 당사자 수정 패널 */}
          <div className="w-full lg:w-[360px] xl:w-[400px] shrink-0">
            {editingBeneficiary ? (
              <BeneficiaryEditModal
                key={editingBeneficiary.id + yearMonth}
                beneficiary={editingBeneficiary}
                templates={templates}
                templateId={getTemplateId(editingBeneficiary.id)}
                canEdit={canEditBeneficiaryInfo}
                yearMonth={yearMonth}
                orgId={userData?.organizationId || ''}
                onClose={() => setEditingBeneficiary(null)}
                onBeneficiaryUpdated={(updated) => {
                  setBeneficiaries(prev => prev.map(b => b.id === updated.id ? updated : b));
                  setEditingBeneficiary(updated);
                }}
              />
            ) : selectedGroupForPlan ? (
              <GroupActivityPlanPanel
                key={selectedGroupForPlan + planDate}
                group={selectedGroupForPlan}
                date={planDate}
                onDateChange={setPlanDate}
                groupMembers={matchings.filter(m => m.group === selectedGroupForPlan)}
                beneficiaries={beneficiaries}
                templates={templates}
                getTemplateId={getTemplateId}
                orgId={userData?.organizationId || ''}
                uid={userData?.uid || ''}
                onClose={() => setSelectedGroupForPlan(null)}
              />
            ) : (
              <div className="card lg:sticky lg:top-4" style={{ overflow: 'visible' }}>
                <div className="px-4 py-3 border-b border-surface-100 dark:border-surface-700 flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-primary-500" />
                  <h3 className="font-semibold text-surface-800 dark:text-surface-100 text-sm">반별 담당 인력</h3>
                </div>
                <div className="p-3 space-y-2">
                  {groups.length === 0 ? (
                    <p className="text-xs text-surface-500 dark:text-surface-400 text-center py-4">반을 먼저 추가해 주세요.</p>
                  ) : (
                    groups.map(group => {
                      const groupStaffIds = getGroupStaffIds(group);
                      const memberCount = matchings.filter(m => m.group === group).length;
                      // 배정된 담당자 중 재직(active)이 아닌 인력이 있으면 재배정 안내
                      const needsReassign = groupStaffIds.some(id => {
                        const s = staffs.find(st => st.id === id);
                        // 목록에 없는(삭제된) 담당자도 재배정 필요로 본다
                        return s ? (s.status ?? 'active') !== 'active' : true;
                      });
                      return (
                        <div key={group} className="rounded-xl border border-surface-100 dark:border-surface-700 bg-surface-50 dark:bg-surface-800/40 p-3 space-y-2">
                          <div className="flex items-center gap-2">
                            <div className="w-6 h-6 rounded-md bg-primary-500 flex items-center justify-center text-white text-xs font-bold shrink-0">
                              {group.charAt(0)}
                            </div>
                            <span className="font-medium text-sm text-surface-800 dark:text-surface-100">{group}</span>
                            <span className="text-xs text-surface-500 dark:text-surface-400 ml-auto">{memberCount}명</span>
                          </div>
                          {needsReassign && (
                            <p className="flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400" role="alert">
                              <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                              담당자 퇴사/비활성 — 재배정이 필요합니다
                            </p>
                          )}
                          <StaffMultiSelect
                            value={groupStaffIds}
                            staffs={staffs}
                            assignableStaffs={assignableStaffs}
                            onChange={(newIds) => setGroupStaffs(group, newIds)}
                          />
                          <input
                            type="text"
                            value={getGroupStaffNameOverride(group)}
                            onChange={(e) => setGroupStaffNameOverride(group, e.target.value)}
                            placeholder="미등록 담당자명 (예: 퇴사 직원)"
                            className="w-full text-xs py-1.5 px-2 rounded-lg border border-surface-200 dark:border-surface-700 bg-white dark:bg-surface-900 text-surface-800 dark:text-surface-100 placeholder:text-surface-500 dark:placeholder:text-surface-400 focus:outline-none focus:ring-1 focus:ring-primary-500"
                            title="등록된 직원이 없을 때, 출력지 담당 제공인력 칸에 표시할 이름"
                          />
                        </div>
                      );
                    })
                  )}
                </div>
                <div className="px-3 pb-3">
                  <p className="text-xs text-surface-500 dark:text-surface-400 text-center">반 카드 헤더를 클릭하면 일정을 입력할 수 있습니다.</p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 반 관리 모달 */}
      {/*
       * ⛔ closeOnEsc·closeOnBackdrop 을 의도적으로 끈다(accessibility §3.2 예외) — 반 이름을 편집하는
       *    모달인데 초안 보존 장치가 없어 ESC/바깥 클릭 한 번에 편집 내용이 날아간다.
       *    닫는 경로는 '취소' 버튼만 남긴다(저장 중에는 그것도 막힌다).
       */}
      <ModalShell
        isOpen={isGroupManagerOpen}
        // 저장 중에는 '취소' 버튼처럼 닫히지 않게 막는다.
        onClose={() => { if (!saving) setIsGroupManagerOpen(false); }}
        maxWidthClass="max-w-md"
        containerClassName="max-h-[90vh]"
        ariaLabelledBy={groupManagerTitleId}
      >
            <div className="p-6 border-b border-surface-100 dark:border-surface-800">
              <h2 id={groupManagerTitleId} className="text-xl font-bold text-surface-900 dark:text-surface-50">반 관리</h2>
              <p className="text-sm text-surface-500 mt-1">이용자를 분류할 반 목록을 관리합니다.</p>
              <div className="mt-2 text-xs bg-primary-50 dark:bg-primary-900/30 text-primary-600 dark:text-primary-400 p-2 rounded-lg">
                ℹ️ 여기서 저장한 반 목록은 <strong>{yearMonth.split('-')[0]}년 {Number(yearMonth.split('-')[1])}월</strong>부터 적용됩니다.
                저장을 누르면 바로 반영되며, 화면에 남아 있던 다른 변경사항도 함께 저장됩니다.
              </div>
            </div>
            <div className="p-6 overflow-y-auto">
              <div className="space-y-2 mb-4">
                {localGroups.map((group, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={group}
                      onChange={e => { const next = [...localGroups]; next[idx] = e.target.value; setLocalGroups(next); }}
                      className="input text-sm flex-1"
                      placeholder="반 이름 (예: 햇살반, 청소년부)"
                      aria-label={`반 이름 ${idx + 1}`}
                    />
                    <button
                      onClick={() => setLocalGroups(localGroups.filter((_, i) => i !== idx))}
                      aria-label={group.trim() ? `${group.trim()} 삭제` : `반 ${idx + 1} 삭제`}
                      className="btn-icon btn-sm text-surface-500 dark:text-surface-400 hover:text-red-500"
                    >
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                ))}
              </div>
              <button onClick={() => setLocalGroups([...localGroups, ''])} className="btn btn-outline w-full border-dashed">
                + 반 추가
              </button>
            </div>
            <div className="p-6 border-t border-surface-100 dark:border-surface-800 flex justify-end gap-2 bg-surface-50 dark:bg-surface-800/30">
              <button onClick={() => setIsGroupManagerOpen(false)} disabled={saving} className="btn btn-ghost">취소</button>
              <button onClick={handleSaveGroups} disabled={saving} aria-label="반 목록 저장" className="btn btn-primary">
                {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                저장
              </button>
            </div>
      </ModalShell>
    </div>
  );
}

export default function ClassMatchingManagerWrapped() {
  return (
    <ErrorBoundary>
      <ClassMatchingManager />
    </ErrorBoundary>
  );
}
