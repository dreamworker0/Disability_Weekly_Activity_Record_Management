/**
 * ActivityAnalysisTab — 활동 분석 통계의 '활동 분석' 탭 (기존 AnalyticsDashboard 본문).
 *
 * 선택한 달의 활동시간·국비/시비 당사자별 누적을 보여준다.
 * 탭이 활성일 때만 마운트되므로, 실적 탭만 볼 때는 이 데이터를 읽지 않는다.
 */
import { useState, useMemo } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useAnalyticsDashboard } from '../../hooks/useAnalyticsDashboard';
import ActivityCompositionSection from './ActivityComposition';

// ─── 유틸리티 ─────────────────────────────────────────────────────────────────

function getYearMonth() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// ─── 요약 카드 ────────────────────────────────────────────────────────────────

interface StatCardProps {
    label: string;
    value: string;
    sub?: string;
    accentClass: string;
    borderClass: string;
    icon: React.ReactNode;
    /** E2E 가 값만 안정적으로 집어 읽을 수 있게 하는 훅 (라벨 문구 변경에 깨지지 않도록) */
    testId?: string;
}

function StatCard({ label, value, sub, accentClass, borderClass, icon, testId }: StatCardProps) {
    return (
        <div className={`glass-card p-5 border-t-4 ${borderClass} flex flex-col gap-3`}>
            <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-surface-500 uppercase tracking-wide">{label}</p>
                <span className={`w-8 h-8 rounded-lg flex items-center justify-center ${accentClass} opacity-80`}>
                    {icon}
                </span>
            </div>
            <div>
                <p className={`text-3xl font-bold ${accentClass}`} data-testid={testId}>{value}</p>
                {sub && <p className="text-xs text-surface-500 dark:text-surface-400 mt-1">{sub}</p>}
            </div>
        </div>
    );
}


// ─── 섹션 헤더 ────────────────────────────────────────────────────────────────

function SectionTitle({ children, sub }: { children: React.ReactNode; sub?: string }) {
    return (
        <div className="flex flex-col gap-0.5 mb-4">
            <h2 className="text-sm font-bold text-surface-700 dark:text-surface-200 uppercase tracking-wide">{children}</h2>
            {sub && <p className="text-xs text-surface-500 dark:text-surface-400">{sub}</p>}
        </div>
    );
}

// ─── 메인 컴포넌트 ────────────────────────────────────────────────────────────

export default function ActivityAnalysisTab() {
    const { userData } = useAuth();
    const orgId = userData?.organizationId ?? '';
    const [yearMonth, setYearMonth] = useState(getYearMonth());

    const { loading, error, monthStats, monthComposition, beneficiarySettlement, citySettlement, citySettlementGap, paymentTiers, paymentTiersDefaulted, refetch } =
        useAnalyticsDashboard(orgId, yearMonth);

    // 당사자별 누적 결제의 월 합계 (요약 카드용)
    const settlementTotals = useMemo(() => {
        const hours = beneficiarySettlement.reduce((s, b) => s + b.convertedHours, 0);
        const amount = beneficiarySettlement.reduce((s, b) => s + b.totalAmount, 0);
        return { hours: Math.round(hours * 10) / 10, amount };
    }, [beneficiarySettlement]);

    // 당사자별 시비 누적의 월 합계
    const cityTotals = useMemo(() => {
        const hours = citySettlement.reduce((s, b) => s + b.cityHours, 0);
        const amount = citySettlement.reduce((s, b) => s + b.amount, 0);
        return { hours: Math.round(hours * 10) / 10, amount };
    }, [citySettlement]);

    const monthLabel = yearMonth.split('-')[1];

    return (
        <div className="space-y-8">

            {/* ── 기준 월 ─────────────────────────────────────────────────── */}
            <div className="flex justify-end">
                <input
                    type="month"
                    value={yearMonth}
                    onChange={(e) => setYearMonth(e.target.value)}
                    className="input w-auto dark:[color-scheme:dark]"
                    aria-label="분석 기준 월 선택"
                />
            </div>

            {/* ── 활동 구성비 (내부·외부·협력기관) ─────────────────────────────
                아래 로딩/오류 게이트 **밖**에 둔다 — 게이트 안에 넣으면 기준 월을 바꿀 때마다
                이 섹션이 언마운트되어 '기간' 모드와 고른 기간이 월별로 되돌아간다. */}
            <ActivityCompositionSection
                orgId={orgId}
                yearMonth={yearMonth}
                monthResult={monthComposition}
                monthLoading={loading}
            />

            {loading ? (
                <div className="flex justify-center py-32">
                    <div className="w-8 h-8 spinner" />
                </div>
            ) : error ? (
                // 로드 실패 — '데이터 없음'으로 오표시하지 않고 재시도를 유도한다.
                <div
                    role="alert"
                    className="glass-card p-8 flex flex-col items-center gap-4 text-center"
                >
                    <p className="text-sm text-red-600 dark:text-red-300">
                        통계 데이터를 불러오지 못했습니다. 네트워크 상태를 확인한 뒤 다시 시도해 주세요.
                    </p>
                    <button
                        type="button"
                        onClick={() => refetch()}
                        aria-label="통계 데이터 다시 불러오기"
                        className="btn-secondary"
                    >
                        다시 시도
                    </button>
                </div>
            ) : (
                <>
                    {/* ── 요약 카드 ────────────────────────────────────── */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <StatCard
                            label="총 활동시간"
                            value={`${monthStats.activityHours.toLocaleString()}h`}
                            sub="월간 활동 기록지와 같은 기준"
                            testId="stat-total-activity-hours"
                            borderClass="border-emerald-500"
                            accentClass="text-emerald-500 dark:text-emerald-400 bg-emerald-500/10"
                            icon={
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25zM6.75 12h.008v.008H6.75V12zm0 3h.008v.008H6.75V15zm0 3h.008v.008H6.75V18z" />
                                </svg>
                            }
                        />
                        <StatCard
                            label="총 결제 환산시간"
                            value={`${settlementTotals.hours.toLocaleString()}h`}
                            sub="바우처 결제 기준"
                            borderClass="border-sky-500"
                            accentClass="text-sky-500 dark:text-sky-400 bg-sky-500/10"
                            icon={
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                                </svg>
                            }
                        />
                        <StatCard
                            label="총 결제 금액"
                            value={`₩${settlementTotals.amount.toLocaleString()}`}
                            sub="바우처 결제 기준"
                            borderClass="border-violet-500"
                            accentClass="text-violet-500 dark:text-violet-400 bg-violet-500/10"
                            icon={
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 18.75a60.07 60.07 0 0115.797 2.101c.727.198 1.453-.342 1.453-1.096V18.75M3.75 4.5v.75A.75.75 0 013 6h-.75m0 0v-.375c0-.621.504-1.125 1.125-1.125H20.25M2.25 6v9m18-10.5v.75c0 .414.336.75.75.75h.75m-1.5-1.5h.375c.621 0 1.125.504 1.125 1.125v9.75c0 .621-.504 1.125-1.125 1.125h-.375m1.5-1.5H21a.75.75 0 00-.75.75v.75m0 0H3.75m0 0h-.375a1.125 1.125 0 01-1.125-1.125V15m1.5 1.5v-.75A.75.75 0 003 15h-.75M15 10.5a3 3 0 11-6 0 3 3 0 016 0zm3 0h.008v.008H18V10.5zm-12 0h.008v.008H6V10.5z" />
                                </svg>
                            }
                        />
                    </div>

                    {/* ── 당사자별 누적 현황 (국비 · 바우처 결제 기준) ─────────────── */}
                    <div className="glass-card p-6">
                        <SectionTitle sub={`${monthLabel}월 바우처 결제 기준 · 당사자별 누적`}>
                            👤 당사자별 누적 현황 (국비)
                        </SectionTitle>
                        {beneficiarySettlement.length === 0 ? (
                            <p className="text-sm text-surface-500 dark:text-surface-400 py-8 text-center">
                                해당 월의 바우처 결제 데이터가 없습니다. (바우처 결제 관리 → 업로드 후 표시됩니다)
                            </p>
                        ) : (
                            <div className="overflow-x-auto">
                                {paymentTiers.length > 0 && (
                                    <p className="text-xs text-surface-500 dark:text-surface-400 mb-2">
                                        기준시간(총 수급시간) 대비 결제율 단계 달성 여부입니다.
                                        {paymentTiersDefaulted && (
                                            <span className="ml-1 text-surface-500 dark:text-surface-400">(설정된 기준이 없어 기본 80% 적용)</span>
                                        )}
                                        <span className="inline-flex items-center gap-1 ml-2"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-400 inline-block" />달성</span>
                                        <span className="inline-flex items-center gap-1 ml-2"><span className="w-2.5 h-2.5 rounded-sm bg-red-400 inline-block" />미달</span>
                                    </p>
                                )}
                                <table className="w-full text-sm" aria-label="당사자별 누적 환산시간 및 인정결제 기준 달성">
                                    <thead>
                                        <tr className="border-b border-surface-200 dark:border-surface-700 text-surface-500">
                                            <th scope="col" className="text-left font-semibold py-2 px-3">당사자명</th>
                                            {paymentTiers.length > 0 && (
                                                <th scope="col" className="text-right font-semibold py-2 px-3">기준시간</th>
                                            )}
                                            <th scope="col" className="text-right font-semibold py-2 px-3">결제 환산시간</th>
                                            {paymentTiers.length > 0 && (
                                                <th scope="col" className="text-right font-semibold py-2 px-3 whitespace-nowrap">인정결제 추가 필요시간</th>
                                            )}
                                            {paymentTiers.map((t, i) => (
                                                <th key={i} scope="col" className="text-center font-semibold py-2 px-3 whitespace-nowrap">
                                                    {t.label ? `${t.label} ` : ''}{t.ratio}%
                                                </th>
                                            ))}
                                            <th scope="col" className="text-right font-semibold py-2 px-3">누적 총금액</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {beneficiarySettlement.map(b => (
                                            <tr
                                                key={b.beneficiaryName}
                                                className="border-b border-surface-100 dark:border-surface-800 hover:bg-surface-50 dark:hover:bg-surface-800/50"
                                            >
                                                <td className="py-2 px-3 text-surface-800 dark:text-surface-100">{b.beneficiaryName}</td>
                                                {paymentTiers.length > 0 && (
                                                    <td className="py-2 px-3 text-right tabular-nums text-surface-500 dark:text-surface-400">
                                                        {b.allottedHours != null ? `${b.allottedHours.toLocaleString()}h` : '—'}
                                                    </td>
                                                )}
                                                <td className="py-2 px-3 text-right tabular-nums text-surface-700 dark:text-surface-200">
                                                    {b.convertedHours.toLocaleString()}h
                                                </td>
                                                {paymentTiers.length > 0 && (() => {
                                                    if (b.allottedHours == null) {
                                                        return <td className="py-2 px-3 text-right text-surface-300 dark:text-surface-600">—</td>;
                                                    }
                                                    // 인정결제를 여는 기준(가장 낮은 비율, 보통 80%).
                                                    const baseTarget = b.allottedHours * paymentTiers[0].ratio / 100;
                                                    // 단계 ✓/✗ 와 동일한 허용오차(1/120h)로 달성 판정.
                                                    const met = b.convertedHours + 1 / 120 >= baseTarget;
                                                    return (
                                                        <td className="py-2 px-3 text-right tabular-nums font-medium">
                                                            {met
                                                                ? <span className="text-surface-500 dark:text-surface-400">-</span>
                                                                : <span className="text-red-600 dark:text-red-300">{(baseTarget - b.convertedHours).toFixed(1)}h</span>}
                                                        </td>
                                                    );
                                                })()}
                                                {paymentTiers.map((t, i) => {
                                                    if (b.allottedHours == null) {
                                                        return <td key={i} className="py-2 px-3 text-center text-surface-300 dark:text-surface-600">—</td>;
                                                    }
                                                    const target = b.allottedHours * t.ratio / 100;
                                                    // 30초(1/120h) 허용오차 — 비십진 분수 누적 오차로 인한 거짓 미달 방지.
                                                    const met = b.convertedHours + 1 / 120 >= target;
                                                    return (
                                                        <td
                                                            key={i}
                                                            className={`py-2 px-3 text-center tabular-nums font-medium ${
                                                                met
                                                                    ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/20'
                                                                    : 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/20'
                                                            }`}
                                                            title={`기준 ${target.toFixed(1)}h · 결제 ${b.convertedHours.toLocaleString()}h`}
                                                        >
                                                            {met ? '✓' : '✗'} {target.toFixed(1)}h
                                                        </td>
                                                    );
                                                })}
                                                <td className="py-2 px-3 text-right tabular-nums font-medium text-surface-800 dark:text-surface-100">
                                                    ₩{b.totalAmount.toLocaleString()}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                    <tfoot>
                                        <tr className="border-t-2 border-surface-300 dark:border-surface-600 font-bold text-surface-900 dark:text-surface-50">
                                            <td className="py-2 px-3">합계</td>
                                            {paymentTiers.length > 0 && <td className="py-2 px-3" />}
                                            <td className="py-2 px-3 text-right tabular-nums">{settlementTotals.hours.toLocaleString()}h</td>
                                            {paymentTiers.length > 0 && <td className="py-2 px-3" />}
                                            {paymentTiers.map((_, i) => <td key={i} className="py-2 px-3" />)}
                                            <td className="py-2 px-3 text-right tabular-nums">₩{settlementTotals.amount.toLocaleString()}</td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>
                        )}
                    </div>

                    {/* ── 당사자별 누적 현황 (시비 · 활동기록 국비 초과분 기준) ─────── */}
                    <div className="glass-card p-6">
                        <SectionTitle sub={`${monthLabel}월 기록지 기준 활동시간 · 국비 배정시간 초과분 × 그룹형태 단가`}>
                            👤 당사자별 누적 현황 (시비)
                        </SectionTitle>
                        {citySettlement.length === 0 ? (
                            <p className="text-sm text-surface-500 dark:text-surface-400 py-8 text-center">
                                {citySettlementGap.withExcess === 0 ? (
                                    <>{monthLabel}월 활동기록이 국비 배정시간을 초과한 당사자가 없습니다.</>
                                ) : citySettlementGap.withGroupType === 0 ? (
                                    <>
                                        국비 배정시간을 초과한 당사자는 {citySettlementGap.withExcess}명 있지만,
                                        <strong className="text-surface-500"> {monthLabel}월 기준 시비 그룹형태가 지정된 당사자가 없습니다.</strong>
                                        <br />
                                        그룹형태는 배정시간과 같은 <strong className="text-surface-500">이력</strong> 항목이라 <strong className="text-surface-500">적용 연월 이후</strong> 달에만 반영됩니다 —
                                        이용자 관리 → 추가 정보 수정에서 <strong className="text-surface-500">적용 연월을 {monthLabel}월로</strong> 지정해 저장하세요.
                                    </>
                                ) : (
                                    <>
                                        {monthLabel}월 기준 시비 그룹형태가 지정된 당사자({citySettlementGap.withGroupType}명)와
                                        국비 배정시간을 초과한 당사자({citySettlementGap.withExcess}명)가 서로 겹치지 않습니다.
                                    </>
                                )}
                            </p>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm" aria-label="당사자별 시비 누적 시간 및 금액">
                                    <thead>
                                        <tr className="border-b border-surface-200 dark:border-surface-700 text-surface-500">
                                            <th scope="col" className="text-left font-semibold py-2 px-3">당사자명</th>
                                            <th scope="col" className="text-center font-semibold py-2 px-3">그룹형태</th>
                                            <th scope="col" className="text-right font-semibold py-2 px-3 whitespace-nowrap">시비 시간</th>
                                            <th scope="col" className="text-right font-semibold py-2 px-3 whitespace-nowrap">단가(원/시간)</th>
                                            <th scope="col" className="text-right font-semibold py-2 px-3">시비 금액</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {citySettlement.map(b => (
                                            <tr
                                                key={b.beneficiaryId}
                                                className="border-b border-surface-100 dark:border-surface-800 hover:bg-surface-50 dark:hover:bg-surface-800/50"
                                            >
                                                <td className="py-2 px-3 text-surface-800 dark:text-surface-100">{b.beneficiaryName}</td>
                                                <td className="py-2 px-3 text-center">
                                                    <span className="inline-flex items-center text-xs font-medium px-2 py-0.5 rounded-full bg-orange-100 dark:bg-orange-900/30 text-orange-700 dark:text-orange-300">
                                                        {b.groupType}
                                                    </span>
                                                </td>
                                                <td className="py-2 px-3 text-right tabular-nums text-surface-700 dark:text-surface-200">
                                                    {b.cityHours.toLocaleString()}h
                                                </td>
                                                <td className="py-2 px-3 text-right tabular-nums text-surface-500 dark:text-surface-400">
                                                    {b.unitPrice > 0
                                                        ? `₩${b.unitPrice.toLocaleString()}`
                                                        : <span className="text-red-500" title="설정 > 시비 그룹형태에서 단가를 등록하세요">단가 미설정</span>}
                                                </td>
                                                <td className="py-2 px-3 text-right tabular-nums font-medium text-surface-800 dark:text-surface-100">
                                                    ₩{b.amount.toLocaleString()}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                    <tfoot>
                                        <tr className="border-t-2 border-surface-300 dark:border-surface-600 font-bold text-surface-900 dark:text-surface-50">
                                            <td className="py-2 px-3">합계</td>
                                            <td className="py-2 px-3" />
                                            <td className="py-2 px-3 text-right tabular-nums">{cityTotals.hours.toLocaleString()}h</td>
                                            <td className="py-2 px-3" />
                                            <td className="py-2 px-3 text-right tabular-nums">₩{cityTotals.amount.toLocaleString()}</td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>
                        )}
                        {/* 표가 비었든 채워졌든 '빠진 당사자'는 항상 알린다 — 한 명이라도 통과하면 위의 빈 표
                            안내가 사라져 남은 누락이 조용히 감춰졌다(2026-08: 주중호는 떴고 김종호는 사라짐). */}
                        {citySettlementGap.excludedNoGroupType.length > 0 && (
                            <p className="mt-3 text-xs text-orange-600 dark:text-orange-400 leading-relaxed" role="status">
                                국비 배정시간을 초과했는데 <strong>시비 그룹형태가 없어 이 표에서 빠진 당사자</strong>가 있습니다 —{' '}
                                <strong>{citySettlementGap.excludedNoGroupType.join(', ')}</strong>.
                                <br />
                                이용자 관리 → 추가 정보 수정에서 그룹형태를 지정하고 <strong>적용 연월을 {monthLabel}월</strong>로
                                맞춰 저장하면 이 표에 포함됩니다.
                            </p>
                        )}
                        {/* 그룹형태는 채웠는데도 안 나오는 경우 — 남은 원인은 '초과분 없음'뿐이다. 활동시간을
                            당사자별로 보여주지 않으면 확인할 방법이 없어 수치를 그대로 드러낸다. */}
                        {citySettlementGap.excludedNoExcess.length > 0 && (
                            <div className="mt-3 text-xs text-surface-500 dark:text-surface-400 leading-relaxed" role="status">
                                <p>
                                    <strong className="text-surface-600 dark:text-surface-300">그룹형태는 지정됐지만 국비 배정시간을 넘지 않아 시비가 0인 당사자</strong>
                                </p>
                                <ul className="mt-1 space-y-0.5">
                                    {citySettlementGap.excludedNoExcess.map(x => (
                                        <li key={x.name} className="tabular-nums">
                                            · {x.name} — {monthLabel}월 활동시간 <strong>{x.activityHours}h</strong> / 국비 배정 {x.allottedHours}h
                                            <span className="ml-1 text-surface-500 dark:text-surface-400">(초과 0)</span>
                                        </li>
                                    ))}
                                </ul>
                                <p className="mt-1.5 text-surface-500 dark:text-surface-400">
                                    이 활동시간은 월간 활동 기록지의 <strong>총 활동시간</strong>과 같은 기준으로 계산합니다
                                    (활동기록이 없는 날은 계획으로 대체, 결석일은 0). 기록지와 값이 다르면 알려주세요.
                                </p>
                            </div>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
