import { describe, it, expect } from 'vitest';
import {
    EMPTY_ACCESS_FILTER,
    EMPTY_ACTIVITY_FILTER,
    EMPTY_PROGRAM_CHANGE_FILTER,
    filterAccessLogs,
    filterActivityLogRows,
    filterProgramChangeLogs,
    isFilterActive,
    matchesQuery,
    uniqueSorted,
} from '../../lib/logFilters';
import type { ActivityLogRow } from '../../lib/activityLogRows';
import type { ProgramChangeLog } from '../../schemas/programChangeLog';
import type { AccessLog } from '../../schemas/accessLog';

const row = (o: Partial<ActivityLogRow>): ActivityLogRow => ({
    id: 'r', beneficiaryName: '곽예시', date: '2026-10-02', startTime: '09:30', endTime: '12:00',
    program: '점핑', isAbsent: false, staffName: '홍길동', content: '', ...o,
});
const pcl = (o: Partial<ProgramChangeLog>) => ({
    id: 'p', date: '2026-10-02', group: '1반', newProgram: '라인댄스', reason: '강사 사정', changedByName: '가가멜', ...o,
}) as unknown as ProgramChangeLog;
const alog = (o: Partial<AccessLog>) => ({ id: 'a', actorUid: 'u1', action: 'read', resource: 'activityRecords', ...o }) as unknown as AccessLog;

describe('matchesQuery·uniqueSorted', () => {
    it('검색어는 공백·대소문자를 무시하고 부분 일치, 비면 항상 참', () => {
        expect(matchesQuery('  예시 ', '곽예시')).toBe(true);
        expect(matchesQuery('ABC', 'xabcx')).toBe(true);
        expect(matchesQuery('없음', '곽예시', null, undefined)).toBe(false);
        expect(matchesQuery('', '아무거나')).toBe(true);
    });
    it('보기 목록은 빈 값을 빼고 중복 없이 가나다순', () => {
        expect(uniqueSorted(['홍길동', '', null, '김철수', '홍길동'])).toEqual(['김철수', '홍길동']);
    });
});

describe('filterActivityLogRows', () => {
    const rows = [
        row({ id: '1' }),
        row({ id: '2', beneficiaryName: '김견본', program: '티타임', content: '차 마시기' }),
        row({ id: '3', staffName: '대체A', program: '' }),
    ];
    it('필터가 비면 전부', () => {
        expect(filterActivityLogRows(rows, EMPTY_ACTIVITY_FILTER)).toHaveLength(3);
    });
    it('이용자·프로그램·제공인력은 정확히 일치, 검색어는 내용까지 본다', () => {
        expect(filterActivityLogRows(rows, { ...EMPTY_ACTIVITY_FILTER, beneficiary: '곽예시' }).map(r => r.id)).toEqual(['1', '3']);
        expect(filterActivityLogRows(rows, { ...EMPTY_ACTIVITY_FILTER, program: '점핑', staff: '홍길동' }).map(r => r.id)).toEqual(['1']);
        expect(filterActivityLogRows(rows, { ...EMPTY_ACTIVITY_FILTER, query: '마시기' }).map(r => r.id)).toEqual(['2']);
    });
});

describe('filterProgramChangeLogs', () => {
    const logs = [pcl({ id: '1' }), pcl({ id: '2', group: '2반', reason: '우천', changedByName: '김예시' })];
    it('반·변경자 일치와 사유 검색', () => {
        expect(filterProgramChangeLogs(logs, { ...EMPTY_PROGRAM_CHANGE_FILTER, group: '2반' }).map(l => l.id)).toEqual(['2']);
        expect(filterProgramChangeLogs(logs, { ...EMPTY_PROGRAM_CHANGE_FILTER, changedBy: '가가멜' }).map(l => l.id)).toEqual(['1']);
        expect(filterProgramChangeLogs(logs, { ...EMPTY_PROGRAM_CHANGE_FILTER, query: '우천' }).map(l => l.id)).toEqual(['2']);
    });
});

describe('filterAccessLogs', () => {
    const logs = [alog({ id: '1' }), alog({ id: '2', actorUid: 'u2', action: 'delete', resource: 'activityPlans' })];
    it('계정·수행업무·자료 조건을 모두 만족하는 것만', () => {
        expect(filterAccessLogs(logs, { ...EMPTY_ACCESS_FILTER, actorUid: 'u2' }).map(l => l.id)).toEqual(['2']);
        expect(filterAccessLogs(logs, { ...EMPTY_ACCESS_FILTER, action: 'delete', resource: 'activityRecords' })).toEqual([]);
        expect(filterAccessLogs(logs, EMPTY_ACCESS_FILTER)).toHaveLength(2);
    });
});

describe('isFilterActive', () => {
    it('공백만 있는 검색어는 걸린 것으로 보지 않는다', () => {
        expect(isFilterActive({ query: '  ', group: '' })).toBe(false);
        expect(isFilterActive({ query: '', group: '1반' })).toBe(true);
    });
});
