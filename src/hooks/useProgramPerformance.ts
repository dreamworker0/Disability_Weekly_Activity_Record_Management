/**
 * useProgramPerformance — 프로그램 참여 실적 탭의 데이터 로딩.
 *
 * 선택한 **기간(월 목록)** 의 활동기록과 프로그램 분류표를 읽어 온다.
 * 집계 자체는 하지 않는다 — 이용자 체크박스를 토글할 때마다 다시 읽지 않도록,
 * 기간이 바뀔 때만 여기서 읽고 이용자 필터링은 화면에서 메모이즈해 계산한다.
 *
 * 읽기 비용: 월별 조회는 `getActivityRecordsByMonth`(월 델타 캐시 + 60초 localCache)를 그대로
 * 재사용한다 — 12개월을 골라도 재진입 시 변경분만 읽는다. 직접 컬렉션을 훑지 말 것
 * (ADR-0005 · `.agent/skills/firestore-query-optimization`).
 */
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { getActivityRecordsByMonth } from '../lib/firestore/activityRecords';
import { getPrograms } from '../lib/firestore/programs';
import { buildProgramCategoryMap, type ProgramCategory } from '../lib/activityPlanProgramCategory';
import type { ActivityRecord } from '../types/activityRecord';
import { logger } from '../lib/logger';

interface UseProgramPerformanceResult {
    records: ActivityRecord[];
    categoryMap: Map<string, ProgramCategory>;
    loading: boolean;
    error: Error | null;
    refetch: () => void;
}

export function useProgramPerformance(orgId: string, months: string[]): UseProgramPerformanceResult {
    const [records, setRecords] = useState<ActivityRecord[]>([]);
    const [categoryMap, setCategoryMap] = useState<Map<string, ProgramCategory>>(() => new Map());
    // 첫 페인트부터 로딩으로 시작한다 — false 로 두면 첫 프레임에 "기록이 없습니다"가 깜빡였다가
    // 데이터가 도착하는 것처럼 보인다(실적이 0건이라고 오해할 수 있다).
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<Error | null>(null);

    // 배열 identity 가 렌더마다 바뀌어도 같은 기간이면 다시 읽지 않도록 문자열 키로 고정한다.
    const monthsKey = months.join(',');
    /**
     * 마지막으로 시작한 요청 번호. 월을 빠르게 바꾸면 이전 요청이 나중에 도착해
     * 옛 기간의 실적을 덮어쓸 수 있어, 최신 요청의 응답만 반영한다.
     */
    const requestIdRef = useRef(0);

    const fetchAll = useCallback(async () => {
        const requestId = ++requestIdRef.current;
        const targetMonths = monthsKey ? monthsKey.split(',') : [];
        if (!orgId || targetMonths.length === 0) {
            setRecords([]);
            setLoading(false);
            return;
        }
        setLoading(true);
        setError(null);
        try {
            const [monthly, programs] = await Promise.all([
                Promise.all(targetMonths.map(ym => getActivityRecordsByMonth(orgId, ym))),
                getPrograms(orgId),
            ]);
            if (requestId !== requestIdRef.current) return;
            setRecords(monthly.flat());
            setCategoryMap(buildProgramCategoryMap(programs));
        } catch (e) {
            if (requestId !== requestIdRef.current) return;
            // 실패를 빈 배열로 바꾸면 화면에 '실적 없음'으로 오표시된다 — 재시도를 유도한다.
            logger.error('[useProgramPerformance] 실적 데이터 로드 실패:', e, { orgId, monthsKey });
            setError(e instanceof Error ? e : new Error('실적 데이터를 불러오지 못했습니다.'));
        } finally {
            if (requestId === requestIdRef.current) setLoading(false);
        }
    }, [orgId, monthsKey]);

    useEffect(() => {
        fetchAll();
    }, [fetchAll]);

    return useMemo(
        () => ({ records, categoryMap, loading, error, refetch: fetchAll }),
        [records, categoryMap, loading, error, fetchAll],
    );
}
