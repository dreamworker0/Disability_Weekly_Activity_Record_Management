/**
 * logFilters — 기록 관리(활동기록 조회·프로그램 변경 이력·접속기록 점검) 화면의 검색·필터 (순수 함수).
 *
 * 한 달치를 이미 불러온 목록을 화면에서 좁히는 용도다. 서버 조회 조건은 바꾸지 않는다 —
 * 특히 접속기록은 점검이 **전수 확인**이라, 필터는 보는 범위만 좁히고 요약·이상징후 집계는
 * 월 전체 기준을 유지한다(호출측 책임).
 */
import type { ActivityLogRow } from './activityLogRows';
import type { ProgramChangeLog } from '../schemas/programChangeLog';
import type { AccessLog } from '../schemas/accessLog';

/** 공백·대소문자를 무시한 부분 일치. 검색어가 비면 항상 참 */
export function matchesQuery(query: string, ...fields: (string | null | undefined)[]): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return fields.some(f => (f ?? '').toLowerCase().includes(q));
}

/** 선택 상자 보기 — 빈 값은 빼고 가나다순 */
export function uniqueSorted(values: (string | null | undefined)[]): string[] {
    return [...new Set(values.filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b, 'ko'));
}

export interface ActivityLogFilter {
    query: string;
    beneficiary: string;
    program: string;
    staff: string;
}

export const EMPTY_ACTIVITY_FILTER: ActivityLogFilter = { query: '', beneficiary: '', program: '', staff: '' };

export function filterActivityLogRows(rows: ActivityLogRow[], f: ActivityLogFilter): ActivityLogRow[] {
    return rows.filter(r =>
        (!f.beneficiary || r.beneficiaryName === f.beneficiary)
        && (!f.program || r.program === f.program)
        && (!f.staff || r.staffName === f.staff)
        && matchesQuery(f.query, r.beneficiaryName, r.program, r.staffName, r.content, r.date),
    );
}

export interface ProgramChangeFilter {
    query: string;
    group: string;
    changedBy: string;
}

export const EMPTY_PROGRAM_CHANGE_FILTER: ProgramChangeFilter = { query: '', group: '', changedBy: '' };

export function filterProgramChangeLogs(logs: ProgramChangeLog[], f: ProgramChangeFilter): ProgramChangeLog[] {
    return logs.filter(l =>
        (!f.group || l.group === f.group)
        && (!f.changedBy || l.changedByName === f.changedBy)
        && matchesQuery(f.query, l.newProgram, l.reason, l.group, l.changedByName, l.date),
    );
}

export interface AccessLogFilter {
    actorUid: string;
    action: string;
    resource: string;
}

export const EMPTY_ACCESS_FILTER: AccessLogFilter = { actorUid: '', action: '', resource: '' };

export function filterAccessLogs(logs: AccessLog[], f: AccessLogFilter): AccessLog[] {
    return logs.filter(l =>
        (!f.actorUid || l.actorUid === f.actorUid)
        && (!f.action || l.action === f.action)
        && (!f.resource || l.resource === f.resource),
    );
}

/** 필터가 하나라도 걸려 있는가 */
export function isFilterActive(f: object): boolean {
    return Object.values(f).some(v => typeof v === 'string' && v.trim() !== '');
}
