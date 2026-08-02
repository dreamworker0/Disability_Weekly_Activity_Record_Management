import { useEffect, useRef } from 'react';
import { logAuditView } from '../lib/auditLog';

interface UseAuditViewOptions {
    /** 'beneficiaries' | 'activityRecords' | 'users' … */
    resource: string;
    /** 점검 시 맥락이 되는 화면 이름 (컴포넌트명) */
    screen: string;
    /** 처리한 정보주체 식별자. 상한(20)을 넘으면 개수·조건으로 갈음된다. */
    subjectIds?: string[];
    /** 조회 조건 (예: '2026-08 / A반') — 대량조회의 대상 집합을 설명한다 */
    queryCond?: string;
    /**
     * 데이터가 준비된 뒤에만 남기기 위한 스위치.
     * 로딩 중(빈 화면)에 남기면 "무엇을 열었는지"가 비어 점검에 쓸모가 없다.
     */
    enabled?: boolean;
    /** superAdmin 이 타 기관 데이터를 열 때만 의미가 있다 — 일반 사용자는 토큰 값으로 고정된다. */
    orgId?: string | null;
}

/**
 * 민감 화면 **열람**을 접속기록에 남긴다 (법정 요건 — ADR-0006 Phase 2).
 *
 * 화면 진입 1회만 기록한다. 실제 억제는 `lib/auditLog` 의 중복 창(10분)이 하므로
 * 리렌더·재구독으로 여러 번 불려도 로그가 부풀지 않는다 —
 * "조회 1건 = 로그 1건"이 아니라 "누가·언제·어떤 대상 집합을 열었나"를 남기는 설계다.
 *
 * 조회 조건(월·반 등)이 바뀌면 다른 열람으로 보고 다시 남긴다.
 */
export function useAuditView({
    resource,
    screen,
    subjectIds,
    queryCond,
    enabled = true,
    orgId,
}: UseAuditViewOptions): void {
    // 배열은 렌더마다 신원이 바뀐다 — 의존성에 넣지 않고 ref 로 읽어 재실행을 막는다.
    const subjectIdsRef = useRef<string[] | undefined>(subjectIds);
    subjectIdsRef.current = subjectIds;

    const subjectCount = subjectIds?.length;

    useEffect(() => {
        if (!enabled) return;
        logAuditView({
            resource,
            screen,
            subjectIds: subjectIdsRef.current,
            subjectCount,
            queryCond,
            orgId,
        });
    }, [enabled, resource, screen, subjectCount, queryCond, orgId]);
}
