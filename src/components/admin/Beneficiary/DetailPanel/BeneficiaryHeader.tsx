import React from 'react';
import { getBeneficiaryEmoji } from '../../../../lib/emojiUtils';
import { isBeneficiaryTerminated } from '../../../../lib/beneficiaryUtils';
import type { Beneficiary } from '../../../../types/beneficiary';

interface Props {
  selectedB: Beneficiary;
}

function BeneficiaryHeader({ selectedB }: Props) {
  const terminated = isBeneficiaryTerminated(selectedB);

  return (
    <div className="flex flex-col items-center text-center mb-6">
      <div className={`w-20 h-20 rounded-full flex items-center justify-center text-4xl mb-3 ${terminated ? 'bg-surface-100 dark:bg-surface-800' : 'bg-primary-50 dark:bg-primary-900/20'}`}>
        {getBeneficiaryEmoji(selectedB.id, selectedB.gender, selectedB.emoji)}
      </div>
      <h4 className="text-lg font-bold text-surface-900 dark:text-surface-100">{selectedB.name}</h4>
      <div className="flex gap-2 mt-2">
        {terminated && (
          <span className="badge badge-neutral text-xs">
            종결{selectedB.terminationDate ? ` · ${selectedB.terminationDate.substring(0, 10)}` : ''}
          </span>
        )}
      </div>
    </div>
  );
}

export default React.memo(BeneficiaryHeader);
