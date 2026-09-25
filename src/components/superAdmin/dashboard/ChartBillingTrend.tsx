import React, { useMemo } from 'react';
import {
    ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid,
    Tooltip, ResponsiveContainer, Legend,
} from 'recharts';
import { tooltipStyle } from './dashboardUtils';

interface Props {
    billingTrend: { month: string; orgs: number; beneficiaries: number; amount: number }[];
}

/** 2027-01-01 KST 유료 전환 (utils/payment.ts 의 isBillingActive 와 같은 기준) */
const BILLING_START_MONTH = '2027-01';

/**
 * 청구 예정 인원·금액 추세 — 매월 1일 재적 인원 스냅샷(billingSnapshots) 집계.
 *
 * 유료 전환 전에도 스냅샷은 쌓이므로, 지금은 "만약 과금했다면 얼마"를 보여준다.
 * 전환 시점의 매출 규모와 이탈 충격을 미리 가늠하는 것이 목적이다.
 */
function ChartBillingTrend({ billingTrend }: Props) {
    const content = useMemo(() => {
        const header = (
            <>
                <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200 mb-1">
                    💳 청구 예정 인원 · 금액 추세
                </h2>
                <p className="text-xs text-surface-500 dark:text-surface-400 mb-4">
                    매월 1일 재적 인원 기준. {BILLING_START_MONTH.replace('-', '년 ')}월 유료 전환 전 구간은 실제 청구가 아닌 예상액이다
                </p>
            </>
        );

        if (!billingTrend.length) {
            return (
                <div className="glass-card p-5">
                    {header}
                    <div className="flex flex-col items-center justify-center py-12 text-surface-500 dark:text-surface-400">
                        아직 청구 스냅샷이 없습니다. 매월 1일에 기관별로 한 건씩 쌓입니다.
                    </div>
                </div>
            );
        }

        const latest = billingTrend[billingTrend.length - 1];

        return (
            <div className="glass-card p-5">
                {header}
                <div className="flex flex-wrap gap-4 mb-4 text-sm">
                    <div className="text-surface-600 dark:text-surface-300">
                        최근({latest.month}) 청구 대상{' '}
                        <span className="font-bold text-surface-900 dark:text-white">{latest.orgs}개 기관</span>
                        {' · '}
                        <span className="font-bold text-surface-900 dark:text-white">{latest.beneficiaries}명</span>
                        {' · '}
                        <span className="font-bold text-primary-600 dark:text-primary-400">
                            {latest.amount.toLocaleString()}원
                        </span>
                    </div>
                </div>
                <ResponsiveContainer width="100%" height={280} minWidth={1}>
                    <ComposedChart data={billingTrend} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#374151" opacity={0.3} />
                        <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#9ca3af' }} tickLine={false}
                            axisLine={{ stroke: '#4b5563' }} />
                        <YAxis yAxisId="left" tick={{ fontSize: 11, fill: '#9ca3af' }} tickLine={false}
                            axisLine={false} allowDecimals={false} />
                        <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: '#9ca3af' }}
                            tickLine={false} axisLine={false}
                            tickFormatter={(value: number) => `${Math.round(value / 10000)}만`} />
                        <Tooltip
                            {...tooltipStyle}
                            formatter={(
                                value: number | string | readonly (number | string)[] | undefined,
                                name: string | number | undefined,
                            ) => (
                                name === '청구액'
                                    ? [`${Number(value ?? 0).toLocaleString()}원`, name] as const
                                    : [`${Number(value ?? 0)}명`, name] as const
                            )}
                        />
                        <Legend wrapperStyle={{ fontSize: 12 }} />
                        <Bar yAxisId="left" dataKey="beneficiaries" name="청구 대상 인원" fill="#6366f1" radius={[4, 4, 0, 0]} />
                        <Line yAxisId="right" type="monotone" dataKey="amount" name="청구액" stroke="#f59e0b"
                            strokeWidth={2.5} dot={{ r: 3, fill: '#f59e0b' }} />
                    </ComposedChart>
                </ResponsiveContainer>
            </div>
        );
    }, [billingTrend]);

    return content;
}

export default React.memo(ChartBillingTrend);
