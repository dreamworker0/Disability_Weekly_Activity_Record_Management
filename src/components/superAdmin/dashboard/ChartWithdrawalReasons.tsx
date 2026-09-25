import React, { useMemo } from 'react';
import { getWithdrawalReasonLabel } from '../../../lib/constants';

interface Props {
    withdrawalReasons: { reason: string; count: number }[];
}

const BAR_COLORS = ['#ef4444', '#f97316', '#f59e0b', '#84cc16', '#06b6d4', '#8b5cf6'];

/**
 * 탈퇴 사유 분포 — withdrawOrganization 이 저장하는 사유 카테고리 집계.
 *
 * 값은 예전부터 저장되고 있었지만 기관 카드에서 한 건씩만 볼 수 있었다.
 * 어떤 이유로 떠나는지가 모이면 다음에 무엇을 고칠지가 정해진다.
 */
function ChartWithdrawalReasons({ withdrawalReasons }: Props) {
    const content = useMemo(() => {
        const total = withdrawalReasons.reduce((sum, { count }) => sum + count, 0);
        const header = (
            <>
                <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200 mb-1">
                    🚪 탈퇴 사유 분포
                </h2>
                <p className="text-xs text-surface-500 dark:text-surface-400 mb-4">
                    자진 탈퇴한 기관이 선택한 사유 {total > 0 && `(총 ${total}개 기관)`}
                </p>
            </>
        );

        if (!withdrawalReasons.length) {
            return (
                <div className="glass-card p-5">
                    {header}
                    <div className="flex flex-col items-center justify-center py-12 text-surface-500 dark:text-surface-400">
                        아직 자진 탈퇴한 기관이 없습니다.
                    </div>
                </div>
            );
        }

        return (
            <div className="glass-card p-5">
                {header}
                <ul className="space-y-3">
                    {withdrawalReasons.map(({ reason, count }, index) => {
                        const ratio = total > 0 ? Math.round((count / total) * 100) : 0;
                        const label = reason === 'unknown'
                            ? '사유 미기재'
                            : getWithdrawalReasonLabel(reason);
                        return (
                            <li key={reason}>
                                <div className="flex items-center justify-between text-sm mb-1">
                                    <span className="text-surface-700 dark:text-surface-300">{label}</span>
                                    <span className="font-medium text-surface-900 dark:text-surface-100">
                                        {count}개 ({ratio}%)
                                    </span>
                                </div>
                                <div
                                    className="w-full bg-surface-200 dark:bg-surface-700 h-2.5 rounded-full overflow-hidden"
                                    role="img"
                                    aria-label={`${label} ${count}개 기관, 전체의 ${ratio}퍼센트`}
                                >
                                    <div
                                        className="h-full rounded-full transition-all duration-500"
                                        style={{
                                            width: `${ratio}%`,
                                            backgroundColor: BAR_COLORS[index % BAR_COLORS.length],
                                        }}
                                    />
                                </div>
                            </li>
                        );
                    })}
                </ul>
            </div>
        );
    }, [withdrawalReasons]);

    return content;
}

export default React.memo(ChartWithdrawalReasons);
