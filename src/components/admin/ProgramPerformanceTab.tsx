/**
 * ProgramPerformanceTab — 프로그램 참여 실적 (활동 분석 통계의 '실적' 탭)
 *
 * 연도 + 월 범위 + 이용자를 고르면 대분류·중분류별 건수/실인원/연인원을 낸다.
 * 기관이 프로그램 참여 실적 보고서를 만들 때 쓰는 화면이라 엑셀 내보내기를 함께 제공한다.
 *
 * 이용자 체크박스는 **다시 조회하지 않는다** — 기간 단위로 한 번 읽어 둔 기록을
 * 화면에서 메모이즈해 걸러낸다(체크할 때마다 Firestore 를 때리면 읽기 비용이 폭증한다).
 */
import { useState, useMemo, useCallback } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';
import { useBeneficiaries } from '../../hooks/firestore/useBeneficiaries';
import { useProgramPerformance } from '../../hooks/useProgramPerformance';
import { aggregateProgramPerformance, buildMonthRange } from '../../lib/programPerformance';
import { downloadProgramPerformanceExcel } from '../../lib/excel/programPerformanceExcel';
import { logAuditExport } from '../../lib/auditLog';
import { isBeneficiaryTerminated } from '../../lib/beneficiaryUtils';
import { logger } from '../../lib/logger';

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/** 최근 5개 연도 (당해 포함) */
function buildYearOptions(currentYear: number): number[] {
    return Array.from({ length: 5 }, (_, i) => currentYear - i);
}

interface SummaryCardProps {
    label: string;
    value: string;
    sub: string;
    borderClass: string;
    accentClass: string;
}

function SummaryCard({ label, value, sub, borderClass, accentClass }: SummaryCardProps) {
    return (
        <div className={`glass-card p-5 border-t-4 ${borderClass} flex flex-col gap-2`}>
            <p className="text-xs font-semibold text-surface-500 uppercase tracking-wide">{label}</p>
            <p className={`text-3xl font-bold ${accentClass}`}>{value}</p>
            <p className="text-xs text-surface-500 dark:text-surface-400">{sub}</p>
        </div>
    );
}

export default function ProgramPerformanceTab() {
    const { userData } = useAuth();
    const { showToast } = useToast();
    const orgId = userData?.organizationId ?? '';

    const now = useMemo(() => new Date(), []);
    const [year, setYear] = useState(now.getFullYear());
    const [startMonth, setStartMonth] = useState(1);
    // 당해 연도는 아직 오지 않은 달까지 읽지 않도록 이번 달까지만 기본 선택한다.
    const [endMonth, setEndMonth] = useState(now.getMonth() + 1);
    // 미선택(=아무도 안 고름)과 '전체'를 구분하려고 null 을 전체로 쓴다.
    const [selectedIds, setSelectedIds] = useState<Set<string> | null>(null);
    const [downloading, setDownloading] = useState(false);

    const months = useMemo(() => buildMonthRange(year, startMonth, endMonth), [year, startMonth, endMonth]);
    const { beneficiaries, loading: beneficiariesLoading } = useBeneficiaries(orgId);
    const { records, categoryMap, loading, error, refetch } = useProgramPerformance(orgId, months);

    // 이름순 고정 — 종결자도 기간 내 기록이 있을 수 있어 목록에서 빼지 않고 표시만 구분한다.
    const sortedBeneficiaries = useMemo(
        () => [...beneficiaries].sort((a, b) => a.name.localeCompare(b.name, 'ko')),
        [beneficiaries],
    );

    const effectiveIds = useMemo(
        () => selectedIds ?? new Set(sortedBeneficiaries.map(b => b.id)),
        [selectedIds, sortedBeneficiaries],
    );

    const result = useMemo(
        () => aggregateProgramPerformance({ records, categoryMap, beneficiaryIds: effectiveIds, months }),
        [records, categoryMap, effectiveIds, months],
    );

    const allSelected = effectiveIds.size === sortedBeneficiaries.length && sortedBeneficiaries.length > 0;

    // 단순 합과 중복 제거 값이 갈리면 참고로 함께 알린다 — 어느 기준을 쓸지 담당자가 정할 수 있게.
    const dedupDiffers =
        result.total.uniquePeople !== result.dedupedTotal.uniquePeople ||
        result.total.cumulativePeople !== result.dedupedTotal.cumulativePeople;

    const toggleOne = useCallback((id: string) => {
        setSelectedIds(prev => {
            const base = prev ?? new Set(sortedBeneficiaries.map(b => b.id));
            const next = new Set(base);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    }, [sortedBeneficiaries]);

    const toggleAll = useCallback(() => {
        setSelectedIds(allSelected ? new Set<string>() : null);
    }, [allSelected]);

    const periodLabel = startMonth === endMonth
        ? `${year}년 ${startMonth}월`
        : `${year}년 ${Math.min(startMonth, endMonth)}월 ~ ${Math.max(startMonth, endMonth)}월`;

    const handleDownload = useCallback(async () => {
        if (result.rows.length === 0) {
            showToast('내려받을 실적이 없습니다. 기간이나 이용자 선택을 확인해 주세요.', 'warning');
            return;
        }
        setDownloading(true);
        try {
            await downloadProgramPerformanceExcel({
                result,
                periodLabel,
                beneficiaryNames: sortedBeneficiaries.filter(b => effectiveIds.has(b.id)).map(b => b.name),
            });
            // 접속기록(다운로드) — 선택한 이용자들의 참여 실적이 파일로 빠져나간다
            logAuditExport({
                resource: 'activityRecords',
                screen: 'ProgramPerformanceTab',
                subjectIds: [...effectiveIds],
                queryCond: `${periodLabel} / 프로그램 실적`,
            });
            showToast('엑셀 파일을 내려받았습니다.', 'success');
        } catch (e) {
            logger.error('[ProgramPerformanceTab] 엑셀 내보내기 실패:', e);
            showToast('엑셀 내보내기에 실패했습니다. 잠시 후 다시 시도해 주세요.', 'error');
        } finally {
            setDownloading(false);
        }
    }, [result, periodLabel, sortedBeneficiaries, effectiveIds, showToast]);

    return (
        <div className="space-y-6">
            {/* ── 조회 조건 ─────────────────────────────────────────────── */}
            <div className="glass-card p-5 flex flex-col lg:flex-row lg:items-end gap-4">
                <div className="flex flex-wrap gap-4 flex-1">
                    <div className="flex flex-col gap-1">
                        <label htmlFor="perf-year" className="text-xs font-semibold text-surface-500">연도 선택</label>
                        <select
                            id="perf-year"
                            className="input w-36"
                            value={year}
                            onChange={e => setYear(Number(e.target.value))}
                        >
                            {buildYearOptions(now.getFullYear()).map(y => (
                                <option key={y} value={y}>{y}년</option>
                            ))}
                        </select>
                    </div>

                    <div className="flex flex-col gap-1">
                        <label htmlFor="perf-start-month" className="text-xs font-semibold text-surface-500">시작 월</label>
                        <select
                            id="perf-start-month"
                            className="input w-28"
                            value={startMonth}
                            onChange={e => setStartMonth(Number(e.target.value))}
                        >
                            {MONTHS.map(m => <option key={m} value={m}>{m}월</option>)}
                        </select>
                    </div>

                    <div className="flex flex-col gap-1">
                        <label htmlFor="perf-end-month" className="text-xs font-semibold text-surface-500">종료 월</label>
                        <select
                            id="perf-end-month"
                            className="input w-28"
                            value={endMonth}
                            onChange={e => setEndMonth(Number(e.target.value))}
                        >
                            {MONTHS.map(m => <option key={m} value={m}>{m}월</option>)}
                        </select>
                    </div>

                    <div className="flex flex-col gap-1 justify-end">
                        <span className="text-xs font-semibold text-surface-500">빠른 선택</span>
                        <div className="flex gap-2">
                            <button
                                type="button"
                                className="btn-secondary py-2 px-3 text-xs"
                                onClick={() => { setStartMonth(1); setEndMonth(12); }}
                                aria-label="1월부터 12월까지 전체 기간 선택"
                            >
                                전체 (1~12월)
                            </button>
                            <button
                                type="button"
                                className="btn-secondary py-2 px-3 text-xs"
                                onClick={() => { setStartMonth(now.getMonth() + 1); setEndMonth(now.getMonth() + 1); }}
                                aria-label="이번 달만 선택"
                            >
                                이번 달
                            </button>
                        </div>
                    </div>
                </div>

                <button
                    type="button"
                    onClick={handleDownload}
                    disabled={downloading || loading}
                    className="btn-primary whitespace-nowrap"
                    aria-label="프로그램 참여 실적 엑셀 내려받기"
                >
                    {downloading ? '내보내는 중…' : '엑셀 다운'}
                </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-6">
                {/* ── 이용자 선택 ───────────────────────────────────────── */}
                <fieldset className="glass-card p-4 self-start">
                    <div className="flex items-center justify-between mb-3">
                        <legend className="text-sm font-bold text-surface-800 dark:text-surface-100">이용자 선택 목록</legend>
                        <button
                            type="button"
                            onClick={toggleAll}
                            className="text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline"
                            aria-label={allSelected ? '이용자 전체 선택 해제' : '이용자 전체 선택'}
                        >
                            {allSelected ? '전체해제' : '전체선택'}
                        </button>
                    </div>

                    {beneficiariesLoading ? (
                        <p className="text-xs text-surface-500 dark:text-surface-400 py-4 text-center">이용자를 불러오는 중…</p>
                    ) : sortedBeneficiaries.length === 0 ? (
                        <p className="text-xs text-surface-500 dark:text-surface-400 py-4 text-center">등록된 이용자가 없습니다.</p>
                    ) : (
                        <ul className="space-y-1.5 max-h-[26rem] overflow-y-auto pr-1">
                            {sortedBeneficiaries.map(b => {
                                const terminated = isBeneficiaryTerminated(b);
                                return (
                                    <li key={b.id}>
                                        <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-surface-200 dark:border-surface-700 hover:bg-surface-50 dark:hover:bg-surface-800/50 cursor-pointer">
                                            <input
                                                type="checkbox"
                                                className="w-4 h-4 accent-primary-500"
                                                checked={effectiveIds.has(b.id)}
                                                onChange={() => toggleOne(b.id)}
                                                aria-label={`${b.name} 실적 집계 포함`}
                                            />
                                            <span className="text-sm text-surface-700 dark:text-surface-200 truncate">{b.name}</span>
                                            {terminated && (
                                                <span className="ml-auto text-[10px] px-1.5 py-0.5 rounded bg-surface-100 dark:bg-surface-800 text-surface-500">종결</span>
                                            )}
                                        </label>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </fieldset>

                {/* ── 결과 ──────────────────────────────────────────────── */}
                <div className="space-y-6">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <SummaryCard
                            label="선택 이용자 수"
                            value={`${effectiveIds.size}명`}
                            sub={`전체 ${sortedBeneficiaries.length}명 중`}
                            borderClass="border-primary-500"
                            accentClass="text-primary-600 dark:text-primary-400"
                        />
                        <SummaryCard
                            label="총 이용 건수"
                            value={`${result.total.count.toLocaleString()}건`}
                            sub={periodLabel}
                            borderClass="border-emerald-500"
                            accentClass="text-emerald-600 dark:text-emerald-400"
                        />
                        <SummaryCard
                            label="총 연인원"
                            value={`${result.total.cumulativePeople.toLocaleString()}명`}
                            sub={`실인원 ${result.total.uniquePeople.toLocaleString()}명`}
                            borderClass="border-violet-500"
                            accentClass="text-violet-600 dark:text-violet-400"
                        />
                    </div>

                    <div className="glass-card p-6">
                        {loading ? (
                            <div className="flex justify-center py-20"><div className="w-8 h-8 spinner" /></div>
                        ) : error ? (
                            <div role="alert" className="flex flex-col items-center gap-4 py-12 text-center">
                                <p className="text-sm text-red-600 dark:text-red-300">
                                    실적 데이터를 불러오지 못했습니다. 네트워크 상태를 확인한 뒤 다시 시도해 주세요.
                                </p>
                                <button type="button" onClick={refetch} className="btn-secondary" aria-label="실적 데이터 다시 불러오기">
                                    다시 시도
                                </button>
                            </div>
                        ) : (
                            <>
                                {result.unclassifiedPrograms.length > 0 && (
                                    <p role="status" className="mb-4 text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 rounded-lg px-3 py-2">
                                        분류표에 없는 프로그램 {result.unclassifiedPrograms.length}개를 &apos;미분류&apos;로 집계했습니다
                                        ({result.unclassifiedPrograms.slice(0, 5).join(', ')}
                                        {result.unclassifiedPrograms.length > 5 ? ' 외' : ''}).
                                        설정 &gt; 프로그램 분류표에 등록하면 대분류·중분류로 잡힙니다.
                                    </p>
                                )}

                                <div className="overflow-x-auto">
                                    <table className="w-full text-sm" aria-label="대분류·중분류별 프로그램 참여 실적">
                                        <thead>
                                            <tr className="border-b border-surface-200 dark:border-surface-700 text-surface-500">
                                                <th scope="col" className="text-left font-semibold py-2 px-3">대분류</th>
                                                <th scope="col" className="text-left font-semibold py-2 px-3">중분류</th>
                                                <th scope="col" className="text-right font-semibold py-2 px-3">건수</th>
                                                <th scope="col" className="text-right font-semibold py-2 px-3">실인원</th>
                                                <th scope="col" className="text-right font-semibold py-2 px-3">연인원</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {result.rows.length === 0 ? (
                                                <tr>
                                                    <td colSpan={5} className="py-12 text-center text-sm text-surface-500 dark:text-surface-400">
                                                        선택한 기간·이용자의 프로그램 참여 기록이 없습니다.
                                                    </td>
                                                </tr>
                                            ) : (
                                                result.rows.map(row => (
                                                    <tr
                                                        key={`${row.mainCategory} ${row.midCategory}`}
                                                        className="border-b border-surface-100 dark:border-surface-800 hover:bg-surface-50 dark:hover:bg-surface-800/50"
                                                    >
                                                        <td className="py-2 px-3">
                                                            <span className="inline-flex items-center text-xs font-medium px-2 py-0.5 rounded-full bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300">
                                                                {row.mainCategory}
                                                            </span>
                                                        </td>
                                                        <td className="py-2 px-3 text-surface-800 dark:text-surface-100">{row.midCategory}</td>
                                                        <td className="py-2 px-3 text-right tabular-nums text-surface-700 dark:text-surface-200">{row.count.toLocaleString()}</td>
                                                        <td className="py-2 px-3 text-right tabular-nums text-surface-700 dark:text-surface-200">{row.uniquePeople.toLocaleString()}</td>
                                                        <td className="py-2 px-3 text-right tabular-nums text-surface-700 dark:text-surface-200">{row.cumulativePeople.toLocaleString()}</td>
                                                    </tr>
                                                ))
                                            )}
                                        </tbody>
                                        {result.rows.length > 0 && (
                                            <tfoot>
                                                <tr className="border-t-2 border-surface-300 dark:border-surface-600 font-bold text-surface-900 dark:text-surface-50">
                                                    <td className="py-2 px-3" colSpan={2}>합계</td>
                                                    <td className="py-2 px-3 text-right tabular-nums">{result.total.count.toLocaleString()}</td>
                                                    <td className="py-2 px-3 text-right tabular-nums">{result.total.uniquePeople.toLocaleString()}</td>
                                                    <td className="py-2 px-3 text-right tabular-nums">{result.total.cumulativePeople.toLocaleString()}</td>
                                                </tr>
                                            </tfoot>
                                        )}
                                    </table>
                                </div>

                                <div className="mt-4 space-y-1 text-xs text-surface-500 dark:text-surface-400">
                                    <p>* 건수는 선택 기간·선택 이용자의 참여 기록 수, 실인원은 중복을 제외한 이용자 수, 연인원은 월별 실인원의 합입니다.</p>
                                    <p>* 합계는 각 열의 단순 합입니다. 한 사람이 여러 분류에 참여하면 분류마다 1명으로 세어집니다.</p>
                                    {dedupDiffers && (
                                        <p>
                                            * 참고 — 분류를 가로질러 중복을 제거하면 실인원 {result.dedupedTotal.uniquePeople.toLocaleString()}명 ·
                                            연인원 {result.dedupedTotal.cumulativePeople.toLocaleString()}명입니다 (기관 전체 기준 고유 인원).
                                        </p>
                                    )}
                                    <p>* 결석·빈 슬롯 기록과 프로그램명이 비어 있는 기록은 집계에서 제외합니다.</p>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
