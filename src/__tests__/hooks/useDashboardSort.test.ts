import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useDashboardSort } from '../../hooks/serviceDashboard/useDashboardSort';
import type { OrgStat } from '../../hooks/serviceDashboard/types';

function org(name: string, records: number, users: number): OrgStat {
    return {
        id: name,
        name,
        address: '',
        lat: 0,
        lng: 0,
        records,
        users,
        beneficiaries: 0,
        activityMinutes: 0,
        lastRecordDate: null,
        totalDuration: 0,
        durationCount: 0,
    };
}

// 실제 대시보드에서 관측된 값 — 내림차순인데 30이 맨 위로 올라오던 조합
const ORGS: OrgStat[] = [
    org('조기웅발달', 0, 1),
    org('하나더하기', 0, 1),
    org('우리마을', 0, 1),
    org('화성시아르딤', 383, 4),
    org('파주지부', 18349, 41),
    org('종로', 26, 3),
    org('인천부모연대', 1443, 5),
    org('00부모연대', 14, 5),
    org('서부', 30, 2),
];

describe('useDashboardSort', () => {
    it('활동기록 건수를 내림차순으로 정렬한다 (기본값)', () => {
        const { result } = renderHook(() => useDashboardSort(ORGS));

        expect(result.current.sortKey).toBe('records');
        expect(result.current.sortDir).toBe('desc');
        expect(result.current.sortedOrgs.map(o => o.records)).toEqual([
            18349, 1443, 383, 30, 26, 14, 0, 0, 0,
        ]);
    });

    it('같은 열을 다시 누르면 오름차순으로 뒤집는다', () => {
        const { result } = renderHook(() => useDashboardSort(ORGS));

        act(() => result.current.handleSort('records'));

        expect(result.current.sortDir).toBe('asc');
        expect(result.current.sortedOrgs.map(o => o.records)).toEqual([
            0, 0, 0, 14, 26, 30, 383, 1443, 18349,
        ]);
    });

    it('사용자 수 열도 같은 규칙으로 정렬한다', () => {
        const { result } = renderHook(() => useDashboardSort(ORGS));

        act(() => result.current.handleSort('users'));

        expect(result.current.sortDir).toBe('desc');
        expect(result.current.sortedOrgs.map(o => o.users)).toEqual([
            41, 5, 5, 4, 3, 2, 1, 1, 1,
        ]);
    });
});
