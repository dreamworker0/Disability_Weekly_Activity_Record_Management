import { Clock, Users } from 'lucide-react';
import { hasWeekdayOverrides, type DailyPlanTemplate } from '../../../types/dailyPlanTemplate';

interface Props {
  templates: DailyPlanTemplate[];
  /** templateId → 연결된 이용자 이름 목록 */
  usageMap: Record<string, string[]>;
  selectedId: string;
  onSelect: (id: string) => void;
}

/**
 * 하루 계획틀 이름 목록(좌측 패널).
 * 이름을 누르면 우측 상세 패널에 해당 계획틀의 시간표가 표시된다.
 * 목록은 이미 이름 가나다순으로 정렬된 상태로 전달된다(getDailyPlanTemplates).
 */
export default function DailyPlanTemplateList({ templates, usageMap, selectedId, onSelect }: Props) {
  return (
    <div className="glass-card p-3 lg:sticky lg:top-4">
      <div className="flex items-center justify-between px-1 pb-2 mb-1 border-b border-surface-100 dark:border-surface-700/50">
        <span className="text-sm font-semibold text-surface-600 dark:text-surface-300">계획틀 목록</span>
        <span className="text-xs text-surface-500 dark:text-surface-400">{templates.length}개</span>
      </div>
      <ul
        aria-label="하루 계획틀 목록"
        className="flex flex-col gap-1 max-h-64 lg:max-h-[calc(100vh-18rem)] overflow-y-auto"
      >
        {templates.map(tmpl => {
          const isSelected = tmpl.id === selectedId;
          const usageCount = (usageMap[tmpl.id] ?? []).length;
          const slotCount = hasWeekdayOverrides(tmpl)
            ? Object.values(tmpl.slotsByWeekday ?? {}).reduce((sum, arr) => sum + (arr?.length ?? 0), 0)
            : tmpl.slots.length;
          return (
            <li key={tmpl.id}>
              <button
                type="button"
                onClick={() => onSelect(tmpl.id)}
                aria-current={isSelected ? 'true' : undefined}
                aria-label={`${tmpl.label} 계획틀 상세 보기, 연결된 이용자 ${usageCount}명`}
                className={`w-full text-left px-3 py-2.5 rounded-xl border transition-all ${
                  isSelected
                    ? 'bg-primary-50 dark:bg-primary-900/30 border-primary-300 dark:border-primary-700 shadow-sm'
                    : 'bg-transparent border-transparent hover:bg-surface-50 dark:hover:bg-surface-800/60 hover:border-surface-200 dark:hover:border-surface-700'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`flex-1 truncate font-semibold ${
                      isSelected
                        ? 'text-primary-700 dark:text-primary-300'
                        : 'text-surface-800 dark:text-surface-200'
                    }`}
                  >
                    {tmpl.label}
                  </span>
                  {hasWeekdayOverrides(tmpl) && (
                    <span
                      className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50"
                      title="요일별로 다른 시간표를 사용합니다."
                    >
                      요일별
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 mt-1 text-[11px] text-surface-500 dark:text-surface-400">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" aria-hidden="true" />
                    {slotCount}개 항목
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Users className="w-3 h-3" aria-hidden="true" />
                    {usageCount}명
                  </span>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
