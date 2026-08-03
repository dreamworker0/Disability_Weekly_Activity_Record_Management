import { useState, useEffect } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useAuditView } from '../../hooks/useAuditView';
import { getActivityRecordsByMonth } from '../../lib/firestore/activityRecords';
import { getProgramChangeLogsByMonth } from '../../lib/firestore/programChangeLogs';
import type { ActivityRecord } from '../../types/activityRecord';
import type { ProgramChangeLog } from '../../schemas/programChangeLog';
import { logger } from '../../lib/logger';
import ErrorBoundary from '../common/ErrorBoundary';
import AccessLogTab from './AccessLogTab';

type LogTab = 'activity' | 'program' | 'access';

/**
 * 탭별 접속기록 표기. **탭마다 실제로 무엇을 열었는지와 일치해야 한다** —
 * 감사 기록이 사실과 다르면 기록이 없는 것보다 나쁘다.
 * 접속기록 탭 자체도 기록한다: 누가 로그를 열람했는지도 점검 대상이다.
 */
const AUDIT_BY_TAB: Record<LogTab, { resource: string; label: string }> = {
    activity: { resource: 'activityRecords', label: '활동기록 조회' },
    program: { resource: 'programChangeLogs', label: '프로그램 변경 이력' },
    access: { resource: 'accessLogs', label: '접속기록 점검' },
};

function LogManager() {
    const { userData } = useAuth();
    const [activeTab, setActiveTab] = useState<LogTab>('activity');
    // 접속기록은 기관 admin·superAdmin 만 읽을 수 있다(보안 규칙) — 로그도 개인정보다.
    // 권한 없는 사람에게 탭을 보여 주면 눌렀을 때 권한 오류만 만난다.
    const canReviewAccessLogs = userData?.role === 'admin' || userData?.role === 'superAdmin';
    const [yearMonth, setYearMonth] = useState(() => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    });
    
    const [activities, setActivities] = useState<ActivityRecord[]>([]);
    const [programLogs, setProgramLogs] = useState<ProgramChangeLog[]>([]);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        if (!userData?.organizationId) return;
        // 접속기록 탭은 자기 데이터를 스스로 불러온다
        if (activeTab === 'access') return;
        const fetchData = async () => {
            setLoading(true);
            try {
                if (activeTab === 'activity') {
                    const data = await getActivityRecordsByMonth(userData.organizationId as string, yearMonth);
                    setActivities(data);
                } else {
                    const data = await getProgramChangeLogsByMonth(userData.organizationId as string, yearMonth);
                    setProgramLogs(data);
                }
            } catch (error) {
                logger.error('데이터 조회 오류:', error);
            } finally {
                setLoading(false);
            }
        };
        fetchData();
    }, [userData?.organizationId, activeTab, yearMonth]);

    // 접속기록 — 기관 전체의 한 달치를 훑는 화면이라 대량조회다.
    // 대상이 많아 ID 대신 조회 조건(월·탭)으로 남긴다.
    useAuditView({
        resource: AUDIT_BY_TAB[activeTab].resource,
        screen: 'LogManager',
        queryCond: `${yearMonth} / ${AUDIT_BY_TAB[activeTab].label}`,
        enabled: !loading && !!userData?.organizationId,
    });

    return (
        <div className="max-w-6xl mx-auto animate-fade-in">
            <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-100 mb-6">기록 관리</h1>
            
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 relative mb-6">
                <div className="flex p-1 bg-surface-100 dark:bg-surface-800 rounded-lg w-full sm:w-auto">
                    <button
                        onClick={() => setActiveTab('activity')}
                        className={`flex-1 sm:flex-none px-6 py-2 rounded-md text-sm font-medium transition-colors ${activeTab === 'activity' ? 'bg-white dark:bg-surface-700 text-primary-600 dark:text-primary-400 shadow' : 'text-surface-500 hover:text-surface-700 dark:text-surface-400 dark:hover:text-surface-200'}`}
                    >
                        활동기록 조회
                    </button>

                    <button
                        onClick={() => setActiveTab('program')}
                        className={`flex-1 sm:flex-none px-6 py-2 rounded-md text-sm font-medium transition-colors ${activeTab === 'program' ? 'bg-white dark:bg-surface-700 text-primary-600 dark:text-primary-400 shadow' : 'text-surface-500 hover:text-surface-700 dark:text-surface-400 dark:hover:text-surface-200'}`}
                    >
                        프로그램 변경 이력
                    </button>

                    {canReviewAccessLogs && (
                        <button
                            onClick={() => setActiveTab('access')}
                            className={`flex-1 sm:flex-none px-6 py-2 rounded-md text-sm font-medium transition-colors ${activeTab === 'access' ? 'bg-white dark:bg-surface-700 text-primary-600 dark:text-primary-400 shadow' : 'text-surface-500 hover:text-surface-700 dark:text-surface-400 dark:hover:text-surface-200'}`}
                        >
                            접속기록 점검
                        </button>
                    )}
                </div>
                
                <input 
                    type="month" 
                    value={yearMonth}
                    onChange={(e) => setYearMonth(e.target.value)}
                    className="input max-w-[200px]"
                />
            </div>

            <div className="glass-card overflow-hidden">
                <div className="overflow-x-auto">
                    {activeTab === 'access' ? (
                        <AccessLogTab yearMonth={yearMonth} />
                    ) : loading ? (
                        <div className="p-10 text-center text-surface-500">데이터를 불러오는 중입니다...</div>
                    ) : activeTab === 'activity' ? (
                        activities.length > 0 ? (
                            <table className="w-full text-sm text-left">
                                <thead className="text-xs text-surface-500 dark:text-surface-400 uppercase bg-surface-50 dark:bg-surface-800/50">
                                    <tr>
                                        <th className="px-4 py-3">이용자</th>
                                        <th className="px-4 py-3">날짜/시간</th>
                                        <th className="px-4 py-3">프로그램</th>
                                        <th className="px-4 py-3">제공인력</th>
                                        <th className="px-4 py-3 min-w-[200px]">제공내용</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                                    {activities.map(record => (
                                        <tr key={record.id} className="hover:bg-surface-50 dark:hover:bg-surface-800/50">
                                            <td className="px-4 py-3 font-medium text-surface-900 dark:text-surface-100">{record.beneficiaryName}</td>
                                            <td className="px-4 py-3">
                                                <div>{record.date}</div>
                                                <div className="text-xs text-surface-500">{record.startTime} ~ {record.endTime}</div>
                                            </td>
                                            <td className="px-4 py-3">
                                                <span className="bg-primary-100 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300 px-2 py-0.5 rounded-full text-xs">
                                                    {record.programCategory}
                                                </span>
                                            </td>
                                            <td className="px-4 py-3">{record.substituteStaffName || '담당자'}</td>
                                            <td className="px-4 py-3 truncate max-w-xs" title={record.supportContent}>{record.supportContent || '-'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        ) : (
                            <div className="p-10 text-center text-surface-500">해당 월의 활동기록이 없습니다.</div>
                        )
                    ) : (
                        programLogs.length > 0 ? (
                            <table className="w-full text-sm text-left">
                                <thead className="text-xs text-surface-500 dark:text-surface-400 uppercase bg-surface-50 dark:bg-surface-800/50">
                                    <tr>
                                        <th className="px-4 py-3">변경일시</th>
                                        <th className="px-4 py-3">반</th>
                                        <th className="px-4 py-3">적용 날짜/시간대</th>
                                        <th className="px-4 py-3">변경 프로그램</th>
                                        <th className="px-4 py-3 text-center">건수</th>
                                        <th className="px-4 py-3 min-w-[200px]">변경 사유</th>
                                        <th className="px-4 py-3">변경자</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                                    {programLogs.map(log => (
                                        <tr key={log.id} className="hover:bg-surface-50 dark:hover:bg-surface-800/50">
                                            <td className="px-4 py-3 whitespace-nowrap text-xs text-surface-500">
                                                {log.timestamp ? log.timestamp.replace('T', ' ').slice(0, 16) : '-'}
                                            </td>
                                            <td className="px-4 py-3 font-medium text-surface-900 dark:text-surface-100">{log.group || '-'}</td>
                                            <td className="px-4 py-3">
                                                <div>{log.date}</div>
                                                <div className="text-xs text-surface-500">{log.timeSlots.join(', ')}</div>
                                                {log.startTime && log.endTime && (
                                                    <div className="text-xs text-primary-500 mt-0.5">시간 → {log.startTime}~{log.endTime}</div>
                                                )}
                                            </td>
                                            <td className="px-4 py-3">
                                                <span className="bg-primary-100 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300 px-2 py-0.5 rounded-full text-xs">
                                                    {log.newProgram}
                                                </span>
                                            </td>
                                            <td className="px-4 py-3 text-center">{log.affectedCount}</td>
                                            <td className="px-4 py-3 truncate max-w-xs" title={log.reason}>{log.reason || '-'}</td>
                                            <td className="px-4 py-3">{log.changedByName || '-'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        ) : (
                            <div className="p-10 text-center text-surface-500">해당 월의 프로그램 변경 이력이 없습니다.</div>
                        )
                    )}
                </div>
            </div>
        </div>
    );
}


export default function LogManagerWrapped() {
  return (
    <ErrorBoundary>
      <LogManager />
    </ErrorBoundary>
  );
}
