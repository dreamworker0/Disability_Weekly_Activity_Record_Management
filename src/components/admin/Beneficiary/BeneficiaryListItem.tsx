import { memo } from 'react';
import { Trash2 } from 'lucide-react';
import { getBeneficiaryEmoji } from '../../../lib/emojiUtils';
import { isBeneficiaryTerminated } from '../../../lib/beneficiaryUtils';
import type { Beneficiary } from '../../../types/beneficiary';

interface Props {
  b: Beneficiary;
  isSelected: boolean;
  onSelect: (id: string) => void;
  onToggleActive: (b: Beneficiary, e: React.MouseEvent) => void;
  onDelete: (b: Beneficiary) => void;
}

/** 좌측 당사자 목록의 단일 카드. BeneficiaryManager에서 추출. */
function BeneficiaryListItem({ b, isSelected, onSelect, onToggleActive, onDelete }: Props) {
  const terminated = isBeneficiaryTerminated(b);

  return (
    <div
      role="button"
      tabIndex={0}
      className={`glass-card p-4 hover:shadow-glass-lg transition-all cursor-pointer ${terminated ? 'opacity-80 border-l-4 border-surface-400' : ''} ${isSelected ? 'ring-2 ring-primary-500 bg-primary-50/50 dark:bg-primary-900/20' : ''}`}
      onClick={() => onSelect(b.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(b.id);
        }
      }}
      aria-pressed={isSelected}
    >
      <div className="flex items-center gap-4">
        <div className={`w-10 h-10 rounded-full ${terminated ? 'bg-surface-100 dark:bg-surface-800' : 'bg-primary-50 dark:bg-primary-900/20'} flex items-center justify-center text-xl flex-shrink-0`}>
          {getBeneficiaryEmoji(b.id, b.gender, b.emoji)}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <p className="font-medium text-surface-900 dark:text-surface-100 truncate">{b.name}</p>
            {terminated && <span className="badge badge-neutral text-xs">종결</span>}
            {!b.registrationDate && <span className="badge bg-orange-100 text-orange-600 dark:bg-orange-900/30 dark:text-orange-400 text-xs">등록일자 미설정</span>}
            {terminated && !b.terminationDate && <span className="badge bg-orange-100 text-orange-600 dark:bg-orange-900/30 dark:text-orange-400 text-xs">종결일자 미입력</span>}
          </div>
          <p className="text-sm text-surface-500 truncate">
            {b.birthDate} ({b.gender}) / {b.disabilityType} / {b.allottedHours}시간
            {b.registrationDate ? ` / 등록: ${b.registrationDate}` : ''}
            {b.terminationDate ? ` / 종결: ${b.terminationDate.substring(0, 10)}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <button
            onClick={(e) => onToggleActive(b, e)}
            className={`relative inline-flex h-5 w-9 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 dark:focus:ring-offset-surface-900 ${
              terminated ? 'bg-surface-300 dark:bg-surface-600' : 'bg-primary-500'
            }`}
            role="switch"
            aria-checked={!terminated}
            aria-label={`${b.name} 이용 상태`}
            title={terminated ? '클릭 시 이용 재개 (종결일자 해제)' : '클릭 시 종결 처리 (종결일자는 오늘로 기록)'}
          >
            <span
              aria-hidden="true"
              className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                terminated ? 'translate-x-0' : 'translate-x-4'
              }`}
            />
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); onDelete(b); }}
            className="btn-icon btn-sm text-surface-500 dark:text-surface-400 hover:text-red-500"
            aria-label={`${b.name} 삭제`}
            title="삭제"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

export default memo(BeneficiaryListItem);

