import { Clock, Pencil, Trash2, Users } from 'lucide-react';
import {
  WEEKDAY_LABELS,
  WEEKDAY_ORDER,
  hasWeekdayOverrides,
  type DailyPlanTemplateSlot,
  type DailyPlanTemplate,
} from '../../../types/dailyPlanTemplate';

interface Props {
  tmpl: DailyPlanTemplate;
  users: string[];
  handleLabelChange: (tmpl: DailyPlanTemplate, target: HTMLInputElement) => void;
  handleEditClick: (tmpl: DailyPlanTemplate) => void;
  handleDelete: (tmpl: DailyPlanTemplate) => void;
}

/** 슬롯 한 줄(순번 · 이름 · 시간). 공통/요일별 두 경로에서 재사용한다. */
function SlotRow({ slot, index, accent }: { slot: DailyPlanTemplateSlot; index: number; accent: 'primary' | 'amber' }) {
  const isAmber = accent === 'amber';
  return (
    <div className="group flex items-center justify-between gap-2 text-sm bg-white/60 dark:bg-surface-800/40 backdrop-blur-sm border border-surface-200/60 dark:border-surface-700/60 rounded-xl px-3 py-2.5 hover:bg-white dark:hover:bg-surface-800 transition-colors">
      <div className="flex items-center gap-3 min-w-0">
        <span
          className={`text-[10px] w-6 h-6 shrink-0 rounded-full flex items-center justify-center font-bold shadow-sm border ${
            isAmber
              ? 'bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 border-amber-100/50 dark:border-amber-800/50'
              : 'bg-primary-50 dark:bg-primary-900/30 text-primary-600 dark:text-primary-400 border-primary-100/50 dark:border-primary-800/50'
          }`}
        >
          {index + 1}
        </span>
        <span className="font-bold text-surface-800 dark:text-surface-200 truncate">{slot.name}</span>
      </div>
      <div className="flex items-center gap-1.5 shrink-0 bg-surface-100/80 dark:bg-surface-900/80 px-2.5 py-1.5 rounded-lg border border-surface-200/50 dark:border-surface-700/50">
        <Clock className="w-3.5 h-3.5 text-surface-500 dark:text-surface-400" aria-hidden="true" />
        <span className="text-xs font-semibold text-surface-600 dark:text-surface-300 font-mono tracking-tight">
          {slot.startTime} <span className="text-surface-500 dark:text-surface-400 font-normal mx-0.5">-</span> {slot.endTime}
        </span>
      </div>
    </div>
  );
}

/**
 * 선택된 하루 계획틀의 상세 일정(우측 패널).
 * 이름 인라인 수정 · 슬롯 편집/삭제 · 연결된 이용자 · 요일별/공통 시간표 표시를 담당한다.
 */
export default function DailyPlanTemplateDetail({ tmpl, users, handleLabelChange, handleEditClick, handleDelete }: Props) {
  const byWeekday = hasWeekdayOverrides(tmpl);

  return (
    <div className="glass-card p-5 flex flex-col gap-4">
      {/* 헤더 — 이름 수정 + 액션 */}
      <div className="flex items-start justify-between gap-2">
        <input
          key={tmpl.id}
          type="text"
          className="text-xl font-bold text-surface-900 dark:text-surface-50 bg-transparent border-b-2 border-transparent hover:border-surface-300 dark:hover:border-surface-600 focus:border-primary-500 focus:outline-none px-1 py-0.5 w-full transition-all"
          defaultValue={tmpl.label}
          onBlur={e => handleLabelChange(tmpl, e.target)}
          title="클릭하여 이름 수정"
          aria-label="계획틀 이름"
        />
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={() => handleEditClick(tmpl)}
            className="btn btn-outline btn-sm flex items-center gap-1.5"
            title="슬롯 편집"
            aria-label={`${tmpl.label} 계획틀 슬롯 편집`}
          >
            <Pencil className="w-4 h-4" aria-hidden="true" />
            <span className="hidden sm:inline">편집</span>
          </button>
          <button
            onClick={() => handleDelete(tmpl)}
            className="p-2 text-surface-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
            title="삭제"
            aria-label={`${tmpl.label} 계획틀 삭제`}
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* 연결된 이용자 */}
      <div className="flex items-start gap-2 flex-wrap px-1">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-surface-500 dark:text-surface-400 shrink-0 mt-0.5">
          <Users className="w-3.5 h-3.5" aria-hidden="true" />
          연결된 이용자 <strong className="text-surface-800 dark:text-surface-200 font-bold">{users.length}</strong>명
        </span>
        {users.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {users.map(name => (
              <span
                key={name}
                className="text-[11px] px-2 py-0.5 rounded-md bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-300 border border-surface-200 dark:border-surface-700"
              >
                {name}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 시간표 */}
      {byWeekday ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
          {WEEKDAY_ORDER.map(w => {
            const daySlots = tmpl.slotsByWeekday?.[w];
            if (!daySlots || daySlots.length === 0) return null;
            return (
              <div key={w}>
                <div className="flex items-center gap-1.5 mb-1.5">
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-md text-[10px] font-bold border bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-200 border-amber-300 dark:border-amber-700 shrink-0">
                    {WEEKDAY_LABELS[w]}
                  </span>
                  <div className="flex-1 h-px bg-surface-200 dark:bg-surface-700" />
                </div>
                <div className="flex flex-col gap-1.5">
                  {daySlots.map((slot, index) => (
                    <SlotRow key={slot.id} slot={slot} index={index} accent="amber" />
                  ))}
                </div>
              </div>
            );
          })}
          {/* 공통 시간표를 쓰는 요일이 남아 있으면 그 시간표도 함께 보여준다 */}
          {tmpl.slots.length > 0 && WEEKDAY_ORDER.some(w => !tmpl.slotsByWeekday?.[w]?.length) && (
            <div>
              <div className="flex items-center gap-1.5 mb-1.5">
                <span className="text-[10px] font-semibold text-surface-500 dark:text-surface-400 shrink-0">기타 요일 (공통)</span>
                <div className="flex-1 h-px bg-surface-200 dark:bg-surface-700" />
              </div>
              <div className="flex flex-col gap-1.5">
                {tmpl.slots.map((slot, index) => (
                  <SlotRow key={slot.id} slot={slot} index={index} accent="primary" />
                ))}
              </div>
            </div>
          )}
        </div>
      ) : tmpl.slots.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-10 px-4 bg-surface-50 dark:bg-surface-800/30 rounded-xl border border-dashed border-surface-200 dark:border-surface-700">
          <Clock className="w-6 h-6 text-surface-300 dark:text-surface-600 mb-2" aria-hidden="true" />
          <p className="text-sm text-surface-500 dark:text-surface-400 text-center">
            슬롯이 없습니다.<br />편집 버튼으로 항목을 추가하세요.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 items-start">
          {tmpl.slots.map((slot, index) => (
            <SlotRow key={slot.id} slot={slot} index={index} accent="primary" />
          ))}
        </div>
      )}
    </div>
  );
}
