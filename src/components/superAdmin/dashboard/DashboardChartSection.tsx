import React, { useMemo, Suspense, lazy } from 'react';

const ChartOrgTrend = lazy(() => import('./ChartOrgTrend'));
const ChartDAU = lazy(() => import('./ChartDAU'));
const ChartCohortRetention = lazy(() => import('./ChartCohortRetention'));
const ChartBillingTrend = lazy(() => import('./ChartBillingTrend'));
const ChartWithdrawalReasons = lazy(() => import('./ChartWithdrawalReasons'));

interface Props {
    // 일별 기관 추이
    dailyActiveOrgStats: { date: string; active: number; inactive: number; rejected: number; deleted: number; dayActive: number; dayInactive: number; dayRejected: number; dayDeleted: number }[];
    // 활성 사용자 추이
    dailyActiveUserStats: { date: string; users: number }[];
    // 기관 코호트 리텐션 (승인 월별 유지율)
    cohortRetention: { months: number; cohorts: { cohort: string; size: number; rates: (number | null)[] }[] };
    // 청구 예정 인원·금액 추세
    billingTrend: { month: string; orgs: number; beneficiaries: number; amount: number }[];
    // 탈퇴 사유 분포
    withdrawalReasons: { reason: string; count: number }[];
}

/**
 * 분석 탭의 차트 묶음.
 *
 * 배치 순서는 "무엇이 늘었나 → 남아 있나 → 얼마가 되나 → 왜 떠나나" 순이다.
 * 획득만 보면 누적 수치가 계속 올라 서비스가 건강해 보이므로, 유지·수익·이탈을 붙여 둔다.
 * (첫 직원 등록 소요시간 차트는 운영 요약 탭에 있다 — 여기서 중복 렌더하지 않는다.)
 */
function DashboardChartSection(props: Props) {
    // 각 차트 컴포넌트가 이미 React.memo를 적용하고 있으므로
    // 부모인 이 컴포넌트도 React.memo로 감싸 props 변경 없을 때 리렌더링 방지
    const content = useMemo(() => (
        <Suspense fallback={
            <div className="flex items-center justify-center py-20 text-surface-500 dark:text-surface-400">
                <div className="w-8 h-8 spinner mx-auto mb-3" />
                <p className="text-sm">데이터 시각화 준비 중...</p>
            </div>
        }>
            <ChartOrgTrend dailyActiveOrgStats={props.dailyActiveOrgStats} />
            <ChartDAU dailyActiveUserStats={props.dailyActiveUserStats} />
            <ChartCohortRetention cohortRetention={props.cohortRetention} />
            <ChartBillingTrend billingTrend={props.billingTrend} />
            <ChartWithdrawalReasons withdrawalReasons={props.withdrawalReasons} />
        </Suspense>
    ), [props]);

    return content;
}

const MemoizedDashboardChartSection = React.memo(DashboardChartSection);
export default MemoizedDashboardChartSection;
