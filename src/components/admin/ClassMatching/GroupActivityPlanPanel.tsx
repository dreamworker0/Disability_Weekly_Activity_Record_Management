import { useState, useEffect, useId } from 'react';
import { X, Loader2, Save } from 'lucide-react';
import { useToast } from '../../../hooks/useToast';
import { getActivityPlansByDateAndGroup, replaceGroupActivityPlansBatch } from '../../../lib/firestore/activityPlans';
import { getBeneficiaryEmoji } from '../../../lib/emojiUtils';
import type { ActivityPlan } from '../../../types/activityPlan';
import type { Beneficiary } from '../../../types/beneficiary';
import type { ClassMatching } from '../../../types/classMatching';
import type { DailyPlanTemplate, DailyPlanTemplateSlot } from '../../../types/dailyPlanTemplate';
import { getSlotsForDate } from '../../../types/dailyPlanTemplate';
import { getPrograms } from '../../../lib/firestore/programs';
import type { Program } from '../../../types/program';
import { logger } from '../../../lib/logger';

export default function GroupActivityPlanPanel({
  group,
  date,
  onDateChange,
  groupMembers,
  beneficiaries,
  templates,
  getTemplateId,
  orgId,
  uid,
  onClose,
}: {
  group: string;
  date: string;
  onDateChange: (d: string) => void;
  groupMembers: ClassMatching[];
  beneficiaries: Beneficiary[];
  templates: DailyPlanTemplate[];
  /** 반별 매칭 화면에서 방금 고른(아직 미저장) 계획틀도 반영되도록 부모가 해석해 준다 */
  getTemplateId: (beneficiaryId: string) => string;
  orgId: string;
  uid: string;
  onClose: () => void;
}) {
  const { showToast } = useToast();
  const baseId = useId();
  const [programs, setPrograms] = useState<Record<string, Record<string, string>>>({});
  const [programObjects, setProgramObjects] = useState<Program[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!orgId) return;
    getPrograms(orgId)
      .then(setProgramObjects)
      .catch(err => logger.error('[GroupActivityPlanPanel] 프로그램 목록 조회 실패', err));
  }, [orgId]);

  useEffect(() => {
    if (!orgId || !date || !group) return;
    setLoading(true);
    getActivityPlansByDateAndGroup(orgId, date, group)
      .then((existing: ActivityPlan[]) => {
        const map: Record<string, Record<string, string>> = {};
        // '일괄 입력' 등은 beneficiaryId 없이 반 단위(반 공통)로 저장한다.
        // 이용자 미지정 문서는 슬롯별로 따로 모아 두었다가 폴백으로 사용한다.
        const commonBySlot: Record<string, string> = {};
        existing.forEach(plan => {
          if (!plan.timeSlot) return;
          if (plan.beneficiaryId) {
            if (!map[plan.beneficiaryId]) map[plan.beneficiaryId] = {};
            map[plan.beneficiaryId][plan.timeSlot] = plan.program || '';
          } else {
            commonBySlot[plan.timeSlot] = plan.program || '';
          }
        });
        // 이용자별 값이 없는 슬롯은 반 공통 값으로 폴백해 모든 멤버에 펼친다.
        // (렌더가 아닌 map 자체에 채워 넣어, 저장 시 이용자 단위로 정착되게 한다.)
        if (Object.keys(commonBySlot).length > 0) {
          groupMembers.forEach(m => {
            if (!map[m.beneficiaryId]) map[m.beneficiaryId] = {};
            Object.entries(commonBySlot).forEach(([slot, prog]) => {
              if (map[m.beneficiaryId][slot] === undefined) {
                map[m.beneficiaryId][slot] = prog;
              }
            });
          });
        }
        setPrograms(map);
      })
      .catch(() => showToast('기존 일정을 불러오지 못했습니다.', 'error'))
      .finally(() => setLoading(false));
    // group+date 가 바뀌면 부모에서 key로 재마운트되므로 groupMembers 는 deps 에서 제외한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, date, group]);

  const handleChange = (beneficiaryId: string, slotName: string, value: string) => {
    setPrograms(prev => ({
      ...prev,
      [beneficiaryId]: { ...(prev[beneficiaryId] || {}), [slotName]: value },
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const plans: Parameters<typeof replaceGroupActivityPlansBatch>[3] = [];
      groupMembers.forEach(m => {
        const ben = beneficiaries.find(b => b.id === m.beneficiaryId);
        if (!ben) return;
        const tmpl = templates.find(t => t.id === getTemplateId(ben.id));
        if (!tmpl) return;
        getSlotsForDate(tmpl, date).forEach((slot: DailyPlanTemplateSlot) => {
          const prog = programs[ben.id]?.[slot.name] || '';
          if (prog) {
            plans.push({
              date,
              group,
              beneficiaryId: ben.id,
              timeSlot: slot.name,
              program: prog,
              status: 'planned' as const,
            });
          }
        });
      });
      await replaceGroupActivityPlansBatch(orgId, date, group, plans, uid);
      showToast('일정이 저장되었습니다.', 'success');
    } catch {
      showToast('저장에 실패했습니다.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const membersWithTemplate = groupMembers.filter(m => !!getTemplateId(m.beneficiaryId));
  const membersWithoutTemplate = groupMembers.filter(m => !getTemplateId(m.beneficiaryId));

  return (
    <div className="card overflow-hidden flex flex-col lg:sticky lg:top-4 max-h-[calc(100vh-6rem)] animate-fade-in">
      {/* 헤더 */}
      <div className="px-4 py-3 border-b border-surface-100 dark:border-surface-700 flex items-center justify-between bg-primary-50 dark:bg-primary-900/20 shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-primary-500 flex items-center justify-center text-white text-xs font-bold shrink-0">
            {group.charAt(0)}
          </div>
          <div>
            <h3 className="font-bold text-surface-900 dark:text-surface-50 text-sm">{group} 일정 입력</h3>
            <p className="text-xs text-surface-500 dark:text-surface-400 mt-0.5">이용자별 계획틀에 프로그램을 입력하세요</p>
          </div>
        </div>
        <button
          onClick={onClose}
          aria-label="닫기"
          className="text-surface-500 dark:text-surface-400 hover:text-surface-600 dark:hover:text-surface-200 p-1.5 rounded-lg hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* 날짜 선택 */}
      <div className="px-4 py-3 border-b border-surface-100 dark:border-surface-700 shrink-0">
        <label htmlFor={`${baseId}-date`} className="text-xs font-medium text-surface-600 dark:text-surface-400 mb-1 block">날짜 선택</label>
        <input
          id={`${baseId}-date`}
          type="date"
          className="input w-full py-1.5 text-sm"
          value={date}
          onChange={e => onDateChange(e.target.value)}
        />
      </div>

      {/* 이용자별 슬롯 입력 */}
      <div className="overflow-y-auto flex-1 p-3 space-y-3">
        {loading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="w-6 h-6 animate-spin text-primary-500" />
          </div>
        ) : groupMembers.length === 0 ? (
          <p className="text-center text-sm text-surface-500 dark:text-surface-400 py-8">배정된 이용자가 없습니다.</p>
        ) : (
          <>
            {membersWithTemplate.map(m => {
              const ben = beneficiaries.find(b => b.id === m.beneficiaryId);
              if (!ben) return null;
              const tmpl = templates.find(t => t.id === getTemplateId(ben.id));
              if (!tmpl) return null;
              const emoji = getBeneficiaryEmoji(ben.id, ben.gender);
              return (
                <div key={ben.id} className="rounded-xl border border-surface-100 dark:border-surface-700 bg-surface-50 dark:bg-surface-800/40 overflow-hidden">
                  <div className="px-3 py-2 bg-white dark:bg-surface-800 border-b border-surface-100 dark:border-surface-700 flex items-center gap-2">
                    <span className="text-base leading-none">{emoji}</span>
                    <span className="font-semibold text-sm text-surface-800 dark:text-surface-100">{ben.name}</span>
                    <span className="text-xs text-surface-500 dark:text-surface-400 bg-surface-100 dark:bg-surface-700 px-1.5 py-0.5 rounded-full ml-auto">{tmpl.label}</span>
                  </div>
                  <div className="divide-y divide-surface-100 dark:divide-surface-700">
                    {getSlotsForDate(tmpl, date).map((slot: DailyPlanTemplateSlot) => (
                      <div key={slot.id} className="flex items-center gap-2 px-3 py-2">
                        <div className="min-w-[72px]">
                          <span className="text-xs font-medium text-surface-600 dark:text-surface-300">{slot.name}</span>
                          <p className="text-[10px] text-surface-500 dark:text-surface-400">{slot.startTime}–{slot.endTime}</p>
                        </div>
                        <input
                          type="text"
                          list="group-panel-program-list"
                          placeholder="프로그램명"
                          className="input flex-1 py-1 text-xs"
                          value={programs[ben.id]?.[slot.name] || ''}
                          onChange={e => handleChange(ben.id, slot.name, e.target.value)}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}

            {membersWithoutTemplate.length > 0 && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-800/40 bg-amber-50 dark:bg-amber-900/20 p-3">
                <p className="text-xs font-medium text-amber-700 dark:text-amber-400 mb-1.5">⚠️ 하루 계획틀 미지정 이용자</p>
                <div className="flex flex-wrap gap-1">
                  {membersWithoutTemplate.map(m => {
                    const ben = beneficiaries.find(b => b.id === m.beneficiaryId);
                    return (
                      <span key={m.id} className="text-xs bg-white dark:bg-surface-800 border border-amber-200 dark:border-amber-700 text-amber-700 dark:text-amber-300 px-2 py-0.5 rounded-full">
                        {ben?.name || m.beneficiaryId}
                      </span>
                    );
                  })}
                </div>
                {/* 이 필드를 지정할 수 있는 곳은 반별 매칭의 반 카드뿐이다 (이용자 관리에는 없음) */}
                <p className="text-[10px] text-amber-500 mt-1.5">왼쪽 반 카드에서 이름 옆 계획틀을 지정하면 입력할 수 있습니다.</p>
              </div>
            )}
          </>
        )}
      </div>

      <div className="px-4 py-3 border-t border-surface-100 dark:border-surface-700 bg-surface-50 dark:bg-surface-800/30 flex gap-2 shrink-0">
        <button onClick={onClose} className="btn btn-outline flex-1 py-1.5 text-sm" disabled={saving}>
          취소
        </button>
        <button onClick={handleSave} className="btn btn-primary flex-1 py-1.5 text-sm" disabled={saving || loading}>
          {saving ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : <Save className="w-4 h-4 mr-1.5" />}
          저장
        </button>
      </div>

      <datalist id="group-panel-program-list">
        {programObjects.map(p => (
          <option key={p.id} value={p.subCategory}>
            {p.mainCategory ? `[${p.mainCategory}]` : ''}
          </option>
        ))}
      </datalist>
    </div>
  );
}
