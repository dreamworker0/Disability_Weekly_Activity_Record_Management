import { useState } from 'react';
import { Wand2 } from 'lucide-react';
import type { DailyPlanTemplate } from '../../../types/dailyPlanTemplate';

/**
 * 반 전체에 하루 계획틀을 한 번에 적용하는 컨트롤.
 *
 * 실무에서 한 반은 대개 같은 일과를 쓰므로, 6명이면 6번 고르던 작업이 1번으로 줄어든다.
 * 기본값은 '빈 곳만 채우기' — 개별로 다르게 지정해 둔 이용자를 실수로 덮어쓰지 않게 한다.
 */
export default function GroupTemplateBulkApply({
  templates,
  onApply,
}: {
  templates: DailyPlanTemplate[];
  /** @returns 실제로 변경된 인원 수 */
  onApply: (templateId: string, fillEmptyOnly: boolean) => number;
}) {
  const [templateId, setTemplateId] = useState('');
  const [fillEmptyOnly, setFillEmptyOnly] = useState(true);

  return (
    <div className="px-3 py-2 border-b border-surface-100 dark:border-surface-700 bg-surface-50 dark:bg-surface-800/40 flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <span className="flex items-center gap-1 text-[11px] font-medium text-surface-500 dark:text-surface-400 shrink-0">
        <Wand2 className="w-3 h-3" aria-hidden="true" />
        반 전체 계획틀
      </span>

      <select
        value={templateId}
        onChange={e => setTemplateId(e.target.value)}
        aria-label="반 전체에 적용할 하루 계획틀"
        className="flex-1 min-w-[6.5rem] text-xs py-1 px-1.5 rounded-md border border-surface-200 dark:border-surface-600 bg-white dark:bg-surface-900 text-surface-700 dark:text-surface-200 cursor-pointer focus:outline-none focus:ring-1 focus:ring-primary-500"
      >
        <option value="">계획틀 선택…</option>
        {templates.map(t => (
          <option key={t.id} value={t.id}>{t.label}</option>
        ))}
      </select>

      <label className="flex items-center gap-1 text-[11px] text-surface-500 dark:text-surface-400 cursor-pointer whitespace-nowrap">
        <input
          type="checkbox"
          checked={fillEmptyOnly}
          onChange={e => setFillEmptyOnly(e.target.checked)}
          className="w-3.5 h-3.5 rounded border-surface-300 text-primary-600 focus:ring-primary-500"
        />
        빈 곳만
      </label>

      <button
        onClick={() => onApply(templateId, fillEmptyOnly)}
        disabled={!templateId}
        className="text-xs px-2.5 py-1 rounded-md font-medium bg-primary-500 text-white hover:bg-primary-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0"
      >
        적용
      </button>
    </div>
  );
}
