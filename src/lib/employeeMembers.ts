/**
 * 직원 관리 화면의 **통합 목록**(재직 + 가입대기 + 비활성)과 검색·통계 — 순수 함수.
 * useEmployeeManager 에서 추출했다. 상태·Firestore 와 무관해 단독으로 테스트할 수 있다.
 */
import type { User } from '../types/user';
import type { PreRegistered } from './firestore/preRegistered';

export type MemberStatus = 'active' | 'pending' | 'disabled' | 'on_leave' | 'resigned';
export interface UnifiedMember {
    id: string;
    name: string;
    email: string;
    role?: string;
    memberStatus: MemberStatus;
    original: User;
}

/** 이름·이메일 부분 일치(대소문자 무시). 검색어가 공백뿐이면 모두 통과한다. */
export function matchesMemberQuery(
    name: string | undefined,
    email: string | undefined,
    searchQuery: string,
): boolean {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return !!(name?.toLowerCase().includes(q) || email?.toLowerCase().includes(q));
}

/** 통합 목록 — 순서는 ① 재직·휴직 ② 가입 대기 ③ 비활성·퇴사. */
export function buildUnifiedMembers(
    employees: User[],
    preRegistered: PreRegistered[],
    disabledEmployees: User[],
): UnifiedMember[] {
    return [
        // 1) 활성 및 휴직 직원
        ...employees.map(emp => ({
            id: emp.id,
            name: emp.name || '',
            email: emp.email || '',
            role: emp.role,
            memberStatus: (emp.status as MemberStatus) || 'active',
            original: emp,
        })),
        // 2) 가입 대기
        ...preRegistered.map(pre => ({
            id: pre.id,
            name: pre.name || '',
            email: pre.email || '',
            role: undefined,
            memberStatus: 'pending' as MemberStatus,
            original: pre as User,
        })),
        // 3) 비활성/퇴사 직원
        ...disabledEmployees.map(emp => ({
            id: emp.id,
            name: emp.name || '',
            email: emp.email || '',
            role: emp.role,
            memberStatus: (emp.status as MemberStatus) || 'disabled',
            original: emp,
        })),
    ];
}

/** 상태별 통계 */
export function computeMemberStats(
    employees: User[],
    preRegistered: PreRegistered[],
    disabledEmployees: User[],
) {
    return {
        total: employees.length + preRegistered.length + disabledEmployees.length,
        active: employees.length,
        pending: preRegistered.length,
        disabled: disabledEmployees.length,
        admins: employees.filter(e => e.role === 'admin').length,
        regularEmployees: employees.filter(e => e.role === 'employee').length,
    };
}
