import { useState, Suspense, lazy } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useThemeStore } from '../../store/useThemeStore';
import { useAnalyticsDashboard } from '../../hooks/useAnalyticsDashboard';


const TrendChart = lazy(() => import('./analytics/TrendChart'));
const WeekdayChart = lazy(() => import('./analytics/WeekdayChart'));

// ─── 유틸리티 ─────────────────────────────────────────────────────────────────

function getYearMonth() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function ChartSpinner() {
    return (
        <div className="flex h-full items-center justify-center">
            <div className="w-7 h-7 spinner" />
        </div>
    );
}

// ─── 요약 카드 ────────────────────────────────────────────────────────────────

interface StatCardProps {
    label: string;
    value: string;
    sub?: string;
    accentClass: string;
    borderClass: string;
    icon: React.ReactNode;
}

function StatCard({ label, value, sub, accentClass, borderClass, icon }: StatCardProps) {
    return (
        <div className={`glass-card p-5 border-t-4 ${borderClass} flex flex-col gap-3`}>
            <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-surface-500 uppercase tracking-wide">{label}</p>
                <span className={`w-8 h-8 rounded-lg flex items-center justify-center ${accentClass} opacity-80`}>
                    {icon}
                </span>
            </div>
            <div>
                <p className={`text-3xl font-bold ${accentClass}`}>{value}</p>
                {sub && <p className="text-xs text-surface-400 mt-1">{sub}</p>}
            </div>
        </div>
    );
}


// ─── 섹션 헤더 ────────────────────────────────────────────────────────────────

function SectionTitle({ children, sub }: { children: React.ReactNode; sub?: string }) {
    return (
        <div className="flex flex-col gap-0.5 mb-4">
            <h2 className="text-sm font-bold text-surface-700 dark:text-surface-200 uppercase tracking-wide">{children}</h2>
            {sub && <p className="text-xs text-surface-400">{sub}</p>}
        </div>
    );
}

// ─── 메인 컴포넌트 ────────────────────────────────────────────────────────────

export default function AnalyticsDashboard() {
    const { userData } = useAuth();
    const orgId = userData?.organizationId ?? '';
    const isDark = useThemeStore(state => state.theme) === 'dark';
    const [yearMonth, setYearMonth] = useState(getYearMonth());

    const { loading, monthStats, trendData, weekdayData } =
        useAnalyticsDashboard(orgId, yearMonth);

    return (
        <div className="w-full mx-auto animate-fade-in pb-16 space-y-8">

            {/* ── 헤더 ───────────────────────────────────────────────────── */}
            <div className="flex justify-between items-center">
                <div>
                    <h1 className="text-xl font-bold text-surface-900 dark:text-surface-100">활동 분석 통계</h1>
                    <p className="text-xs text-surface-400 mt-0.5">월별 활동기록 현황을 분석합니다</p>
                </div>
                <input
                    type="month"
                    value={yearMonth}
                    onChange={(e) => setYearMonth(e.target.value)}
                    className="input w-auto dark:[color-scheme:dark]"
                    aria-label="분석 기준 월 선택"
                />
            </div>

            {loading ? (
                <div className="flex justify-center py-32">
                    <div className="w-8 h-8 spinner" />
                </div>
            ) : (
                <>
                    {/* ── 요약 카드 ────────────────────────────────────── */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <StatCard
                            label="총 기록된 활동 시간"
                            value={`${monthStats.activityHours.toLocaleString()}h`}
                            sub="일지 기록 기준"
                            borderClass="border-emerald-500"
                            accentClass="text-emerald-500 dark:text-emerald-400 bg-emerald-500/10"
                            icon={
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25zM6.75 12h.008v.008H6.75V12zm0 3h.008v.008H6.75V15zm0 3h.008v.008H6.75V18z" />
                                </svg>
                            }
                        />
                    </div>

                    {/* ── 6개월 트렌드 차트 ────────────────────────────────── */}
                    <div className="glass-card p-6">
                        <SectionTitle sub="최근 6개월간 활동 기록 시간 추이">
                            📈 월별 추이 (최근 6개월)
                        </SectionTitle>
                        <div className="h-72">
                            <Suspense fallback={<ChartSpinner />}>
                                <TrendChart data={trendData} isDark={isDark} currentYearMonth={yearMonth} />
                            </Suspense>
                        </div>
                    </div>

                    {/* ── 요일별 패턴 + 반별 달성률 ───────────────────────── */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        {/* 요일별 패턴 */}
                        <div className="glass-card p-6">
                            <SectionTitle sub={`${yearMonth.split('-')[1]}월 요일별 활동 기록 건수`}>
                                📅 요일별 활동 패턴
                            </SectionTitle>
                            <div className="h-56">
                                <Suspense fallback={<ChartSpinner />}>
                                    <WeekdayChart data={weekdayData} isDark={isDark} />
                                </Suspense>
                            </div>
                        </div>
                        </div>
                </>
            )}
        </div>
    );
}
