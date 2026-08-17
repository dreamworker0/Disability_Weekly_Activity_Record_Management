/**
 * DailyPlanTemplateManager — 하루 계획틀 관리 페이지
 */
import { useState, useEffect, useCallback, useMemo } from 'react';
import { Clock, Plus } from 'lucide-react';
import { toast } from '../../lib/notify';
import { useAuth } from '../../hooks/useAuth';
import { useConfirm } from '../../hooks/useConfirm';
import {
  getDailyPlanTemplates,
  addDailyPlanTemplate,
  updateDailyPlanTemplate,
  deleteDailyPlanTemplate,
  getBeneficiaries,
  getOrganization,
  getScheduleSettings,
} from '../../lib/firestore';
import { resolveExclusionSettings } from '../../lib/utils/workingDayUtils';
import { getBeneficiaryMonthlyActivitiesByMonth } from '../../lib/firestore/beneficiaryMonthlyActivities';
import { format } from 'date-fns';
import type { DailyPlanTemplate, DailyPlanTemplateSlot, SlotsByWeekday, Weekday } from '../../types/dailyPlanTemplate';
import { WEEKDAY_ORDER } from '../../types/dailyPlanTemplate';
import DailyPlanTemplateModal from './DailyPlanTemplateModal';
import DailyPlanTemplateList from './DailyPlanTemplate/DailyPlanTemplateList';
import DailyPlanTemplateDetail from './DailyPlanTemplate/DailyPlanTemplateDetail';
import type { DailyPlanTemplateItem, DailyPlanTemplateSaveData, SlotsByWeekdayItems } from './DailyPlanTemplate/types';

// DailyPlanTemplateSlot ↔ DailyPlanTemplateItem 변환 (모달 재사용)
function toModalItems(slots: DailyPlanTemplateSlot[]): DailyPlanTemplateItem[] {
  return slots.map(s => ({ id: s.id, name: s.name, startTime: s.startTime, endTime: s.endTime }));
}
function fromModalItems(items: DailyPlanTemplateItem[]): DailyPlanTemplateSlot[] {
  return items.map(i => ({ id: i.id, name: i.name, startTime: i.startTime, endTime: i.endTime }));
}
function toModalWeekdayItems(map: SlotsByWeekday | undefined): SlotsByWeekdayItems | undefined {
  if (!map) return undefined;
  const out: SlotsByWeekdayItems = {};
  for (const w of WEEKDAY_ORDER) {
    const arr = map[w];
    if (arr && arr.length > 0) out[w] = toModalItems(arr);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
function fromModalWeekdayItems(map: SlotsByWeekdayItems | undefined): SlotsByWeekday | undefined {
  if (!map) return undefined;
  const out: SlotsByWeekday = {};
  for (const w of WEEKDAY_ORDER) {
    const arr = map[w];
    if (arr && arr.length > 0) out[w] = fromModalItems(arr);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export default function DailyPlanTemplateManager() {
  const { userData } = useAuth();
  const { confirm } = useConfirm();
  const orgId = userData?.organizationId ?? '';

  const [templates, setTemplates] = useState<DailyPlanTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  // 기관 기존 dailyPlanTemplate 슬롯 (마이그레이션 소스)
  const [legacySlots, setLegacySlots] = useState<DailyPlanTemplateSlot[]>([]);
  // 이용자별 사용 현황: templateId → 이용자 이름 목록
  const [usageMap, setUsageMap] = useState<Record<string, string[]>>({});
  // 좌측 목록에서 선택된 계획틀 (우측 상세 패널에 표시)
  const [selectedId, setSelectedId] = useState('');

  // 모달 상태
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<DailyPlanTemplate | null>(null);
  // 새 계획틀 이름 입력
  const [newLabel, setNewLabel] = useState('');
  const [showLabelInput, setShowLabelInput] = useState(false);
  /** 기관 설정상 운영하지 않는 요일 (주말 제외 설정이면 토·일) */
  const [nonWorkingWeekdays, setNonWorkingWeekdays] = useState<Weekday[]>([]);

  const load = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    try {
      const currentMonth = format(new Date(), 'yyyy-MM');
      const [tmplList, benList, org, monthlyActs, schedules] = await Promise.all([
        getDailyPlanTemplates(orgId),
        getBeneficiaries(orgId),
        getOrganization(orgId),
        getBeneficiaryMonthlyActivitiesByMonth(orgId, currentMonth),
        getScheduleSettings(orgId),
      ]);
      setTemplates(tmplList);
      // 주말을 제외한 기관에는 계획틀에서도 토·일을 열어 두지 않는다 — 그 요일 시간표를
      // 만들어도 활동계획이 생성되지 않아 헛일이 된다. 판정은 달력·일괄생성과 같은 기준.
      const { excludeWeekends } = resolveExclusionSettings(schedules, currentMonth, {
        excludeWeekends: org?.excludeWeekends,
        excludeHolidays: org?.excludeHolidays,
      });
      setNonWorkingWeekdays(excludeWeekends ? [6, 0] : []);
      // 기존 organization.dailyPlanTemplate 슬롯 저장
      const legacy = (org?.dailyPlanTemplate ?? []).map(s => ({
        id: s.id,
        name: s.name,
        startTime: s.startTime,
        endTime: s.endTime,
      }));
      setLegacySlots(legacy);
      // 이용자별 사용 현황 집계
      const map: Record<string, string[]> = {};
      benList.forEach(b => {
        const act = monthlyActs.find(m => m.beneficiaryId === b.id);
        if (act?.dailyPlanTemplateId) {
          if (!map[act.dailyPlanTemplateId]) map[act.dailyPlanTemplateId] = [];
          map[act.dailyPlanTemplateId].push(b.name);
        }
      });
      setUsageMap(map);
    } catch {
      toast.error('계획틀 목록을 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  // 선택 보정 — 삭제·최초 로드로 선택이 비어 있으면 첫 계획틀을 선택한다.
  useEffect(() => {
    if (templates.length === 0) {
      if (selectedId) setSelectedId('');
      return;
    }
    if (!templates.some(t => t.id === selectedId)) setSelectedId(templates[0].id);
  }, [templates, selectedId]);

  const selectedTemplate = useMemo(
    () => templates.find(t => t.id === selectedId) ?? null,
    [templates, selectedId],
  );

  // 기존 기관 설정(dailyPlanTemplate)을 새 계획틀로 가져오기
  const handleImportLegacy = async () => {
    if (legacySlots.length === 0) {
      toast.error('가져올 기존 설정이 없습니다.');
      return;
    }
    
    // 중복되지 않는 고유한 이름 동적 계산
    const baseLabel = '기본형';
    let targetLabel = baseLabel;
    let counter = 1;
    while (templates.some(t => t.label === targetLabel)) {
      targetLabel = `${baseLabel}_백업${counter > 1 ? `(${counter})` : ''}`;
      counter++;
    }
    
    const ok = await confirm({
      title: '기존 설정 가져오기',
      message: `기존에 설정된 ${legacySlots.length}개 항목을 '${targetLabel}' 계획틀로 추가할까요?`,
      confirmText: '추가',
    });
    if (!ok) return;
    try {
      const newId = await addDailyPlanTemplate(orgId, { label: targetLabel, slots: legacySlots });
      setSelectedId(newId);
      toast.success(`'${targetLabel}' 계획틀이 추가되었습니다.`);
      await load();
    } catch {
      toast.error('가져오기에 실패했습니다.');
    }
  };

  // 계획틀 이름 확인 후 모달 열기 (신규)
  const handleAddClick = () => {
    setNewLabel('');
    setShowLabelInput(true);
  };

  const handleLabelConfirm = () => {
    const label = newLabel.trim();
    if (!label) { toast.error('계획틀 이름을 입력해주세요.'); return; }
    if (templates.some(t => t.label === label)) {
      toast.error(`이미 '${label}' 이름의 계획틀이 존재합니다.`);
      return;
    }
    setEditingTemplate({
      id: '',
      orgId,
      label,
      slots: [],
      slotsByWeekday: undefined,
      createdAt: '',
      updatedAt: '',
    });
    setShowLabelInput(false);
    setModalOpen(true);
  };

  // 수정 버튼
  const handleEditClick = (tmpl: DailyPlanTemplate) => {
    setEditingTemplate(tmpl);
    setModalOpen(true);
  };

  // 모달에서 저장
  const handleSave = async (data: DailyPlanTemplateSaveData) => {
    if (!editingTemplate) return;
    const slots = fromModalItems(data.slots);
    const slotsByWeekday = fromModalWeekdayItems(data.slotsByWeekday);
    if (editingTemplate.id === '') {
      // 신규 — 저장 직후 좌측 목록에서 새 계획틀이 선택되도록 한다.
      const newId = await addDailyPlanTemplate(orgId, { label: editingTemplate.label, slots, slotsByWeekday });
      setSelectedId(newId);
      toast.success(`'${editingTemplate.label}' 계획틀이 추가되었습니다.`);
    } else {
      // 수정 — slotsByWeekday는 항상 전달하여 override 제거도 반영
      await updateDailyPlanTemplate(orgId, editingTemplate.id, { slots, slotsByWeekday });
      toast.success('계획틀이 수정되었습니다.');
    }
    await load();
  };

  // 계획틀 이름 수정 (인라인)
  const handleLabelChange = async (tmpl: DailyPlanTemplate, target: HTMLInputElement) => {
    const trimmed = target.value.trim();
    if (!trimmed || trimmed === tmpl.label) {
      target.value = tmpl.label;
      return;
    }
    if (templates.some(t => t.id !== tmpl.id && t.label === trimmed)) {
      toast.error(`이미 '${trimmed}' 이름의 계획틀이 존재합니다.`);
      target.value = tmpl.label;
      return;
    }
    try {
      await updateDailyPlanTemplate(orgId, tmpl.id, { label: trimmed });
      toast.success('이름이 변경되었습니다.');
      await load();
    } catch {
      toast.error('이름 변경에 실패했습니다.');
      target.value = tmpl.label;
    }
  };

  // 삭제
  const handleDelete = async (tmpl: DailyPlanTemplate) => {
    // usageMap 은 이번 달만 센다. 지난달에만 쓰인 계획틀은 여기서 0명으로 보이므로
    // "연결 없음" 이라고 단정하지 않는다 — 실제 해제는 저장 계층이 전 기간에 대해 한다.
    const usageCount = (usageMap[tmpl.id] ?? []).length;
    const confirmMsg = usageCount > 0
      ? `'${tmpl.label}' 계획틀은 이번 달 ${usageCount}명의 이용자에게 연결되어 있습니다.\n삭제하면 지난 달을 포함한 모든 연결이 해제됩니다. 계속할까요?`
      : `'${tmpl.label}' 계획틀을 삭제할까요?\n지난 달에 연결된 이용자가 있다면 그 연결도 함께 해제됩니다.`;
    const ok = await confirm({
      title: '계획틀 삭제',
      message: confirmMsg,
      confirmText: '삭제',
      confirmColor: 'danger',
    });
    if (!ok) return;
    try {
      const clearedLinks = await deleteDailyPlanTemplate(orgId, tmpl.id);
      toast.success(
        clearedLinks > 0
          ? `삭제되었습니다. 연결된 이용자 ${clearedLinks}건의 계획틀 연결도 해제했습니다.`
          : '삭제되었습니다.'
      );
      await load();
    } catch {
      toast.error('삭제에 실패했습니다.');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-8 h-8 spinner" />
      </div>
    );
  }

  return (
    <div className="animate-fade-in">
      {/* 페이지 헤더 */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
            <Clock className="w-6 h-6 text-primary-500" />
            하루 계획틀 관리
          </h1>
          <p className="text-sm text-surface-500 dark:text-surface-400 mt-1">
            기관에서 사용할 하루 시간표를 여러 개 만들고, 이용자별로 연결하세요.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {legacySlots.length > 0 && (
            <button
              onClick={handleImportLegacy}
              className="btn btn-outline flex items-center gap-2"
              id="import-legacy-daily-plan-btn"
              title="활동계획 관리에 입력된 기존 설정을 가져옵니다."
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3" />
              </svg>
              기존 설정 가져오기 ({legacySlots.length}개)
            </button>
          )}
          <button
            onClick={handleAddClick}
            className="btn btn-primary flex items-center gap-2"
            id="add-daily-plan-template-btn"
          >
            <Plus className="w-4 h-4" />
            새 계획틀 추가
          </button>
        </div>
      </div>

      {/* 이름 입력 인라인 폼 */}
      {showLabelInput && (
        <div className="glass-card p-4 mb-4 flex items-center gap-3 animate-fade-in">
          <Clock className="w-5 h-5 text-primary-400 shrink-0" />
          <input
            type="text"
            className="input flex-1"
            placeholder="계획틀 이름 (예: 기본형, 오전반, 단시간형)"
            value={newLabel}
            onChange={e => setNewLabel(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') handleLabelConfirm(); if (e.key === 'Escape') setShowLabelInput(false); }}
            autoFocus
          />
          <button onClick={handleLabelConfirm} className="btn btn-primary btn-sm">다음 →</button>
          <button onClick={() => setShowLabelInput(false)} className="btn btn-outline btn-sm">취소</button>
        </div>
      )}

      {/* 계획틀 목록 */}
      {templates.length === 0 ? (
        <div className="glass-card p-12 text-center text-surface-400 dark:text-surface-500">
          <Clock className="w-12 h-12 mx-auto mb-4 opacity-30" />
          <p className="text-base font-medium mb-1">등록된 계획틀이 없습니다.</p>
          {legacySlots.length > 0 ? (
            <div className="mt-4 space-y-2">
              <p className="text-sm">활동계획 관리에 입력된 기존 시간표({legacySlots.length}개 항목)를 바로 가져올 수 있습니다.</p>
              <button
                onClick={handleImportLegacy}
                className="btn btn-primary mx-auto flex items-center gap-2"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3" />
                </svg>
                기존 설정 가져와서 기본형으로 추가하기
              </button>
            </div>
          ) : (
            <p className="text-sm">위의 ‘새 계획틀 추가’ 버튼으로 첫 번째 계획틀을 만들어보세요.</p>
          )}
        </div>
      ) : (
        /* 좌: 계획틀명 목록 / 우: 선택한 계획틀의 상세 일정 */
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(200px,260px)_1fr] gap-4 items-start">
          <DailyPlanTemplateList
            templates={templates}
            usageMap={usageMap}
            selectedId={selectedId}
            onSelect={setSelectedId}
          />
          {selectedTemplate ? (
            <DailyPlanTemplateDetail
              tmpl={selectedTemplate}
              users={usageMap[selectedTemplate.id] ?? []}
              handleLabelChange={handleLabelChange}
              handleEditClick={handleEditClick}
              handleDelete={handleDelete}
            />
          ) : (
            <div className="glass-card p-12 text-center text-surface-400 dark:text-surface-500">
              <Clock className="w-10 h-10 mx-auto mb-3 opacity-30" aria-hidden="true" />
              <p className="text-sm">왼쪽 목록에서 계획틀을 선택하면 상세 일정이 표시됩니다.</p>
            </div>
          )}
        </div>
      )}

      {/* 슬롯 편집 모달 (기존 컴포넌트 재사용) */}
      {editingTemplate && (
        <DailyPlanTemplateModal
          key={editingTemplate.id || 'new'}
          isOpen={modalOpen}
          onClose={() => { setModalOpen(false); setEditingTemplate(null); }}
          templates={toModalItems(editingTemplate.slots)}
          slotsByWeekday={toModalWeekdayItems(editingTemplate.slotsByWeekday)}
          nonWorkingWeekdays={nonWorkingWeekdays}
          onSave={handleSave}
        />
      )}
    </div>
  );
}
