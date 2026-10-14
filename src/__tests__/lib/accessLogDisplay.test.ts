import { describe, it, expect } from 'vitest';
import { describeTarget, formatAt, summarizeNames } from '../../lib/accessLogDisplay';
import { AccessLogSchema, type AccessLog } from '../../schemas/accessLog';
import type { AccessLogGroup } from '../../lib/accessLogReview';

const log = (p: Partial<AccessLog>) => AccessLogSchema.parse({ id: 'l', actorUid: 'u', ...p });
const group = (logs: AccessLog[]): AccessLogGroup => ({ id: logs[0].id, logs, first: logs[0], anomalies: [] });

describe('formatAt', () => {
    it('브라우저 시간대와 무관하게 KST 로 MM/DD HH:mm', () => {
        expect(formatAt('2026-10-04T15:30:00Z')).toBe('10/05 00:30');
    });
    it('해석할 수 없으면 -', () => {
        expect(formatAt('')).toBe('-');
    });
});

describe('summarizeNames', () => {
    it('두 명까지는 나열하고 그 이상은 외 N명', () => {
        expect(summarizeNames(['가', '나'])).toBe('가, 나');
        expect(summarizeNames(['가', '나', '다', '라'])).toBe('가, 나 외 2명');
    });
});

describe('describeTarget', () => {
    it('로그인 거부는 사유, 로그인은 IP', () => {
        expect(describeTarget(group([log({ action: 'loginDenied', denyReason: 'inactive' })]), {}, {})).toBe('비활성 계정');
        expect(describeTarget(group([log({ action: 'loginDenied', denyReason: '???' })]), {}, {})).toBe('사유 미상');
        expect(describeTarget(group([log({ action: 'login', ip: '1.2.3.4' })]), {}, {})).toBe('IP 1.2.3.4');
        expect(describeTarget(group([log({ action: 'logout' })]), {}, {})).toBe('-');
    });

    it('정보주체 ID 에 이름을 붙이고, 묶음이면 건수를 앞에 둔다', () => {
        const g = group([
            log({ id: 'a', action: 'read', resource: 'beneficiaries', subjectIds: ['b1'], queryCond: '반 A' }),
            log({ id: 'b', action: 'read', resource: 'beneficiaries', subjectIds: ['b2'] }),
        ]);
        expect(describeTarget(g, { b1: '홍길동', b2: '김철수' }, {})).toBe('2건 · 홍길동, 김철수 · 반 A');
    });

    it('이름을 모르는 대상만 있으면 사람 수로, 직원 자료는 직원 사전을 쓴다', () => {
        expect(describeTarget(group([log({ action: 'read', resource: 'beneficiaries', subjectIds: ['x', 'y'] })]), {}, {}))
            .toBe('이용자 2명');
        expect(describeTarget(group([log({ action: 'read', resource: 'users', subjectIds: ['u1'] })]), { u1: '이용자이름' }, { u1: '직원이름' }))
            .toBe('직원이름');
    });

    it('일괄 요약 기록의 subjectCount 는 사람 수로 세지 않는다', () => {
        expect(describeTarget(group([log({ action: 'read', resource: 'beneficiaries', subjectCount: 5 })]), {}, {})).toBe('5명');
        expect(describeTarget(group([log({ action: 'create', resource: 'beneficiaries', subjectCount: 5, isBulk: true })]), {}, {})).toBe('-');
    });
});
