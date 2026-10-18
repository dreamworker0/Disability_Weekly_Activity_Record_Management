import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 접속기록 클라이언트 계측(ADR-0006 Phase 2).
 *
 * 검증의 초점은 "기록이 남는가"보다 **로그가 점검 가능한 형태로 남는가**다.
 *  - 개인정보 '값'이 섞여 들어가지 않는가 (필드 화이트리스트)
 *  - 재렌더·재구독으로 같은 열람이 반복 기록돼 로그가 부풀지 않는가
 *  - 대량조회에서 ID 대신 개수·조건으로 갈음되는가
 *  - 기록 실패가 화면을 깨지 않는가
 */

const h = vi.hoisted(() => ({
    authUser: null as { uid: string; getIdTokenResult: () => Promise<{ claims: Record<string, unknown> }> } | null,
    batchSet: vi.fn(),
    batchCommit: vi.fn(),
}));

vi.mock('../../lib/firebase', () => ({
    db: { __db: true },
    auth: {
        get currentUser() {
            return h.authUser;
        },
    },
}));

vi.mock('../../lib/auditSession', () => ({
    currentAuditSessionId: () => 'session-1',
}));

vi.mock('../../lib/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), log: vi.fn() },
}));

vi.mock('firebase/firestore', () => ({
    writeBatch: () => ({ set: h.batchSet, commit: h.batchCommit }),
    collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
    doc: (col: { path: string }) => ({ path: col.path }),
    serverTimestamp: () => '__serverTimestamp__',
    Timestamp: { fromMillis: (ms: number) => ({ __ms: ms }) },
}));

import {
    AUDIT_RETENTION_DAYS,
    MAX_SUBJECT_IDS,
    __resetAuditLogForTests,
    buildDedupeKey,
    capSubjects,
    flushAuditLog,
    logAuditExport,
    logAuditPrint,
    logAuditView,
    logAuditViewByOrg,
    toAuditOrgId,
    toYearMonthKst,
} from '../../lib/auditLog';

const NOW = new Date('2026-08-02T01:00:00.000Z'); // KST 2026-08-02 10:00

const signIn = (role: string, orgId: string | null) => {
    h.authUser = {
        uid: 'actor-1',
        getIdTokenResult: async () => ({ claims: { role, ...(orgId ? { orgId } : {}) } }),
    };
};

/** batch.set 으로 넘어간 (경로, 문서) 쌍 */
const written = () => h.batchSet.mock.calls.map(([ref, data]) => ({ path: ref.path, data }));

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    h.batchSet.mockReset();
    h.batchCommit.mockReset().mockResolvedValue(undefined);
    signIn('admin', 'org-a');
    __resetAuditLogForTests();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('auditLog — 열람·다운로드·인쇄 계측', () => {
    it('열람 1건을 기관 서브컬렉션에 남긴다', async () => {
        logAuditView({ resource: 'beneficiaries', screen: 'BeneficiaryManager', subjectIds: ['ben-1'] });
        await flushAuditLog();

        expect(written()).toHaveLength(1);
        const [{ path, data }] = written();
        expect(path).toBe('organizations/org-a/accessLogs');
        expect(data).toMatchObject({
            actorUid: 'actor-1',
            actorRole: 'admin',
            sessionId: 'session-1',
            action: 'read',
            resource: 'beneficiaries',
            screen: 'BeneficiaryManager',
            subjectIds: ['ben-1'],
            subjectCount: 1,
            source: 'client',
            yearMonth: '2026-08',
        });
    });

    it('로그 본문에 개인정보 값이 들어갈 자리가 없다 — 허용된 필드만 쓴다', async () => {
        logAuditView({ resource: 'beneficiaries', screen: 'BeneficiaryManager', subjectIds: ['ben-1'] });
        await flushAuditLog();

        // 규칙(firestore.rules 의 isValidClientAccessLog)의 hasOnly 목록과 정확히 같아야 한다.
        // 하나라도 어긋나면 배포 후 모든 열람 기록이 조용히 거부된다.
        expect(Object.keys(written()[0].data).sort()).toEqual([
            'action', 'actorRole', 'actorUid', 'at', 'expireAt', 'queryCond',
            'resource', 'screen', 'sessionId', 'source', 'subjectCount', 'subjectIds', 'yearMonth',
        ]);
    });

    it('행위자·시각은 클라이언트 값이 아니라 토큰·서버 시각을 쓴다', async () => {
        logAuditView({ resource: 'beneficiaries', screen: 'BeneficiaryManager' });
        await flushAuditLog();

        const { data } = written()[0];
        // at 은 serverTimestamp — 규칙이 request.time 과 대조하므로 클라 시계를 쓰면 거부된다
        expect(data.at).toBe('__serverTimestamp__');
        expect(data.actorUid).toBe('actor-1');
    });

    it('보관 기간은 2년 — 짧게 잡아 흔적을 조기 파기할 수 없다', async () => {
        logAuditView({ resource: 'beneficiaries', screen: 'BeneficiaryManager' });
        await flushAuditLog();

        const expireAt = written()[0].data.expireAt as { __ms: number };
        const days = (expireAt.__ms - NOW.getTime()) / (24 * 60 * 60 * 1000);
        expect(days).toBe(AUDIT_RETENTION_DAYS);
        expect(AUDIT_RETENTION_DAYS).toBe(730);
    });

    it('같은 열람을 반복해도 한 번만 남는다 — 재렌더·재구독으로 로그가 부풀지 않게', async () => {
        for (let i = 0; i < 5; i += 1) {
            logAuditView({ resource: 'activityRecords', screen: 'ActivityRecordManager', queryCond: '2026-08' });
        }
        await flushAuditLog();

        expect(written()).toHaveLength(1);
    });

    it('조회 조건이 바뀌면 다른 열람으로 보고 다시 남긴다', async () => {
        logAuditView({ resource: 'activityRecords', screen: 'ActivityRecordManager', queryCond: '2026-08' });
        logAuditView({ resource: 'activityRecords', screen: 'ActivityRecordManager', queryCond: '2026-07' });
        await flushAuditLog();

        expect(written().map(w => w.data.queryCond)).toEqual(['2026-08', '2026-07']);
    });

    it('중복 억제 창이 지나면 다시 남긴다 — 나중에 또 열어본 사실이 사라지면 안 된다', async () => {
        logAuditView({ resource: 'beneficiaries', screen: 'BeneficiaryManager' });
        await flushAuditLog();

        vi.setSystemTime(new Date(NOW.getTime() + 11 * 60 * 1000));
        logAuditView({ resource: 'beneficiaries', screen: 'BeneficiaryManager' });
        await flushAuditLog();

        expect(written()).toHaveLength(2);
    });

    it('대상이 상한을 넘으면 ID 대신 개수로 갈음한다 (대량조회)', async () => {
        const many = Array.from({ length: MAX_SUBJECT_IDS + 5 }, (_, i) => `ben-${i}`);
        logAuditView({ resource: 'beneficiaries', screen: 'BeneficiaryManager', subjectIds: many });
        await flushAuditLog();

        const { data } = written()[0];
        expect(data.subjectIds).toEqual([]);
        expect(data.subjectCount).toBe(MAX_SUBJECT_IDS + 5);
    });

    it('20건이 쌓이면 타이머를 기다리지 않고 바로 내보낸다', async () => {
        for (let i = 0; i < 20; i += 1) {
            logAuditView({ resource: 'activityRecords', screen: 'S', queryCond: `cond-${i}` });
        }
        await vi.advanceTimersByTimeAsync(0);

        expect(h.batchCommit).toHaveBeenCalledTimes(1);
        expect(written()).toHaveLength(20);
    });

    it('10초가 지나면 쌓인 것을 내보낸다', async () => {
        logAuditView({ resource: 'beneficiaries', screen: 'BeneficiaryManager' });
        expect(h.batchCommit).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(10_000);

        expect(h.batchCommit).toHaveBeenCalledTimes(1);
    });

    it('다운로드·인쇄는 각각의 행위로 구분해 남는다', async () => {
        logAuditExport({ resource: 'activityRecords', screen: 'MonthlyActivityPrintView', subjectIds: ['ben-1'] });
        logAuditPrint({ resource: 'activityRecords', screen: 'MonthlyActivityPrintView', subjectIds: ['ben-1'] });
        await flushAuditLog();

        expect(written().map(w => w.data.action)).toEqual(['export', 'print']);
    });

    it('일반 사용자는 자기 기관에만 남는다 — 다른 기관을 지정해도 무시한다', async () => {
        logAuditView({ orgId: 'org-b', resource: 'beneficiaries', screen: 'BeneficiaryManager' });
        await flushAuditLog();

        // 규칙(isOrgMember)이 어차피 거부할 경로다. 조용히 실패하지 않도록 토큰 기관으로 고정한다.
        expect(written()[0].path).toBe('organizations/org-a/accessLogs');
    });

    it('superAdmin 이 타 기관 데이터를 열면 그 기관 아래에 남는다 — 기관이 점검할 수 있어야 한다', async () => {
        signIn('superAdmin', null);
        logAuditView({ orgId: 'org-b', resource: 'beneficiaries', screen: 'SuperAdminOrgDetail' });
        await flushAuditLog();

        expect(written()[0].path).toBe('organizations/org-b/accessLogs');
    });

    it('기관에 속한 superAdmin 의 열람은 자기 기관 아래에 남는다', async () => {
        // 1인 운영 구조에서 흔한 경우다. 여기서 플랫폼 로그로 보내면 세션 기록만 기관 아래
        // 남고 조회 기록은 다른 곳으로 가서 **기관 점검 화면에 조회가 아예 안 보인다.**
        signIn('superAdmin', 'org-a');
        logAuditView({ resource: 'beneficiaries', screen: 'BeneficiaryManager' });
        await flushAuditLog();

        expect(written()[0].path).toBe('organizations/org-a/accessLogs');
    });

    it('기관에 속한 superAdmin 이 타 기관을 열면 그쪽 기관에 남는다 (자기 기관보다 우선)', async () => {
        signIn('superAdmin', 'org-a');
        logAuditView({ orgId: 'org-b', resource: 'beneficiaries', screen: 'SuperAdminOrgDetail' });
        await flushAuditLog();

        expect(written()[0].path).toBe('organizations/org-b/accessLogs');
    });

    it('어느 기관에도 속하지 않은 superAdmin 행위는 플랫폼 로그로 간다', async () => {
        signIn('superAdmin', null);
        logAuditView({ resource: 'organizations', screen: 'SuperAdminDashboard' });
        await flushAuditLog();

        expect(written()[0].path).toBe('organizations/_platform/accessLogs');
    });

    it('비로그인 상태에서는 아무 것도 쓰지 않는다', async () => {
        h.authUser = null;
        logAuditView({ resource: 'beneficiaries', screen: 'BeneficiaryManager' });
        await flushAuditLog();

        expect(h.batchCommit).not.toHaveBeenCalled();
    });

    it('클레임이 아직 붙지 않았으면 쓰지 않는다 — 규칙을 통과할 수 없다', async () => {
        signIn('', null);
        logAuditView({ resource: 'beneficiaries', screen: 'BeneficiaryManager' });
        await flushAuditLog();

        expect(h.batchCommit).not.toHaveBeenCalled();
    });

    it('기록 실패는 삼킨다 — 감사 로그 때문에 화면이 깨지면 안 된다', async () => {
        h.batchCommit.mockRejectedValueOnce(new Error('permission-denied'));
        logAuditView({ resource: 'beneficiaries', screen: 'BeneficiaryManager' });

        await expect(flushAuditLog()).resolves.toBeUndefined();
    });

    it('빈 큐를 내보내도 쓰기를 만들지 않는다', async () => {
        await flushAuditLog();
        expect(h.batchCommit).not.toHaveBeenCalled();
    });
});

describe('auditLog — superAdmin 운영 화면 열람 (ADR-0006 T2, 29-B)', () => {
    it('여러 기관의 데이터를 한 화면에서 열면 기관마다 1건씩, 그 기관의 정보주체만 담아 남긴다', async () => {
        signIn('superAdmin', null);
        const feedbacks = [
            { organizationId: 'org-a', authorUid: 'u-1' },
            { organizationId: 'org-b', authorUid: 'u-2' },
            { organizationId: 'org-a', authorUid: 'u-3' },
            { organizationId: 'org-a', authorUid: 'u-1' }, // 같은 작성자 중복은 한 번만
        ];
        logAuditViewByOrg(feedbacks, fb => ({ orgId: fb.organizationId, subjectId: fb.authorUid }), {
            resource: 'feedbacks', screen: 'SuperAdminFeedbacks', queryCond: '피드백 목록(최근 300건)',
        });
        await flushAuditLog();

        const byPath = Object.fromEntries(written().map(w => [w.path, w.data]));
        expect(Object.keys(byPath).sort()).toEqual(['organizations/org-a/accessLogs', 'organizations/org-b/accessLogs']);
        expect(byPath['organizations/org-a/accessLogs']).toMatchObject({
            actorRole: 'superAdmin', action: 'read', resource: 'feedbacks', screen: 'SuperAdminFeedbacks',
            subjectIds: ['u-1', 'u-3'], subjectCount: 2, source: 'client',
        });
        expect(byPath['organizations/org-b/accessLogs']).toMatchObject({ subjectIds: ['u-2'], subjectCount: 1 });
    });

    it('기관을 알 수 없는 항목은 superAdmin 자기 기관이 아니라 플랫폼 로그로 모은다', async () => {
        // 자기 기관으로 보내면 남의 데이터 열람이 자기 기관 점검 화면에 잘못 잡힌다.
        signIn('superAdmin', 'org-a');
        logAuditViewByOrg([{ org: undefined, uid: 'u-9' }, { org: '', uid: 'u-8' }], x => ({ orgId: x.org, subjectId: x.uid }), {
            resource: 'notifications', screen: 'SuperAdminDashboard',
        });
        await flushAuditLog();

        expect(written().map(w => w.path)).toEqual(['organizations/_platform/accessLogs']);
        expect(written()[0].data.subjectIds).toEqual(['u-9', 'u-8']);
    });

    it('문서 ID 로 못 쓰는 기관 값은 플랫폼 로그로 보낸다 — 같은 배치의 다른 기관 기록을 잃지 않는다', async () => {
        signIn('superAdmin', null);
        logAuditViewByOrg(
            [{ org: 'org-a/accessLogs/x' }, { org: 'org-b' }],
            x => ({ orgId: x.org }),
            { resource: 'feedbacks', screen: 'SuperAdminFeedbacks' },
        );
        await flushAuditLog();

        expect(written().map(w => w.path).sort()).toEqual([
            'organizations/_platform/accessLogs',
            'organizations/org-b/accessLogs',
        ]);
        expect(h.batchCommit).toHaveBeenCalledTimes(1);
    });

    it('정보주체가 상한을 넘는 기관은 ID 대신 개수로 남는다', async () => {
        signIn('superAdmin', null);
        const items = Array.from({ length: MAX_SUBJECT_IDS + 3 }, (_, i) => ({ org: 'org-a', uid: `u-${i}` }));
        logAuditViewByOrg(items, x => ({ orgId: x.org, subjectId: x.uid }), { resource: 'notifications', screen: 'SuperAdminDashboard' });
        await flushAuditLog();

        expect(written()[0].data).toMatchObject({ subjectIds: [], subjectCount: MAX_SUBJECT_IDS + 3 });
    });

    it('대상 집합이 같아도 기관이 다르면 각각 남는다 (중복 억제 키에 기관 포함)', async () => {
        signIn('superAdmin', null);
        logAuditView({ orgId: 'org-a', resource: 'orgCertificates', screen: 'SuperAdminOrgDetail', queryCond: '고유번호증 사본' });
        logAuditView({ orgId: 'org-b', resource: 'orgCertificates', screen: 'SuperAdminOrgDetail', queryCond: '고유번호증 사본' });
        logAuditView({ orgId: 'org-a', resource: 'orgCertificates', screen: 'SuperAdminOrgDetail', queryCond: '고유번호증 사본' });
        await flushAuditLog();

        expect(written().map(w => w.path)).toEqual(['organizations/org-a/accessLogs', 'organizations/org-b/accessLogs']);
    });

    it('항목이 없으면 아무 것도 남기지 않는다', async () => {
        signIn('superAdmin', null);
        logAuditViewByOrg([] as Array<{ org: string }>, x => ({ orgId: x.org }), { resource: 'feedbacks', screen: 'SuperAdminFeedbacks' });
        await flushAuditLog();

        expect(h.batchCommit).not.toHaveBeenCalled();
    });

    it('toAuditOrgId — 정상 ID 는 그대로, 경로·예약 이름·빈 값은 플랫폼 로그', () => {
        expect(toAuditOrgId('AbC123_-x')).toBe('AbC123_-x');
        expect(toAuditOrgId('_platform')).toBe('_platform');
        for (const bad of ['', 'a/b', '..', '.', '__reserved__', 'a b', null, undefined, 42]) {
            expect(toAuditOrgId(bad)).toBe('_platform');
        }
    });
});

describe('auditLog — 순수 헬퍼', () => {
    it('중복 판정은 대상 집합의 순서에 흔들리지 않는다', () => {
        const a = buildDedupeKey({ action: 'read', resource: 'r', screen: 's', subjectIds: ['b', 'a'] });
        const b = buildDedupeKey({ action: 'read', resource: 'r', screen: 's', subjectIds: ['a', 'b'] });
        expect(a).toBe(b);
    });

    it('대상 집합이 다르면 다른 열람이다', () => {
        const a = buildDedupeKey({ action: 'read', resource: 'r', screen: 's', subjectIds: ['a'] });
        const b = buildDedupeKey({ action: 'read', resource: 'r', screen: 's', subjectIds: ['a', 'c'] });
        expect(a).not.toBe(b);
    });

    it('상한 이하면 ID 를 그대로 남긴다', () => {
        expect(capSubjects(['a', 'b'], undefined)).toEqual({ subjectIds: ['a', 'b'], subjectCount: 2 });
    });

    it('KST 기준으로 월을 가른다 (점검은 한국 시간 월 단위)', () => {
        expect(toYearMonthKst(new Date('2026-07-31T15:30:00.000Z'))).toBe('2026-08');
        expect(toYearMonthKst(new Date('2026-07-31T14:00:00.000Z'))).toBe('2026-07');
    });
});
