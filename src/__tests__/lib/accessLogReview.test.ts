import { describe, expect, it } from 'vitest';
import {
    describeChangedFields,
    detectAnomalies,
    groupAccessLogs,
    kstDate,
    kstHour,
    summarizeAccessLogs,
} from '../../lib/accessLogReview';
import type { AccessLog } from '../../schemas/accessLog';

/**
 * 접속기록 점검 보조 로직.
 *
 * 이 로직이 틀리면 점검이 "봤다고 치는" 절차가 된다 —
 * 걸러야 할 것을 놓치거나(누락), 전건이 걸려 아무 신호도 주지 못한다(소음).
 */

let seq = 0;
const log = (over: Partial<AccessLog> = {}): AccessLog => ({
    id: `log-${(seq += 1)}`,
    actorUid: 'user-1',
    actorRole: 'admin',
    sessionId: null,
    at: '2026-08-10T05:00:00.000Z', // KST 14:00 — 업무시간
    yearMonth: '2026-08',
    action: 'read',
    resource: 'beneficiaries',
    subjectIds: [],
    subjectCount: 0,
    screen: 'BeneficiaryManager',
    queryCond: '',
    changedFields: [],
    source: 'client',
    ip: '',
    userAgent: '',
    isPermissionChange: false,
    denyReason: '',
    isBulk: false,
    ...over,
});

describe('시간 변환 — 점검 기준 시간대는 KST 로 고정한다', () => {
    it('UTC 가 아니라 KST 로 시(hour)를 낸다', () => {
        expect(kstHour('2026-08-10T15:00:00.000Z')).toBe(0); // 다음날 KST 00시
        expect(kstHour('2026-08-10T05:00:00.000Z')).toBe(14);
    });

    it('날짜도 KST 로 가른다 — 자정 넘김을 UTC 로 세면 하루가 밀린다', () => {
        expect(kstDate('2026-08-10T15:30:00.000Z')).toBe('2026-08-11');
        expect(kstDate('2026-08-10T14:00:00.000Z')).toBe('2026-08-10');
    });

    it('시각이 깨진 기록은 판정에서 제외한다 (렌더는 계속돼야 한다)', () => {
        expect(kstHour('')).toBe(-1);
        expect(kstDate('not-a-date')).toBe('');
    });
});

describe('이상징후 판정', () => {
    it('심야(00~06시 KST) 접속을 골라낸다', () => {
        const night = log({ at: '2026-08-09T18:00:00.000Z' }); // KST 03:00
        const day = log({ at: '2026-08-10T02:00:00.000Z' });   // KST 11:00
        const found = detectAnomalies([night, day]);

        expect(found.get(night.id)).toContain('nightAccess');
        expect(found.has(day.id)).toBe(false);
    });

    it('심야 로그아웃은 걸지 않는다 — 탭을 닫아도 남으므로 소음만 된다', () => {
        const out = log({ at: '2026-08-09T18:00:00.000Z', action: 'logout' });
        expect(detectAnomalies([out]).has(out.id)).toBe(false);
    });

    it('많은 인원이 담긴 한 번의 반출을 잡는다', () => {
        const bulk = log({ action: 'export', subjectCount: 40 });
        const small = log({ action: 'export', subjectCount: 2 });
        const found = detectAnomalies([bulk, small]);

        expect(found.get(bulk.id)).toContain('bulkDownload');
        expect(found.has(small.id)).toBe(false);
    });

    it('한 사람이 하루에 반복 반출하면 전부 잡는다 — 건별로는 작아도 합치면 대량이다', () => {
        const rows = Array.from({ length: 10 }, () => log({ action: 'export', subjectCount: 1 }));
        const found = detectAnomalies(rows);

        expect(rows.every(r => found.get(r.id)?.includes('bulkDownload'))).toBe(true);
    });

    it('반출이 여러 날에 흩어져 있으면 잡지 않는다', () => {
        const rows = Array.from({ length: 10 }, (_, i) =>
            log({ action: 'export', at: `2026-08-${String(i + 1).padStart(2, '0')}T05:00:00.000Z` }),
        );
        expect(detectAnomalies(rows).size).toBe(0);
    });

    it('같은 계정의 접속 거부가 반복되면 잡는다 (계정 도용 시도 신호)', () => {
        const denials = Array.from({ length: 3 }, () => log({ action: 'loginDenied', denyReason: 'inactive' }));
        const found = detectAnomalies(denials);

        expect(denials.every(d => found.get(d.id)?.includes('repeatedDenial'))).toBe(true);
    });

    it('접속 거부 1~2회는 잡지 않는다 — 단순 실수까지 걸면 점검이 무의미해진다', () => {
        const denials = [log({ action: 'loginDenied' }), log({ action: 'loginDenied' })];
        expect(detectAnomalies(denials).size).toBe(0);
    });

    it('서로 다른 계정의 거부는 합산하지 않는다', () => {
        const rows = [
            log({ action: 'loginDenied', actorUid: 'a' }),
            log({ action: 'loginDenied', actorUid: 'b' }),
            log({ action: 'loginDenied', actorUid: 'c' }),
        ];
        expect(detectAnomalies(rows).size).toBe(0);
    });

    it('접근권한 변경은 항상 확인 대상이다', () => {
        const perm = log({ action: 'update', resource: 'users', isPermissionChange: true });
        expect(detectAnomalies([perm]).get(perm.id)).toContain('permissionChange');
    });

    it('한 건이 여러 징후에 걸릴 수 있다 (심야 + 대량 반출)', () => {
        const both = log({ at: '2026-08-09T18:00:00.000Z', action: 'export', subjectCount: 50 });
        const kinds = detectAnomalies([both]).get(both.id);

        expect(kinds).toContain('nightAccess');
        expect(kinds).toContain('bulkDownload');
        expect(kinds).toHaveLength(2);
    });

    it('평범한 업무시간 조회는 아무 것도 걸리지 않는다', () => {
        expect(detectAnomalies([log(), log(), log()]).size).toBe(0);
    });
});

describe('요약', () => {
    it('행위별 건수·접속자 수·확인 필요 건수를 낸다', () => {
        const rows = [
            log({ actorUid: 'a', action: 'read' }),
            log({ actorUid: 'a', action: 'read' }),
            log({ actorUid: 'b', action: 'export', subjectCount: 99 }),
        ];
        const anomalies = detectAnomalies(rows);
        const summary = summarizeAccessLogs(rows, anomalies);

        expect(summary.total).toBe(3);
        expect(summary.actorCount).toBe(2);
        expect(summary.byAction.read).toBe(2);
        expect(summary.byAction.export).toBe(1);
        expect(summary.anomalyCount).toBe(1);
        expect(summary.byAnomaly.bulkDownload).toBe(1);
    });

    it('확인 필요 건수는 로그 수이지 징후 수가 아니다 — 한 건이 둘에 걸려도 1건', () => {
        const both = log({ at: '2026-08-09T18:00:00.000Z', action: 'export', subjectCount: 50 });
        const anomalies = detectAnomalies([both]);
        const summary = summarizeAccessLogs([both], anomalies);

        expect(summary.anomalyCount).toBe(1);
        expect(summary.byAnomaly.nightAccess + summary.byAnomaly.bulkDownload).toBe(2);
    });
});

describe('권한 변경 오분류 걸러내기', () => {
    it('활동계획·활동기록에 찍힌 권한 변경 표시는 무시한다 (2026-10 이전 트리거가 status 를 권한으로 오인)', () => {
        const wrong = log({ action: 'delete', resource: 'activityPlans', isPermissionChange: true });
        const real = log({ action: 'update', resource: 'organizations', isPermissionChange: true });
        const result = detectAnomalies([wrong, real]);
        expect(result.has(wrong.id)).toBe(false);
        expect(result.get(real.id)).toEqual(['permissionChange']);
    });
});

describe('화면 표시용 묶음·문구', () => {
    it('같은 사람·같은 분·같은 자료·같은 작업은 한 줄로 묶는다', () => {
        const a = log({ action: 'delete', resource: 'activityPlans', at: '2026-09-21T15:11:05.000Z' });
        const b = log({ action: 'delete', resource: 'activityPlans', at: '2026-09-21T15:11:40.000Z' });
        const otherMin = log({ action: 'delete', resource: 'activityPlans', at: '2026-09-21T15:12:00.000Z' });
        const login1 = log({ action: 'login', resource: 'session', at: '2026-09-21T15:12:00.000Z' });
        const login2 = log({ action: 'login', resource: 'session', at: '2026-09-21T15:12:00.000Z' });
        const groups = groupAccessLogs([a, b, otherMin, login1, login2], detectAnomalies([a, b, otherMin]));
        expect(groups.map(g => g.logs.length)).toEqual([2, 1, 1, 1]);
        expect(groups[0].anomalies).toEqual(['nightAccess']);
    });

    it('변경 항목은 한국어로, 시스템 필드는 빼고, 모르는 필드는 기타 항목으로 접는다', () => {
        expect(describeChangedFields(['_auditBulk', 'createdAt', 'startTime', 'endTime', 'programCategory', 'weirdField']))
            .toBe('시간, 프로그램, 기타 항목');
        expect(describeChangedFields(['updatedAt', 'createdBy'])).toBe('');
    });

    it('운영 기록에 실제로 나온 필드는 기타 항목으로 접히지 않는다', () => {
        expect(describeChangedFields(['lastSeenReleaseDate'])).toBe('새 소식 확인');
        expect(describeChangedFields(['department', 'position', 'providerId', 'status'])).toBe('부서, 직위, 제공인력번호, 상태');
        expect(describeChangedFields(['program', 'programMainCategory', 'programMidCategory'])).toBe('프로그램, 프로그램 분류');
        expect(describeChangedFields(['history', 'terminationDate'])).toBe('변경 이력, 종결일');
    });
});
