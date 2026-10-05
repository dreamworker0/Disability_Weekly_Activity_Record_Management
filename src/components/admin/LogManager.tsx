import { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useAuditView } from '../../hooks/useAuditView';
import { fetchMonthlyOrgData } from '../../lib/firestore/monthlyOrgData';
import { getProgramChangeLogsByMonth, hasAnyProgramChangeLog } from '../../lib/firestore/programChangeLogs';
import { buildActivityLogRows, type ActivityLogRow } from '../../lib/activityLogRows';
import type { ProgramChangeLog } from '../../schemas/programChangeLog';
import { logger } from '../../lib/logger';
import ErrorBoundary from '../common/ErrorBoundary';
import AccessLogTab from './AccessLogTab';
import LogFilterBar from './LogFilterBar';
import {
    EMPTY_ACTIVITY_FILTER,
    EMPTY_PROGRAM_CHANGE_FILTER,
    filterActivityLogRows,
    filterProgramChangeLogs,
    isFilterActive,
    uniqueSorted,
    type ActivityLogFilter,
    type ProgramChangeFilter,
} from '../../lib/logFilters';

const fmt = (n: number) => n.toLocaleString('ko-KR');
const toOptions = (values: string[]) => values.map(v => ({ value: v, label: v }));

type LogTab = 'activity' | 'program' | 'access';

/** 활동기록 조회 한 페이지 행 수 — 기관 전체 한 달치는 수천 줄이라 한 번에 그리면 무겁고 읽기도 어렵다 */
const PAGE_SIZE = 50;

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
    // '프로그램 변경 이력'은 「공통 프로그램 변경」을 쓴 기관에만 보인다. 2026-10 기준 승인 기관 모두 0건이라
    // 빈 탭이 혼란만 줬다. 개별 프로그램 수정은 접속기록 점검(자료: 활동계획·활동기록 / 수행업무: 변경)에서 본다.
    const [hasProgramLogs, setHasProgramLogs] = useState(false);
    useEffect(() => {
        const orgId = userData?.organizationId;
        if (!orgId) return;
        let cancelled = false;
        hasAnyProgramChangeLog(orgId)
            .then(has => { if (!cancelled) setHasProgramLogs(has); })
            .catch(err => logger.warn('[LogManager] 프로그램 변경 이력 존재 확인 실패 — 탭을 숨긴다', err));
        return () => { cancelled = true; };
    }, [userData?.organizationId]);
    const [yearMonth, setYearMonth] = useState(() => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    });
    
    const [activities, setActivities] = useState<ActivityLogRow[]>([]);
    const [programLogs, setProgramLogs] = useState<ProgramChangeLog[]>([]);
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState(false);
    const [page, setPage] = useState(1);
    const [activityFilter, setActivityFilter] = useState<ActivityLogFilter>(EMPTY_ACTIVITY_FILTER);
    const [programFilter, setProgramFilter] = useState<ProgramChangeFilter>(EMPTY_PROGRAM_CHANGE_FILTER);

    // 필터가 바뀌면 첫 페이지로 — 3페이지를 보다가 좁히면 빈 페이지가 남는다
    const updateActivityFilter = (patch: Partial<ActivityLogFilter>) => {
        setActivityFilter(f => ({ ...f, ...patch }));
        setPage(1);
    };
    const updateProgramFilter = (patch: Partial<ProgramChangeFilter>) => setProgramFilter(f => ({ ...f, ...patch }));

    const filteredActivities = useMemo(() => filterActivityLogRows(activities, activityFilter), [activities, activityFilter]);
    const filteredProgramLogs = useMemo(() => filterProgramChangeLogs(programLogs, programFilter), [programLogs, programFilter]);
    const activityOptions = useMemo(() => ({
        beneficiaries: toOptions(uniqueSorted(activities.map(r => r.beneficiaryName))),
        programs: toOptions(uniqueSorted(activities.map(r => r.program))),
        staff: toOptions(uniqueSorted(activities.map(r => r.staffName))),
    }), [activities]);
    const programOptions = useMemo(() => ({
        groups: toOptions(uniqueSorted(programLogs.map(l => l.group))),
        changedBy: toOptions(uniqueSorted(programLogs.map(l => l.changedByName))),
    }), [programLogs]);

    const totalPages = Math.max(1, Math.ceil(filteredActivities.length / PAGE_SIZE));
    const pagedActivities = useMemo(
        () => filteredActivities.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
        [filteredActivities, page],
    );

    useEffect(() => {
        if (!userData?.organizationId) return;
        // 접속기록 탭은 자기 데이터를 스스로 불러온다
        if (activeTab === 'access') return;
        const fetchData = async () => {
            setLoading(true);
            setLoadError(false);
            try {
                if (activeTab === 'activity') {
                    // 제공인력(반 매칭 담당자) 이름을 채우려면 매칭·직원 명단이 함께 필요하다
                    const data = await fetchMonthlyOrgData(userData.organizationId as string, yearMonth, {
                        records: true, classMatchings: true, members: true,
                    });
                    setActivities(buildActivityLogRows(data.records ?? [], data.classMatchings ?? [], data.members ?? []));
                    setPage(1);
                } else {
                    const data = await getProgramChangeLogsByMonth(userData.organizationId as string, yearMonth);
                    setProgramLogs(data);
                }
            } catch (error) {
                logger.error('데이터 조회 오류:', error);
                setLoadError(true);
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

                    {hasProgramLogs && (
                        <button
                            onClick={() => setActiveTab('program')}
                            className={`flex-1 sm:flex-none px-6 py-2 rounded-md text-sm font-medium transition-colors ${activeTab === 'program' ? 'bg-white dark:bg-surface-700 text-primary-600 dark:text-primary-400 shadow' : 'text-surface-500 hover:text-surface-700 dark:text-surface-400 dark:hover:text-surface-200'}`}
                        >
                            프로그램 변경 이력
                        </button>
                    )}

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
                    ) : loadError ? (
                        <div className="p-10 text-center text-red-500" role="alert">데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.</div>
                    ) : activeTab === 'activity' ? (
                        activities.length > 0 ? (
                            <>
                            <div className="p-4 border-b border-surface-100 dark:border-surface-800">
                                <LogFilterBar
                                    search={{
                                        id: 'activity-log-search',
                                        label: '활동기록 검색',
                                        placeholder: '이용자·프로그램·제공인력·내용 검색',
                                        value: activityFilter.query,
                                        onChange: query => updateActivityFilter({ query }),
                                    }}
                                    selects={[
                                        { id: 'activity-filter-beneficiary', label: '이용자', value: activityFilter.beneficiary, options: activityOptions.beneficiaries, onChange: beneficiary => updateActivityFilter({ beneficiary }) },
                                        { id: 'activity-filter-program', label: '프로그램', value: activityFilter.program, options: activityOptions.programs, onChange: program => updateActivityFilter({ program }) },
                                        { id: 'activity-filter-staff', label: '제공인력', value: activityFilter.staff, options: activityOptions.staff, onChange: staff => updateActivityFilter({ staff }) },
                                    ]}
                                    active={isFilterActive(activityFilter)}
                                    onReset={() => updateActivityFilter(EMPTY_ACTIVITY_FILTER)}
                                    resultText={isFilterActive(activityFilter) ? `${fmt(activities.length)}건 중 ${fmt(filteredActivities.length)}건` : undefined}
                                />
                            </div>
                            {filteredActivities.length === 0 ? (
                                <div className="p-10 text-center text-surface-500">검색 결과가 없습니다.</div>
                            ) : (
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
                                    {pagedActivities.map(row => (
                                        <tr key={row.id} className="hover:bg-surface-50 dark:hover:bg-surface-800/50">
                                            <td className="px-4 py-3 font-medium text-surface-900 dark:text-surface-100">{row.beneficiaryName}</td>
                                            <td className="px-4 py-3">
                                                <div>{row.date}</div>
                                                {row.startTime && row.endTime && (
                                                    <div className="text-xs text-surface-500">{row.startTime} ~ {row.endTime}</div>
                                                )}
                                            </td>
                                            <td className="px-4 py-3">
                                                {row.isAbsent ? (
                                                    <span className="bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300 px-2 py-0.5 rounded-full text-xs">결석</span>
                                                ) : row.program ? (
                                                    <span className="bg-primary-100 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300 px-2 py-0.5 rounded-full text-xs">{row.program}</span>
                                                ) : (
                                                    <span className="text-xs text-surface-500 dark:text-surface-400">미지정</span>
                                                )}
                                            </td>
                                            <td className="px-4 py-3">{row.staffName || '-'}</td>
                                            <td className="px-4 py-3 truncate max-w-xs" title={row.content}>{row.content || '-'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            )}
                            {totalPages > 1 && (
                                <nav className="flex items-center justify-between gap-2 px-4 py-3 border-t border-surface-100 dark:border-surface-800 text-sm" aria-label="활동기록 페이지">
                                    <span className="text-surface-500">
                                        총 {fmt(filteredActivities.length)}건 · {fmt((page - 1) * PAGE_SIZE + 1)}–{fmt(Math.min(page * PAGE_SIZE, filteredActivities.length))}번째
                                    </span>
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setPage(p => Math.max(1, p - 1))}
                                            disabled={page === 1}
                                            className="px-3 py-1 rounded-md border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-300 disabled:opacity-40"
                                            aria-label="이전 페이지"
                                        >
                                            이전
                                        </button>
                                        <span className="text-surface-600 dark:text-surface-300" aria-live="polite">{page} / {totalPages}</span>
                                        <button
                                            type="button"
                                            onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                                            disabled={page === totalPages}
                                            className="px-3 py-1 rounded-md border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-300 disabled:opacity-40"
                                            aria-label="다음 페이지"
                                        >
                                            다음
                                        </button>
                                    </div>
                                </nav>
                            )}
                            </>
                        ) : (
                            <div className="p-10 text-center text-surface-500">해당 월의 활동기록이 없습니다.</div>
                        )
                    ) : (
                        programLogs.length > 0 ? (
                            <>
                            <div className="p-4 border-b border-surface-100 dark:border-surface-800">
                                <LogFilterBar
                                    search={{
                                        id: 'program-log-search',
                                        label: '프로그램 변경 이력 검색',
                                        placeholder: '프로그램·변경 사유 검색',
                                        value: programFilter.query,
                                        onChange: query => updateProgramFilter({ query }),
                                    }}
                                    selects={[
                                        { id: 'program-filter-group', label: '반', value: programFilter.group, options: programOptions.groups, onChange: group => updateProgramFilter({ group }) },
                                        { id: 'program-filter-changed-by', label: '변경자', value: programFilter.changedBy, options: programOptions.changedBy, onChange: changedBy => updateProgramFilter({ changedBy }) },
                                    ]}
                                    active={isFilterActive(programFilter)}
                                    onReset={() => setProgramFilter(EMPTY_PROGRAM_CHANGE_FILTER)}
                                    resultText={isFilterActive(programFilter) ? `${fmt(programLogs.length)}건 중 ${fmt(filteredProgramLogs.length)}건` : undefined}
                                />
                            </div>
                            {filteredProgramLogs.length === 0 ? (
                                <div className="p-10 text-center text-surface-500">검색 결과가 없습니다.</div>
                            ) : (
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
                                    {filteredProgramLogs.map(log => (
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
                            )}
                            </>
                        ) : (
                            <div className="p-10 text-center text-surface-500">
                                <p>해당 월의 프로그램 변경 이력이 없습니다.</p>
                                <p className="mt-2 text-xs text-surface-500 dark:text-surface-400">
                                    활동기록 관리의 「공통 프로그램 변경」으로 반 전체를 한 번에 바꾼 내역만 남습니다. 개별 기록 수정은 여기에 기록되지 않습니다.
                                </p>
                            </div>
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
