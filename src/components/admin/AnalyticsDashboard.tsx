/**
 * AnalyticsDashboard — 활동 분석 통계 화면의 탭 셸.
 *
 * - **활동 분석**: 선택한 달의 활동시간·국비/시비 당사자별 누적 (ActivityAnalysisTab)
 * - **프로그램 실적**: 기간·이용자별 대분류/중분류 참여 실적 (ProgramPerformanceTab)
 *
 * 탭은 활성일 때만 마운트한다 — 두 탭이 서로 다른 기간의 활동기록을 읽으므로,
 * 안 보는 탭까지 미리 읽으면 Firestore 읽기가 두 배가 된다.
 */
import { useState } from 'react';
import ActivityAnalysisTab from './ActivityAnalysisTab';
import ProgramPerformanceTab from './ProgramPerformanceTab';

type TabKey = 'analysis' | 'performance';

const TABS: { key: TabKey; label: string }[] = [
    { key: 'analysis', label: '활동 분석' },
    { key: 'performance', label: '프로그램 실적' },
];

export default function AnalyticsDashboard() {
    const [activeTab, setActiveTab] = useState<TabKey>('analysis');

    return (
        <div className="w-full mx-auto animate-fade-in pb-16 space-y-6">
            <div>
                <h1 className="text-xl font-bold text-surface-900 dark:text-surface-100">활동 분석 통계</h1>
                <p className="text-xs text-surface-500 dark:text-surface-400 mt-0.5">월별 활동기록 현황과 프로그램 참여 실적을 확인합니다</p>
            </div>

            <div role="tablist" aria-label="통계 화면 전환" className="inline-flex p-1 bg-surface-100 dark:bg-surface-800 rounded-lg">
                {TABS.map(tab => (
                    <button
                        key={tab.key}
                        type="button"
                        role="tab"
                        id={`analytics-tab-${tab.key}`}
                        aria-selected={activeTab === tab.key}
                        aria-controls={`analytics-panel-${tab.key}`}
                        onClick={() => setActiveTab(tab.key)}
                        className={`px-6 py-2 rounded-md text-sm font-medium transition-colors ${
                            activeTab === tab.key
                                ? 'bg-white dark:bg-surface-700 text-primary-600 dark:text-primary-400 shadow'
                                : 'text-surface-500 hover:text-surface-700 dark:text-surface-400 dark:hover:text-surface-200'
                        }`}
                    >
                        {tab.label}
                    </button>
                ))}
            </div>

            <div
                role="tabpanel"
                id={`analytics-panel-${activeTab}`}
                aria-labelledby={`analytics-tab-${activeTab}`}
            >
                {activeTab === 'analysis' ? <ActivityAnalysisTab /> : <ProgramPerformanceTab />}
            </div>
        </div>
    );
}
