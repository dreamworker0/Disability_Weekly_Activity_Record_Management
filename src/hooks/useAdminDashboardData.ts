/**
 * useAdminDashboardData — 관리자 대시보드 데이터 로딩 훅
 * AdminDashboard.tsx에서 추출된 state, loadData, useEffect, useMemo 로직
 */
import { useState, useEffect, useMemo, useCallback } from 'react';
import { auth } from '../lib/firebase';
import { refreshTokenSilently } from '../lib/tokenRefresh';
import { getOrganizationMembers, getOrganization } from '../lib/firestore';
import { useBeneficiaries } from './firestore/useBeneficiaries';
import { getPendingReviewRecords, getTodayActivities } from '../lib/firestore/activityRecords';
import { schedulePrefetchMonthlyData } from '../lib/prefetchMonthlyData';
import type { ActivityRecord } from '../types/activityRecord';
import type { Organization } from '../types/organization';
import type { Beneficiary } from '../types/beneficiary';
import AdminOnboardingWizard from '../components/admin/AdminOnboardingWizard';
import { toast } from '../lib/notify';
import { logger } from '../lib/logger';

interface UserData {
  organizationId?: string | null;
  uid?: string;
  role?: string;
  [key: string]: unknown;
}

interface DashboardStats {
  todayPresent: number;
  todayAbsent: number;
  pendingCount: number;
}

interface StatCard {
  label: string;
  value: string;
  icon: string;
  color: string;
}

interface AdminDashboardData {
  stats: DashboardStats;
  loading: boolean;
  pendingRecords: ActivityRecord[];
  todayRecords: ActivityRecord[];
  beneficiaries: Beneficiary[];
  benLoading: boolean;
  showOnboarding: boolean;
  inviteCode: string;
  memberCount: number;
  selectedRecordId: string | null;
  specialRecords: ActivityRecord[];
  confirmedAbsentRecords: ActivityRecord[];
  absentBeneficiaries: Beneficiary[];
  isPast10AM: boolean;
  statCards: StatCard[];
  setSelectedRecordId: (id: string | null) => void;
  setShowOnboarding: (show: boolean) => void;
  handleCloseModal: () => void;
  setTodayRecords: React.Dispatch<React.SetStateAction<ActivityRecord[]>>;
}

export function useAdminDashboardData(userData: UserData | null): AdminDashboardData {
    const [stats, setStats] = useState<DashboardStats>({
        todayPresent: 0,
        todayAbsent: 0,
        pendingCount: 0,
    });
    
    const [pendingRecords, setPendingRecords] = useState<ActivityRecord[]>([]);
    const [todayRecords, setTodayRecords] = useState<ActivityRecord[]>([]);
    const { beneficiaries, loading: benLoading } = useBeneficiaries(userData?.organizationId || undefined);
    const [loading, setLoading] = useState(true);
    const [showOnboarding, setShowOnboarding] = useState(false);
    const [inviteCode, setInviteCode] = useState('');
    const [memberCount, setMemberCount] = useState(0);

    const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);

    // 기관 관리자 본인 권한인지 — 위임받아 대시보드만 보는 직원과 구분한다.
    const isPrivileged = userData?.role === 'admin' || userData?.role === 'superAdmin';

    // 재시도는 자기 자신을 다시 부른다. 바깥 변수 `loadData` 가 아니라 **함수 표현식 자신의 이름**
    // 으로 부른다 — 초기화가 끝나기 전의 변수를 읽는 꼴이라 react-hooks/immutability 가 막는다.
    const loadData = useCallback(async function load(retryCount = 0): Promise<void> {
        if (!userData?.organizationId) return;
        const orgId = userData.organizationId;
        try {
            // 멤버 목록(users)만 rules 상 **관리자 전용**이다(`isOrgAdmin`).
            // 대시보드 메뉴는 직원에게 위임할 수 있으므로(adminMenuRegistry 의 'dashboard'
            // 는 alwaysAdminOnly 가 아니다), 직원이 이 목록을 조회하면 permission-denied 가
            // 난다. 예전엔 세 쿼리를 한 Promise.all 로 묶어 이 하나가 대시보드 전체를
            // 무너뜨렸다 — 직원에게는 아예 요청하지 않는다.
            // (memberCount 는 관리자 온보딩 위자드 판단에만 쓰여 직원에겐 필요 없다.)
            const canReadMembers = isPrivileged;

            const [members, pending, today] = await Promise.all([
                canReadMembers ? getOrganizationMembers(orgId) : Promise.resolve(null),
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
            });

            if (members) setMemberCount(members.length);
        } catch (err) {
            const firebaseErr = err as { code?: string; message?: string };
            const isPermError = firebaseErr.code === 'permission-denied'
                || firebaseErr.message?.includes('Missing or insufficient permissions');

            if (isPermError && retryCount < 2) {
                const delayMs = 1500 * Math.pow(2, retryCount);
                console.debug(`대시보드 권한 오류 — 토큰 갱신 후 재시도 (${retryCount + 1}/2, ${delayMs}ms 대기)`);
                try { if (auth.currentUser) await refreshTokenSilently(auth.currentUser); } catch { /* noop */ }
                await new Promise(r => setTimeout(r, delayMs));
                return load(retryCount + 1);
            }
            logger.error('대시보드 로드 실패:', err);
            
            const errorMessage = err instanceof Error ? err.message : (firebaseErr.message || String(err) || '알 수 없는 오류');
            toast.error(`대시보드 로드 실패: ${errorMessage}`);
            
            // 온보딩 위자드는 **기관 개설 직후의 관리자**를 위한 설정 안내다.
            // 위임받은 직원에게 띄우면 권한도 없는 "이용자 등록하러 가기"를 권하게 되므로
            // 관리자에게만 띄운다.
            if (isPermError && retryCount >= 2 && !showOnboarding && isPrivileged) {
                setShowOnboarding(true);
            }
        } finally {
            setLoading(false);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userData?.organizationId, isPrivileged]);

    useEffect(() => {
        loadData();
    }, [loadData]);

    // 대시보드에 머무는 동안 활동기록지·활동계획 관리의 당월 데이터를 백그라운드로
    // 미리 받아두어, 해당 메뉴의 세션 첫 진입도 스피너 없이 즉시 뜨게 한다.
    useEffect(() => {
        if (userData?.organizationId) schedulePrefetchMonthlyData(userData.organizationId);
    }, [userData?.organizationId]);

    useEffect(() => {
        // 직원은 memberCount 를 조회하지 않아(0 고정) shouldShow 가 항상 참이 된다.
        // 관리자 전용 설정 안내이므로 여기서도 관리자만 대상으로 한다.
        if (!loading && !benLoading && userData?.organizationId && isPrivileged) {
            if (AdminOnboardingWizard.shouldShow(beneficiaries.length, memberCount)) {
                setShowOnboarding(true);
                getOrganization(userData.organizationId).then(org => {
                    setInviteCode((org as Organization)?.inviteCode || '');
                }).catch(() => {});
            }
        }
    }, [loading, benLoading, beneficiaries.length, memberCount, userData?.organizationId, isPrivileged]);

    // 모달 닫힐 때 데이터 리프레시 (승인 처리 반영)
    const handleCloseModal = useCallback(() => {
        setSelectedRecordId(null);
        loadData(); 
    }, [loadData]);

    const statCards = useMemo<StatCard[]>(() => [
        { label: '오늘 등원 인원', value: `${stats.todayPresent}명 / ${beneficiaries.length}명`, icon: '🏃', color: 'bg-primary-50 dark:bg-primary-900/30 text-primary-600 dark:text-primary-400' },
        { label: '오늘 결석', value: `${stats.todayAbsent}명`, icon: '🚫', color: stats.todayAbsent > 0 ? 'bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400' : 'bg-surface-50 dark:bg-surface-800 text-surface-500' },
        { label: '검토 대기 기록', value: `${stats.pendingCount}건`, icon: '⏳', color: stats.pendingCount > 0 ? 'bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400' : 'bg-surface-50 dark:bg-surface-800 text-surface-500' },
    ], [stats.todayPresent, stats.todayAbsent, stats.pendingCount, beneficiaries.length]);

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

    return {
        stats,
        loading,
        pendingRecords,
        todayRecords,
        beneficiaries,
        benLoading,
        showOnboarding,
        inviteCode,
        memberCount,
        selectedRecordId,
        specialRecords,
        confirmedAbsentRecords,
        absentBeneficiaries,
        isPast10AM,
        statCards,
        setSelectedRecordId,
        setShowOnboarding,
        handleCloseModal,
        setTodayRecords,
    };
}
