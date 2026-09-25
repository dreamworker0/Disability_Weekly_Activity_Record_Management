import { X } from 'lucide-react';
import type { DailyPlanTemplate } from '../../../types/dailyPlanTemplate';

/**
 * 반 카드 안의 이용자 한 줄.
 *
 * 계획틀 셀렉트를 칩에 상시 노출하는 것이 핵심이다 — 예전에는 이름을 눌러 패널을 열고
 * 연필 버튼까지 눌러야 계획틀이 나와서, 화면만 봐서는 무엇을 해야 하는지 알 수 없었다.
 * 미지정은 앰버 점선으로 스스로 눈에 띄게 한다.
 */
export default function BeneficiaryChip({
  name,
  emoji,
  templates,
  templateId,
  isDraft,
  onTemplateChange,
  onEdit,
  onRemove,
}: {
  name: string;
  emoji: string;
  templates: DailyPlanTemplate[];
  templateId: string;
  /** 미저장 초안 여부 — 상단 저장 버튼을 눌러야 반영된다는 신호 */
  isDraft: boolean;
  onTemplateChange: (templateId: string) => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const unset = !templateId;

  return (
    /* flex-wrap: 카드 폭이 아주 좁으면(오른쪽 패널이 열린 태블릿 등) 셀렉트가 다음 줄로 내려간다 — 이름이 잘리는 것보다 낫다 */
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 pl-2 pr-1 py-1 bg-white dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-lg shadow-sm">
      {/* 이름은 어떤 폭에서도 사라지면 안 된다 — 최소 폭을 확보하고, 공간이 부족하면 셀렉트가 먼저 줄어든다 */}
      <button
        onClick={onEdit}
        className="flex items-center gap-1.5 min-w-[4.5rem] flex-1 text-sm text-surface-800 dark:text-surface-200 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
        title={`${name} 특이사항·시비 정보`}
      >
        <span className="text-base leading-none shrink-0">{emoji}</span>
        <span className="truncate">{name}</span>
      </button>

      {isDraft && (
        <span
          className="text-orange-500 dark:text-orange-400 text-[10px] leading-none shrink-0"
          title="미저장 — 상단 저장 버튼을 눌러 주세요"
          aria-label="미저장 변경"
        >
          ●
        </span>
      )}

      <select
        value={templateId}
        onChange={e => onTemplateChange(e.target.value)}
        aria-label={`${name} 하루 계획틀`}
        title={`${name} 하루 계획틀`}
        className={`shrink min-w-[4rem] basis-[5.5rem] grow text-xs py-1 pl-1.5 pr-0.5 rounded-md cursor-pointer focus:outline-none focus:ring-1 focus:ring-primary-500 ${
          unset
            ? 'border border-dashed border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-300'
            : 'border border-surface-200 dark:border-surface-600 bg-surface-50 dark:bg-surface-900 text-surface-700 dark:text-surface-200'
        }`}
      >
        <option value="" className="bg-white dark:bg-surface-800 text-surface-900 dark:text-surface-100">
          {unset ? '+ 계획틀 지정' : '— 미지정 —'}
        </option>
        {templates.map(t => (
          <option
            key={t.id}
            value={t.id}
            className="bg-white dark:bg-surface-800 text-surface-900 dark:text-surface-100"
          >
            {t.label}
          </option>
        ))}
      </select>

      <button
        onClick={onRemove}
        className="w-5 h-5 shrink-0 ml-auto rounded-full flex items-center justify-center text-surface-500 dark:text-surface-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors"
        aria-label={`${name} 반 배정 해제`}
        title="배정 해제"
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  );
}
