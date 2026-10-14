import { describe, it, expect } from 'vitest';
import { buildUnifiedMembers, computeMemberStats, matchesMemberQuery } from '../../lib/employeeMembers';
import type { User } from '../../types/user';
import type { PreRegistered } from '../../lib/firestore/preRegistered';

const user = (u: Partial<User> & { id: string }) => u as User;
const pre = (p: Partial<PreRegistered> & { id: string }) => p as PreRegistered;

describe('matchesMemberQuery', () => {
    it('검색어가 비었거나 공백뿐이면 모두 통과한다', () => {
        expect(matchesMemberQuery(undefined, undefined, '')).toBe(true);
        expect(matchesMemberQuery('김', 'a@b.c', '   ')).toBe(true);
    });

    it('이름·이메일 부분 일치를 대소문자 없이 본다', () => {
        expect(matchesMemberQuery('박지원', 'park@test.com', '지원')).toBe(true);
        expect(matchesMemberQuery('박지원', 'Park@Test.com', 'PARK')).toBe(true);
        expect(matchesMemberQuery('박지원', 'park@test.com', '김')).toBe(false);
    });

    it('이름·이메일이 없어도 던지지 않는다', () => {
        expect(matchesMemberQuery(undefined, undefined, 'x')).toBe(false);
    });
});

describe('buildUnifiedMembers', () => {
    it('재직 → 가입대기 → 비활성 순서로 합치고 상태를 붙인다', () => {
        const list = buildUnifiedMembers(
            [user({ id: 'a', name: '가', email: 'a@x', role: 'admin', status: 'on_leave' }), user({ id: 'b', role: 'employee' })],
            [pre({ id: 'p', name: '대기', email: 'p@x' })],
            [user({ id: 'd', name: '퇴', role: 'employee', status: 'resigned' }), user({ id: 'e', role: 'employee' })],
        );
        expect(list.map(m => [m.id, m.memberStatus])).toEqual([
            ['a', 'on_leave'],
            ['b', 'active'],    // status 없음 → 재직
            ['p', 'pending'],
            ['d', 'resigned'],
            ['e', 'disabled'],  // 비활성 목록의 status 없음 → disabled
        ]);
        // 이름·이메일이 없으면 빈 문자열 — 검색이 undefined 에서 터지지 않게
        expect(list[1]).toMatchObject({ name: '', email: '' });
        expect(list[2].role).toBeUndefined();
    });
});

describe('computeMemberStats', () => {
    it('상태별·역할별 수를 센다', () => {
        const stats = computeMemberStats(
            [user({ id: 'a', role: 'admin' }), user({ id: 'b', role: 'employee' }), user({ id: 'c', role: 'employee' })],
            [pre({ id: 'p' })],
            [user({ id: 'd', role: 'employee' })],
        );
        expect(stats).toEqual({ total: 5, active: 3, pending: 1, disabled: 1, admins: 1, regularEmployees: 2 });
    });
});
