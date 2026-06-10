import { memo } from 'react';
import {
    ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid,
    Tooltip, Legend, ResponsiveContainer,
} from 'recharts';
import type { MonthlyTrend } from '../../../hooks/useAnalyticsDashboard';

interface TrendChartProps {
    data: MonthlyTrend[];
    isDark: boolean;
    currentYearMonth: string;
}

export default memo(function TrendChart({ data, isDark, currentYearMonth }: TrendChartProps) {
    const tickColor = isDark ? '#94a3b8' : '#64748b';
    const gridColor = isDark ? '#334155' : '#e2e8f0';

    return (
        <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridColor} />
                <XAxis
                    dataKey="month"
                    tick={{ fill: tickColor, fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                />
                <YAxis
                    yAxisId="hours"
                    tick={{ fill: tickColor, fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => `${v}h`}
                />

                <Tooltip
                    contentStyle={{
                        borderRadius: '12px',
                        border: isDark ? '1px solid #334155' : 'none',
                        boxShadow: '0 8px 24px rgb(0 0 0 / 0.15)',
                        backgroundColor: isDark ? '#1e293b' : '#fff',
                        color: isDark ? '#f1f5f9' : '#0f172a',
                        fontSize: '13px',
                    }}
                    cursor={{ fill: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)' }}
                    formatter={(value: unknown, name: unknown) => {
                        const v = value as number;
                        const n = name as string;
                        if (n === '활동 시간') return [`${v.toLocaleString()}h`, '기록된 활동 시간'];
                        return [v, n];
                    }}
                    labelFormatter={(label, payload) => {
                        const d = payload?.[0]?.payload as MonthlyTrend | undefined;
                        return d?.yearMonth === currentYearMonth ? `${label} (이번 달)` : label;
                    }}
                />
                <Legend
                    wrapperStyle={{ paddingTop: '16px', fontSize: '12px' }}
                    formatter={(value) => <span style={{ color: tickColor }}>{value}</span>}
                />

                <Bar
                    yAxisId="hours"
                    dataKey="activityHours"
                    name="활동 시간"
                    fill="#10b981"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={40}
                    opacity={0.85}
                />

            </ComposedChart>
        </ResponsiveContainer>
    );
});
