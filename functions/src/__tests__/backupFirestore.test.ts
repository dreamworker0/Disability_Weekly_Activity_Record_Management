/**
 * backupFirestore.test.ts — 백업 경로 단위 테스트
 *
 * 두 가지를 고정한다.
 *
 * 1. **버킷 이름 하드코딩 회귀** — `${projectId}.appspot.com`을 박아 두면 기본 버킷이
 *    `.firebasestorage.app`인 프로젝트에서 export가 PERMISSION_DENIED로 죽는다.
 * 2. **"요청 접수"를 성공으로 읽지 않는다** — `exportDocuments` 는 장기 실행 작업(LRO)을
 *    시작하고 즉시 돌아온다. 예전 구현은 그 응답 이름을 로그에 찍고 끝냈고, 몇 분 뒤 export
 *    가 실패해도 이 함수는 성공처럼 끝났다. 같은 배치의 다음 작업이 **영구 삭제**라
 *    그건 "되돌릴 근거 없이 지운다"는 뜻이었다. 이제 완료까지 확인하고, 확인된 성공만
 *    뒤 작업을 통과시킨다(`backupSucceeded`).
 */

const mockLog = jest.fn();
const mockExportDocuments = jest.fn();
const mockCheckProgress = jest.fn();
const mockStateGet = jest.fn();
const mockStateSet = jest.fn();
const mockDoc = jest.fn(() => ({ get: mockStateGet, set: mockStateSet }));

// 모듈 로드 시 초기화되는 외부 의존성만 차단하고, 순수 함수를 그대로 가져온다.
jest.mock('firebase-admin/firestore', () => ({ getFirestore: () => ({ doc: mockDoc }) }));
jest.mock('firebase-admin/storage', () => ({
    getStorage: () => ({ bucket: () => ({ name: 'demo.firebasestorage.app' }) }),
}));
jest.mock('firebase-functions/v2/scheduler', () => ({
    onSchedule: (_opts: unknown, handler: (...args: unknown[]) => unknown) => handler,
}));
jest.mock('../utils/helpers', () => ({ log: (...a: unknown[]) => mockLog(...a) }));

// ⚠️ 소스가 `require("@google-cloud/firestore")` 로 가져오므로 목 경로를 그에 맞춘다.
jest.mock('@google-cloud/firestore', () => ({
    v1: {
        FirestoreAdminClient: jest.fn().mockImplementation(() => ({
            databasePath: (project: string, db: string) => `projects/${project}/databases/${db}`,
            exportDocuments: mockExportDocuments,
            checkExportDocumentsProgress: mockCheckProgress,
        })),
    },
}));

import {
    buildBackupUri,
    getKSTDateString,
    getRuntimeServiceAccount,
    runBackupFirestore,
    backupSucceeded,
    BACKUP_STATE_PATH,
    type BackupRunOptions,
} from '../scheduler/backupFirestore';

/** 진행 확인을 실제로 기다리지 않도록, 잠들 때마다 앞으로 가는 가짜 시계를 주입한다. */
function fakeClock(): Required<Pick<BackupRunOptions, 'now' | 'sleep' | 'pollIntervalMs' | 'waitBudgetMs'>> {
    let t = 0;
    return {
        now: () => t,
        sleep: async (ms: number) => { t += ms; },
        pollIntervalMs: 10_000,
        waitBudgetMs: 60_000,
    };
}

/** 상태 문서에 진행 중 작업이 없다. */
function noPendingOperation() {
    mockStateGet.mockResolvedValue({ exists: false, data: () => undefined });
}

/** 상태 문서에 이전 실행이 남긴 진행 중 작업이 있다. */
function pendingOperation(overrides: Partial<{ operationName: string; outputUri: string; dateStr: string }> = {}) {
    mockStateGet.mockResolvedValue({
        exists: true,
        data: () => ({
            pending: {
                operationName: 'projects/p/operations/prev-op',
                outputUri: 'gs://demo.firebasestorage.app/backups/firestore/2026-08-09',
                dateStr: '2026-08-09',
                requestedAt: '2026-08-09T00:00:00.000Z',
                ...overrides,
            },
        }),
    });
}

const DONE_OK = { done: true, error: null, latestResponse: { done: true } };
const RUNNING = { done: false };
const DONE_ERROR = { done: true, error: { code: 7, message: 'PERMISSION_DENIED' } };

beforeEach(() => {
    jest.clearAllMocks();
    process.env.GCLOUD_PROJECT = 'demo';
    mockStateSet.mockResolvedValue(undefined);
    mockExportDocuments.mockResolvedValue([{ name: 'projects/p/operations/new-op' }]);
    noPendingOperation();
    // 기본은 "바로 성공" — 각 테스트가 필요할 때만 덮어쓴다.
    mockCheckProgress.mockResolvedValue(DONE_OK);
    global.fetch = jest.fn().mockRejectedValue(new Error('no metadata server')) as unknown as typeof fetch;
});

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

/**
 * 실패 알림에 실을 진단 정보.
 *
 * export 는 함수 SA 가 호출하고 Firestore 서비스 에이전트가 파일을 쓰는데, 어느 쪽이 막혀도
 * 오류 문구는 늘 `The caller does not have permission` 이다. 호출자 계정을 알림에 실어
 * IAM 확인을 그 자리에서 시작할 수 있게 한다 — 다만 **진단이 백업 알림을 막으면 안 된다.**
 */
describe('getRuntimeServiceAccount — 실패 알림용 실행 계정', () => {
    const realFetch = global.fetch;
    afterEach(() => { global.fetch = realFetch; });

    it('메타데이터 서버가 준 이메일을 그대로 돌려준다', async () => {
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            text: async () => '530851143280-compute@developer.gserviceaccount.com\n',
        }) as unknown as typeof fetch;

        await expect(getRuntimeServiceAccount())
            .resolves.toBe('530851143280-compute@developer.gserviceaccount.com');
    });

    it('메타데이터 서버 호출에는 Metadata-Flavor 헤더가 필요하다', async () => {
        const fetchMock = jest.fn().mockResolvedValue({ ok: true, text: async () => 'sa@x' });
        global.fetch = fetchMock as unknown as typeof fetch;

        await getRuntimeServiceAccount();

        const [, init] = fetchMock.mock.calls[0];
        expect(init.headers['Metadata-Flavor']).toBe('Google');
    });

    it('메타데이터 서버가 없으면(로컬·에뮬레이터) 조용히 undefined 다', async () => {
        global.fetch = jest.fn().mockRejectedValue(new Error('ENOTFOUND')) as unknown as typeof fetch;

        await expect(getRuntimeServiceAccount()).resolves.toBeUndefined();
    });

    it('응답이 실패 상태면 undefined 다 — 던지지 않는다', async () => {
        global.fetch = jest.fn().mockResolvedValue({ ok: false, text: async () => 'nope' }) as unknown as typeof fetch;

        await expect(getRuntimeServiceAccount()).resolves.toBeUndefined();
    });

    it('빈 본문도 undefined 로 본다 (빈 문자열을 알림에 싣지 않는다)', async () => {
        global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => '   ' }) as unknown as typeof fetch;

        await expect(getRuntimeServiceAccount()).resolves.toBeUndefined();
    });
});

/**
 * ⭐ 이 describe 가 이번 수정의 본체다.
 *
 * 예전 구현은 `const [response] = await client.exportDocuments(...)` 로 LRO 객체를 받아
 * `response.name` 을 로그에 찍고 **반환값 없이** 끝났다. 그래서
 *  - export 가 나중에 실패해도 이 함수는 성공이었고,
 *  - 성공/실패를 구분할 반환값이 아예 없어 뒤 작업이 판정할 근거가 없었다.
 */
describe('runBackupFirestore — 완료까지 확인한다', () => {
    it('LRO 성공을 확인하면 succeeded 를 돌려준다', async () => {
        const result = await runBackupFirestore(fakeClock());

        expect(result.status).toBe('succeeded');
        expect(mockCheckProgress).toHaveBeenCalledWith('projects/p/operations/new-op');
        expect(backupSucceeded(result)).toBeNull();
    });

    it('요청 접수만으로 성공이라고 하지 않는다 — 진행 확인을 반드시 한 번은 한다', async () => {
        await runBackupFirestore(fakeClock());
        expect(mockCheckProgress).toHaveBeenCalled();
    });

    it('export 요청 자체가 실패하면 던지고 ERROR 로 알린다', async () => {
        mockExportDocuments.mockRejectedValue(new Error('PERMISSION_DENIED'));

        await expect(runBackupFirestore(fakeClock())).rejects.toThrow('PERMISSION_DENIED');

        expect(mockLog).toHaveBeenCalledWith(
            'ERROR', 'backupFirestore', expect.stringContaining('Firestore backup failed'),
            expect.objectContaining({ outputUri: expect.stringContaining('backups/firestore/') }),
        );
    });

    it('요청은 성공했지만 LRO 가 오류로 끝나면 던진다 (예전에는 성공으로 끝났다)', async () => {
        mockCheckProgress.mockResolvedValue(DONE_ERROR);

        await expect(runBackupFirestore(fakeClock())).rejects.toThrow(/PERMISSION_DENIED/);

        expect(mockLog).toHaveBeenCalledWith(
            'ERROR', 'backupFirestore', expect.stringContaining('Firestore backup failed'),
            expect.anything(),
        );
    });

    it('마감 안에 끝나지 않으면 unknown 으로 보류하고 던지지 않는다', async () => {
        mockCheckProgress.mockResolvedValue(RUNNING);

        const result = await runBackupFirestore(fakeClock());

        expect(result.status).toBe('unknown');
        // 보류 사유가 남는다 — 뒤 작업의 건너뜀 알림이 이 문구를 그대로 싣는다.
        expect(backupSucceeded(result)).toMatch(/확인/);
    });

    /**
     * 남은 시간(deadline - now)을 찍으면 마감 시점에는 늘 폴링 간격 수준이라, 운영자가
     * "300초 예산인데 15초 만에 포기했다"고 오해한다. 예산과 실제 경과를 둘 다 싣는다.
     */
    it('보류 문구에 예산(60초)과 실제 대기 시간이 함께 들어간다', async () => {
        mockCheckProgress.mockResolvedValue(RUNNING);

        const result = await runBackupFirestore(fakeClock());   // waitBudgetMs 60_000

        expect(result.detail).toContain('제한 시간 60초');
        expect(result.detail).toMatch(/\d+초 대기/);
        expect(result.detail).not.toContain('제한 시간 10초');   // 폴링 간격이 아니다
    });

    it('unknown 이면 진행 중 작업을 남겨 다음 실행이 이어 확인하게 한다', async () => {
        mockCheckProgress.mockResolvedValue(RUNNING);

        await runBackupFirestore(fakeClock());

        expect(mockDoc).toHaveBeenCalledWith(BACKUP_STATE_PATH);
        // 마지막 쓰기까지 pending 이 유지돼야 한다 (성공/실패에서만 비운다)
        const lastWrite = mockStateSet.mock.calls.at(-1)?.[0];
        expect(lastWrite.pending).toMatchObject({ operationName: 'projects/p/operations/new-op' });
    });

    it('성공하면 진행 중 작업을 비운다 (다음 주가 새 export 를 걸 수 있게)', async () => {
        await runBackupFirestore(fakeClock());

        const lastWrite = mockStateSet.mock.calls.at(-1)?.[0];
        expect(lastWrite.pending).toBeNull();
        expect(lastWrite.lastStatus).toBe('succeeded');
    });

    it('작업 이름을 기다리기 전에 먼저 남긴다 (대기 중 인스턴스가 죽어도 재사용 가능)', async () => {
        mockCheckProgress.mockResolvedValue(RUNNING);

        await runBackupFirestore(fakeClock());

        const firstWrite = mockStateSet.mock.calls[0][0];
        expect(firstWrite.lastStatus).toBe('requested');
        expect(firstWrite.pending.operationName).toBe('projects/p/operations/new-op');
    });
});

describe('runBackupFirestore — 재시도는 진행 중 작업을 재사용한다', () => {
    it('같은 날짜의 진행 중 작업이 성공으로 끝나면 export 를 재요청하지 않는다', async () => {
        // 재시도 실행: 이전 시도가 남긴 작업이 그 사이에 끝났다.
        const today = getKSTDateString(new Date(0));
        pendingOperation({ dateStr: today });
        mockCheckProgress.mockResolvedValue(DONE_OK);

        const result = await runBackupFirestore(fakeClock());

        expect(result.status).toBe('succeeded');
        expect(mockCheckProgress).toHaveBeenCalledWith('projects/p/operations/prev-op');
        expect(mockExportDocuments).not.toHaveBeenCalled();   // ← 중복 export 금지
    });

    it('진행 중인 export 가 아직 안 끝났으면 새 export 를 걸지 않고 보류한다', async () => {
        pendingOperation();
        mockCheckProgress.mockResolvedValue(RUNNING);

        const result = await runBackupFirestore(fakeClock());

        expect(result.status).toBe('running');
        expect(mockExportDocuments).not.toHaveBeenCalled();
        expect(backupSucceeded(result)).toMatch(/진행 중/);
    });

    it('진행 중이던 작업이 오류로 끝났으면 던진다', async () => {
        pendingOperation();
        mockCheckProgress.mockResolvedValue(DONE_ERROR);

        await expect(runBackupFirestore(fakeClock())).rejects.toThrow(/PERMISSION_DENIED/);
        expect(mockExportDocuments).not.toHaveBeenCalled();
    });

    it('지난 실행 것이 이제야 성공했으면 이번 실행 몫을 새로 건다', async () => {
        // 남아 있던 작업의 날짜가 오늘과 다르다 → 이번 주 백업은 아직 없다.
        pendingOperation({ dateStr: '2020-01-01' });
        mockCheckProgress.mockResolvedValue(DONE_OK);

        const result = await runBackupFirestore(fakeClock());

        expect(mockExportDocuments).toHaveBeenCalledTimes(1);
        expect(result.status).toBe('succeeded');
    });

    it('진행 확인 API 가 실패하면 실패로 단정하지 않고 보류한다', async () => {
        // 확인이 안 되는 것과 백업이 실패한 것은 다르다 — 실패로 단정하면 잘 돌고 있는
        // export 옆에 또 하나를 거는 재시도가 걸린다.
        pendingOperation();
        mockCheckProgress.mockRejectedValue(new Error('DEADLINE_EXCEEDED'));

        const result = await runBackupFirestore(fakeClock());

        expect(result.status).toBe('running');
        expect(mockExportDocuments).not.toHaveBeenCalled();
    });
});

describe('backupSucceeded — 영구 삭제 통과 판정 (default-deny)', () => {
    it('succeeded 만 통과시킨다', () => {
        expect(backupSucceeded({ status: 'succeeded', detail: '완료', outputUri: 'gs://x' })).toBeNull();
    });

    it.each(['running', 'unknown'])('%s 는 사유와 함께 막는다', (status) => {
        expect(backupSucceeded({ status, detail: '사유문구', outputUri: 'gs://x' })).toBe('사유문구');
    });

    it.each([undefined, null, {}, 'ok', 0])('모르는 형태(%p)는 막는다 — 판정 실패가 삭제로 기울면 안 된다', (value) => {
        expect(backupSucceeded(value)).toBeTruthy();
    });
});
