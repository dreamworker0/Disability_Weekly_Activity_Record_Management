/**
 * AdminDashboard — 관리자 대시보드 (장애인주간활동 도메인)
 */
import { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { auth } from '../../lib/firebase';
import { refreshTokenSilently } from '../../lib/tokenRefresh';
import { getOrganizationMembers, getOrganization } from '../../lib/firestore';
import { SkeletonStatCard } from '../common/Skeleton';
import type { Organization } from '../../types/organization';
import AdminOnboardingWizard from './AdminOnboardingWizard';
import AdminWorkflowGuide from './AdminWorkflowGuide';
import { useBeneficiaries } from '../../hooks/firestore/useBeneficiaries';
import { getPendingReviewRecords, getTodayActivities } from '../../lib/firestore/activityRecords';
import type { ActivityRecord } from '../../types/activityRecord';
import type { Beneficiary } from '../../types/beneficiary';
import ActivityRecordModal from './ActivityRecordModal';
import ErrorBoundary from '../common/ErrorBoundary';
import { toast } from 'react-hot-toast';
import { logger } from '../../lib/logger';

export default function AdminDashboard() {
    const { userData } = useAuth();
    const [stats, setStats] = useState({
        todayPresent: 0,
        todayAbsent: 0,
        pendingCount: 0,
        voucherWarningCount: 0,
    });
    
    const [pendingRecords, setPendingRecords] = useState<ActivityRecord[]>([]);
    const [todayRecords, setTodayRecords] = useState<ActivityRecord[]>([]);
    const { beneficiaries, loading: benLoading } = useBeneficiaries(userData?.organizationId || undefined);
    const [loading, setLoading] = useState(true);
    const [showOnboarding, setShowOnboarding] = useState(false);
    const [inviteCode, setInviteCode] = useState('');
    const [memberCount, setMemberCount] = useState(0);

    const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);

    const loadData = async (retryCount = 0) => {
        if (!userData?.organizationId) return;
        const orgId = userData.organizationId;
        try {
            const [members, pending, today] = await Promise.all([
                getOrganizationMembers(orgId),
                getPendingReviewRecords(orgId),
                getTodayActivities(orgId),
            ]);

            setPendingRecords(pending);
            setTodayRecords(today);

            // 출석자 수 산정 (등원 시간이 입력된 고유 이용자 수)
            // 직원 모달은 등원 시각을 startTime에 저장하므로 arrivalTime || startTime 으로 판정한다.
            const presentBeneficiaryIds = new Set(
                today.filter(r => r.status !== 'absent' && (r.arrivalTime || r.startTime)).map(r => r.beneficiaryId)
            );
            // 확정 결석 수 산정 (직원이 명시적으로 결석 등록한 고유 이용자 수)
            const absentBeneficiaryIds = new Set(
                today.filter(r => r.status === 'absent').map(r => r.beneficiaryId)
            );

            setStats({
                todayPresent: presentBeneficiaryIds.size,
                todayAbsent: absentBeneficiaryIds.size,
                pendingCount: pending.length,
                voucherWarningCount: 0, // TODO: 추후 바우처 로직 구현 시 반영
            });

            setMemberCount(members.length);
        } catch (err) {
            const firebaseErr = err as { code?: string; message?: string };
            const isPermError = firebaseErr.code === 'permission-denied'
                || firebaseErr.message?.includes('Missing or insufficient permissions');

            if (isPermError && retryCount < 2) {
                const delayMs = 1500 * Math.pow(2, retryCount);
                console.debug(`대시보드 권한 오류 — 토큰 갱신 후 재시도 (${retryCount + 1}/2, ${delayMs}ms 대기)`);
                try { if (auth.currentUser) await refreshTokenSilently(auth.currentUser); } catch { /* noop */ }
                await new Promise(r => setTimeout(r, delayMs));
                return loadData(retryCount + 1);
            }
            logger.error('대시보드 로드 실패:', err);
            
            const errorMessage = err instanceof Error ? err.message : (firebaseErr.message || String(err) || '알 수 없는 오류');
            toast.error(`대시보드 로드 실패: ${errorMessage}`);
            
            if (isPermError && retryCount >= 2 && !showOnboarding) {
                setShowOnboarding(true);
            }
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadData();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userData?.organizationId]);

    useEffect(() => {
        if (!loading && !benLoading && userData?.organizationId) {
            if (AdminOnboardingWizard.shouldShow(beneficiaries.length, memberCount)) {
                setShowOnboarding(true);
                getOrganization(userData.organizationId).then(org => {
                    setInviteCode((org as Organization)?.inviteCode || '');
                }).catch(() => {});
            }
        }
    }, [loading, benLoading, beneficiaries.length, memberCount, userData?.organizationId]);

    // 모달 닫힐 때 데이터 리프레시 (승인 처리 반영)
    const handleCloseModal = () => {
        setSelectedRecordId(null);
        loadData(); 
    };

    const statCards = useMemo(() => [
        { label: '오늘 등원 인원', value: `${stats.todayPresent}명 / ${beneficiaries.length}명`, icon: '🏃', color: 'bg-primary-50 dark:bg-primary-900/30 text-primary-600 dark:text-primary-400' },
        { label: '오늘 결석', value: `${stats.todayAbsent}명`, icon: '🚫', color: stats.todayAbsent > 0 ? 'bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400' : 'bg-surface-50 dark:bg-surface-800 text-surface-500' },
        { label: '검토 대기 기록', value: `${stats.pendingCount}건`, icon: '⏳', color: stats.pendingCount > 0 ? 'bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400' : 'bg-surface-50 dark:bg-surface-800 text-surface-500' },
        { label: '바우처 부족 의심', value: `${stats.voucherWarningCount}명`, icon: '💳', color: 'bg-rose-50 dark:bg-rose-900/30 text-rose-600 dark:text-rose-400' },
    ], [stats.todayPresent, stats.todayAbsent, stats.pendingCount, stats.voucherWarningCount, beneficiaries.length]);

    // 특이사항이 있는 오늘 활동 필터링 (결석 기록은 별도 패널에서 다루므로 제외)
    const specialRecords = useMemo(() =>
        todayRecords.filter(r => r.status !== 'absent' && (r.specialNote || (r.bodyTemp && parseFloat(r.bodyTemp) >= 37.5))),
    [todayRecords]);

    // 확정 결석 — 직원이 명시적으로 결석 등록한 기록 (사유 포함)
    const confirmedAbsentRecords = useMemo(() =>
        todayRecords.filter(r => r.status === 'absent'),
    [todayRecords]);
    const absentBeneficiaryIds = useMemo(() =>
        new Set(confirmedAbsentRecords.map(r => r.beneficiaryId)),
    [confirmedAbsentRecords]);

    // 미등원 의심 (10시 이후, 등원 기록도 결석 등록도 없는 이용자)
    const isPast10AM = new Date().getHours() >= 10;
    const presentIds = useMemo(() =>
        new Set(todayRecords.filter(r => r.status !== 'absent' && (r.arrivalTime || r.startTime)).map(r => r.beneficiaryId)),
    [todayRecords]);

    const absentBeneficiaries = useMemo(() =>
        beneficiaries.filter(b => !presentIds.has(b.id) && !absentBeneficiaryIds.has(b.id)),
    [beneficiaries, presentIds, absentBeneficiaryIds]);

    return (
        <div className="w-full mx-auto animate-fade-in">
            {showOnboarding && (
                <AdminOnboardingWizard
                    inviteCode={inviteCode}
                    onDismiss={() => setShowOnboarding(false)}
                />
            )}
            <AdminWorkflowGuide
                organizationId={userData?.organizationId}
                beneficiaryCount={beneficiaries.length}
                hidden={showOnboarding}
            />
            <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-100 mb-6">대시보드</h1>
            
            {/* 1. Summary Cards */}
            <ErrorBoundary fallback={<div className="glass-card p-6 text-center text-red-500 dark:text-red-400">통계 요약을 불러오지 못했습니다.</div>}>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-8">
                    {loading
                        ? Array.from({ length: 4 }).map((_, i) => <SkeletonStatCard key={i} />)
                        : statCards.map((stat) => (
                            <div key={stat.label} className="glass-card p-4">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="min-w-0">
                                        <p className="text-xs text-surface-500 dark:text-surface-400 mb-1">{stat.label}</p>
                                        <p className="text-xl font-bold text-surface-900 dark:text-surface-100">{stat.value}</p>
                                    </div>
                                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg flex-shrink-0 ${stat.color}`}>
                                        {stat.icon}
                                    </div>
                                </div>
                            </div>
                        ))}
                </div>
            </ErrorBoundary>

            {/* 2. Action Items: 검토 대기 중인 활동 기록 */}
            <ErrorBoundary fallback={<div className="glass-card p-6 text-center text-red-500 dark:text-red-400">승인 대기 기록을 불러오지 못했습니다.</div>}>
                <h2 className="text-lg font-bold text-surface-900 dark:text-surface-100 mb-4 flex items-center gap-2">
                    <span>승인 대기 기록</span>
                    {stats.pendingCount > 0 && (
                        <span className="bg-amber-100 text-amber-700 text-xs px-2 py-0.5 rounded-full font-medium">
                            {stats.pendingCount}건 처리 필요
                        </span>
                    )}
                </h2>
                <div className="glass-card overflow-hidden mb-8">
                    {pendingRecords.length > 0 ? (
                        <div className="divide-y divide-surface-100 dark:divide-surface-800 max-h-[300px] overflow-y-auto">
                            {pendingRecords.map(record => (
                                <button 
                                    key={record.id} 
                                    onClick={() => setSelectedRecordId(record.id)}
                                    className="w-full text-left p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-surface-50 dark:hover:bg-surface-800/50 transition-colors"
                                >
                                    <div>
                                        <div className="flex items-center gap-2 mb-1">
                                            <span className="font-semibold text-surface-900 dark:text-surface-100">{record.beneficiaryName}</span>
                                            <span className="text-xs bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full font-medium">검토 대기</span>
                                            <span className="text-xs bg-primary-100 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300 px-2 py-0.5 rounded-full">
                                                {record.programCategory}
                                            </span>
                                        </div>
                                        <p className="text-sm text-surface-500 dark:text-surface-400 line-clamp-1">{record.supportContent || '내용 없음'}</p>
                                    </div>
                                    <div className="text-left sm:text-right text-xs text-surface-400">
                                        <p>{record.date}</p>
                                        <p className="mt-0.5">작성: {new Date(record.createdAt).toLocaleString('ko-KR')}</p>
                                    </div>
                                </button>
                            ))}
                        </div>
                    ) : (
                        <div className="p-8 text-center">
                            <div className="text-4xl mb-3 text-surface-300">✅</div>
                            <p className="text-surface-500 dark:text-surface-400 font-medium">모든 기록의 검토가 완료되었습니다.</p>
                        </div>
                    )}
                </div>
            </ErrorBoundary>

            {/* 3. Monitoring: 출결 및 특이사항 */}
            <ErrorBoundary fallback={<div className="glass-card p-6 text-center text-red-500 dark:text-red-400">모니터링 정보를 불러오지 못했습니다.</div>}>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* 미등원/결석 의심 */}
                    <div>
                        <h2 className="text-lg font-bold text-surface-900 dark:text-surface-100 mb-4 flex items-center gap-2">
                            <span>미등원/결석 알림</span>
                            <span className="text-xs font-normal text-surface-500">(오늘 기준)</span>
                        </h2>
                        <div className="glass-card overflow-hidden">
                            {(confirmedAbsentRecords.length > 0 || (isPast10AM && absentBeneficiaries.length > 0)) ? (
                                <div className="max-h-[250px] overflow-y-auto">
                                    {/* 확정 결석 (직원이 결석 등록 — 사유 포함) */}
                                    {confirmedAbsentRecords.length > 0 && (
                                        <div className="divide-y divide-surface-100 dark:divide-surface-800">
                                            {confirmedAbsentRecords.map(rec => (
                                                <div key={rec.id} className="p-3 flex items-center justify-between gap-3">
                                                    <div className="min-w-0">
                                                        <span className="font-medium text-surface-900 dark:text-surface-100">{rec.beneficiaryName}</span>
                                                        {rec.specialNote && (
                                                            <p className="text-xs text-surface-500 dark:text-surface-400 line-clamp-1 mt-0.5">{rec.specialNote}</p>
                                                        )}
                                                    </div>
                                                    <span className="shrink-0 text-xs font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">
                                                        결석
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                    {/* 미등원 의심 (등원·결석 기록 모두 없음) */}
                                    {isPast10AM && absentBeneficiaries.length > 0 && (
                                        <div className="divide-y divide-surface-100 dark:divide-surface-800 border-t border-surface-100 dark:border-surface-800">
                                            {absentBeneficiaries.map(b => (
                                                <div key={b.id} className="p-3 flex items-center justify-between">
                                                    <span className="font-medium text-surface-900 dark:text-surface-100">{b.name}</span>
                                                    <span className="text-xs text-rose-500 font-medium flex items-center gap-1">
                                                        <div className="w-1.5 h-1.5 rounded-full bg-rose-500"></div> 등원 지연
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <div className="p-6 text-center">
                                    <p className="text-surface-500 dark:text-surface-400 text-sm">
                                        {!isPast10AM ? "오전 10시 이후부터 미등원 알림이 표시됩니다." : "모든 이용자가 등원했습니다."}
                                    </p>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* 특이사항 */}
                    <div>
                        <h2 className="text-lg font-bold text-surface-900 dark:text-surface-100 mb-4 flex items-center gap-2">
                            <span>오늘의 특이사항</span>
                            {specialRecords.length > 0 && <span className="bg-rose-100 text-rose-700 text-xs px-2 py-0.5 rounded-full">{specialRecords.length}건</span>}
                        </h2>
                        <div className="glass-card overflow-hidden">
                            {specialRecords.length > 0 ? (
                                <div className="divide-y divide-surface-100 dark:divide-surface-800 max-h-[250px] overflow-y-auto">
                                    {specialRecords.map(record => (
                                        <div key={record.id} className="p-3">
                                            <div className="flex items-center gap-2 mb-1">
                                                <span className="font-bold text-surface-900 dark:text-surface-100">{record.beneficiaryName}</span>
                                                {record.bodyTemp && parseFloat(record.bodyTemp) >= 37.5 && (
                                                    <span className="text-xs bg-rose-100 text-rose-700 px-1.5 py-0.5 rounded font-medium">발열({record.bodyTemp}도)</span>
                                                )}
                                            </div>
                                            <p className="text-sm text-surface-600 dark:text-surface-300">{record.specialNote || record.supportContent}</p>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <div className="p-6 text-center">
                                    <p className="text-surface-500 dark:text-surface-400 text-sm">보고된 특이사항이 없습니다.</p>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </ErrorBoundary>

            {/* 승인 모달 연동 */}
            {selectedRecordId && (() => {
                const targetRecord = pendingRecords.find(r => r.id === selectedRecordId) || todayRecords.find(r => r.id === selectedRecordId);
                return (
                    <ActivityRecordModal
                        isOpen={!!selectedRecordId}
                        onClose={handleCloseModal}
                        selectedDate={targetRecord?.date || ''}
                        selectedClient={targetRecord?.beneficiaryId || ''}
                        clientGroup={''}
                        plans={[]}
                        records={todayRecords}
                        setRecords={setTodayRecords}
                        beneficiaries={beneficiaries}
                        employees={[]} // 대시보드에서는 직원 목록 필요시 추가 로드
                        organizationId={userData?.organizationId || ''}
                        userId={userData?.uid || ''}
                    />
                );
            })()}
        </div>
    );
}
