/**
 * backupFirestore.test.ts — 백업 대상 GCS 경로 단위 테스트
 *
 * 버킷 이름 하드코딩 회귀를 막는 것이 목적이다. `${projectId}.appspot.com`을 박아 두면
 * 기본 버킷이 `.firebasestorage.app`인 프로젝트에서 export가 PERMISSION_DENIED로 죽는다.
 */

// 모듈 로드 시 초기화되는 외부 의존성만 차단하고, 순수 함수를 그대로 가져온다.
jest.mock('firebase-admin/firestore', () => ({ getFirestore: jest.fn() }));
jest.mock('firebase-admin/storage', () => ({ getStorage: jest.fn() }));
jest.mock('firebase-functions/v2/scheduler', () => ({
    onSchedule: (_opts: unknown, handler: Function) => handler,
}));
jest.mock('../utils/helpers', () => ({ log: jest.fn() }));

import { buildBackupUri, getKSTDateString } from '../scheduler/backupFirestore';

describe('buildBackupUri — 백업 대상 GCS 경로', () => {
    it('전달받은 버킷 이름을 그대로 쓴다', () => {
        expect(buildBackupUri('disability-record-app.firebasestorage.app', '2026-08-09'))
            .toBe('gs://disability-record-app.firebasestorage.app/backups/firestore/2026-08-09');
    });

    it('.appspot.com을 하드코딩하지 않는다 (없는 버킷 → PERMISSION_DENIED 회귀 방지)', () => {
        expect(buildBackupUri('disability-record-app.firebasestorage.app', '2026-08-09'))
            .not.toContain('appspot.com');
    });

    it('레거시 .appspot.com 기본 버킷 프로젝트도 그대로 지원한다', () => {
        expect(buildBackupUri('legacy-project.appspot.com', '2026-08-09'))
            .toBe('gs://legacy-project.appspot.com/backups/firestore/2026-08-09');
    });

    it('OPERATIONS.md가 안내하는 backups/firestore/YYYY-MM-DD 구조를 유지한다', () => {
        expect(buildBackupUri('b', '2026-01-02')).toMatch(/\/backups\/firestore\/\d{4}-\d{2}-\d{2}$/);
    });
});

describe('getKSTDateString — 백업 폴더 날짜(KST)', () => {
    it('일요일 03:00 KST 실행분은 그 일요일 날짜로 찍힌다', () => {
        // 2026-08-09(일) 03:00 KST = 2026-08-08(토) 18:00 UTC
        // toISOString()을 그대로 쓰면 '2026-08-08'로 하루 밀렸다.
        expect(getKSTDateString(new Date('2026-08-08T18:00:00Z'))).toBe('2026-08-09');
    });

    it('KST 자정 직후도 당일로 찍힌다', () => {
        expect(getKSTDateString(new Date('2026-08-08T15:00:00Z'))).toBe('2026-08-09');
    });

    it('KST 자정 직전은 전날로 남는다', () => {
        expect(getKSTDateString(new Date('2026-08-08T14:59:59Z'))).toBe('2026-08-08');
    });

    it('월·연 경계를 넘겨도 KST 기준으로 계산한다', () => {
        // 2025-12-31 16:00 UTC = 2026-01-01 01:00 KST
        expect(getKSTDateString(new Date('2025-12-31T16:00:00Z'))).toBe('2026-01-01');
    });

    it('월·일을 2자리로 0 패딩한다', () => {
        expect(getKSTDateString(new Date('2026-03-04T00:00:00Z'))).toBe('2026-03-04');
    });

    it('런타임 타임존과 무관하게 같은 값을 낸다', () => {
        const original = process.env.TZ;
        const at = new Date('2026-08-08T18:00:00Z');
        try {
            process.env.TZ = 'UTC';
            const utc = getKSTDateString(at);
            process.env.TZ = 'America/New_York';
            expect(getKSTDateString(at)).toBe(utc);
        } finally {
            process.env.TZ = original;
        }
    });
});
