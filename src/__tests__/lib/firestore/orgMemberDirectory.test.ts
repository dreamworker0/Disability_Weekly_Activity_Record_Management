/**
 * getOrgMemberDirectory — 권한별 멤버 목록 조회 경로 테스트.
 *
 * ## 회귀 배경
 * `users` 읽기는 본인·기관 admin·superAdmin 으로 좁혀져 있는데(firestore.rules),
 * 관리자 메뉴를 **위임받은 직원**이 여는 활동계획·활동기록·반별 매칭 화면이
 * users 전체 조회를 그대로 호출하고 있었다. 직원 세션에서 permission-denied 가 나고,
 * 그 하나가 fetchMonthlyOrgData 의 Promise.all 을 무너뜨려 화면 전체가 빈 채로 떴다.
 *
 * 그래서 여기서 지켜야 하는 것은 두 가지다:
 *  1. 직원 토큰이면 users 를 **직접 읽지 않는다** (읽는 순간 다시 그 장애다)
 *  2. 판정 근거는 users 문서가 아니라 **토큰 claims** — 규칙이 보는 값과 같아야 한다
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const getIdTokenResult = vi.fn();
// 로그아웃 상황(currentUser === null)을 흉내내야 하므로 let 으로 둔다
let currentUser: { getIdTokenResult: typeof getIdTokenResult } | null = { getIdTokenResult };
const getDocs = vi.fn();
const callable = vi.fn();

vi.mock('@/lib/firebase', () => ({
  db: {},
  auth: { get currentUser() { return currentUser; } },
  firebaseFunctions: {},
}));

// lib/callable 은 Firestore SDK 를 랜딩으로 끌어오지 않기 위해 경량 모듈에서 auth·functions 를
// 가져온다(scripts/check-light-entry.ts 참고). 목도 그 경로를 덮어야 한다.
vi.mock('@/lib/firebaseAuth', () => ({
  auth: { get currentUser() { return currentUser; } },
  firebaseFunctions: {},
}));

vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('firebase/firestore');
  return {
    ...actual,
    collection: vi.fn(() => ({ withConverter: vi.fn(() => ({})) })),
    query: vi.fn(() => ({})),
    where: vi.fn(() => ({})),
    getDocs: (...args: unknown[]) => getDocs(...args),
  };
});

vi.mock('firebase/functions', () => ({
  getFunctions: () => ({}),
  httpsCallable: () => (data: unknown) => callable(data),
}));

const refreshToken = vi.fn();
vi.mock('@/lib/tokenRefresh', () => ({ refreshToken: (...args: unknown[]) => refreshToken(...args) }));

vi.mock('@/lib/sentry', () => ({ captureError: vi.fn() }));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import { getOrgMemberDirectory } from '@/lib/firestore/users';
import { localCache } from '@/lib/localCache';
import { captureError } from '@/lib/sentry';
import { logger } from '@/lib/logger';
import { reportAppCheckFailure, __resetAppCheckStatusForTest } from '@/lib/appCheckStatus';

const ORG = 'org-1';

/** claims.role 을 가진 로그인 세션을 흉내낸다. */
function signedInAs(role: string | undefined) {
  getIdTokenResult.mockResolvedValue({ claims: role === undefined ? {} : { role } });
}

beforeEach(() => {
  vi.clearAllMocks();
  currentUser = { getIdTokenResult };
  // 모듈 캐시가 케이스 간에 새지 않게 한다 (두 경로가 같은 접두사를 공유한다).
  localCache.invalidatePrefix('organizationMembers_');
  __resetAppCheckStatusForTest();
});

/** 화면을 보다가 로그아웃한 상태 — 이미 날아간 요청이 뒤늦게 거절된다 */
function signedOutWith(code: string) {
  const err = Object.assign(new Error('로그인이 필요합니다.'), { code });
  callable.mockImplementation(async () => { currentUser = null; throw err; });
}

describe('getOrgMemberDirectory', () => {
  it('admin claims 면 users 를 직접 읽는다 (전체 필드 유지)', async () => {
    signedInAs('admin');
    getDocs.mockResolvedValue({
      docs: [{ data: () => ({ id: 'u1', name: '김관리', email: 'a@b.com', role: 'admin' }) }],
    });

    const members = await getOrgMemberDirectory(ORG);

    expect(getDocs).toHaveBeenCalledTimes(1);
    expect(callable).not.toHaveBeenCalled();
    expect(members[0].email).toBe('a@b.com');
  });

  it('직원 claims 면 users 를 읽지 않고 callable 로스터를 쓴다', async () => {
    signedInAs('employee');
    callable.mockResolvedValue({
      data: { members: [{ id: 'u2', uid: 'u2', name: '고관옥', role: 'employee', status: 'active', disabledAtMs: null }] },
    });

    const members = await getOrgMemberDirectory(ORG);

    expect(getDocs).not.toHaveBeenCalled();
    expect(callable).toHaveBeenCalledWith({ orgId: ORG });
    expect(members).toEqual([
      expect.objectContaining({ id: 'u2', uid: 'u2', name: '고관옥', role: 'employee', email: '' }),
    ]);
  });

  it('claims 를 못 읽으면 가장 좁은 권한으로 가정한다 (users 직접 조회 금지)', async () => {
    signedInAs(undefined);
    callable.mockResolvedValue({ data: { members: [] } });

    await getOrgMemberDirectory(ORG);

    expect(getDocs).not.toHaveBeenCalled();
    expect(callable).toHaveBeenCalled();
  });

  it('비활성 시각을 Date 로 되돌린다 (재직자 필터가 쓰는 값)', async () => {
    signedInAs('employee');
    const ms = Date.UTC(2026, 4, 1);
    callable.mockResolvedValue({
      data: { members: [{ id: 'u3', name: '퇴사자', role: 'employee', status: 'resigned', disabledAtMs: ms }] },
    });

    const [member] = await getOrgMemberDirectory(ORG);

    expect(member.disabledAt).toEqual(new Date(ms));
  });

  it('응답이 깨져도 렌더를 막지 않는다 — 파싱 실패 항목만 버린다', async () => {
    signedInAs('employee');
    callable.mockResolvedValue({
      data: { members: [null, { id: 'u4', name: '정상', role: 'employee' }] },
    });

    const members = await getOrgMemberDirectory(ORG);

    expect(members).toHaveLength(1);
    expect(members[0].name).toBe('정상');
  });

  it('members 가 아예 없는 응답이면 빈 배열이다', async () => {
    signedInAs('employee');
    callable.mockResolvedValue({ data: {} });

    await expect(getOrgMemberDirectory(ORG)).resolves.toEqual([]);
  });

  // ⭐ 회귀 방지: 이 조회가 던지면 소비처의 Promise.all 이 무너져 화면 전체가 빈 채로 뜬다
  //    — 애초에 고치려던 장애가 그대로 재현된다. 실제로 함수 에뮬레이터가 없는 E2E 에서
  //    직원 '오늘' 화면이 통째로 죽어 CI 가 잡아냈다.
  it('callable 이 실패해도 던지지 않고 빈 목록으로 계속한다', async () => {
    signedInAs('employee');
    callable.mockRejectedValue(new Error('functions/unavailable'));

    await expect(getOrgMemberDirectory(ORG)).resolves.toEqual([]);
    // 사용자에게 토스트를 띄우는 captureError 는 쓰지 않는다(콜드스타트마다 소음이 된다)
    expect(vi.mocked(captureError)).not.toHaveBeenCalled();
    expect(vi.mocked(logger.error)).toHaveBeenCalled();
  });

  it('실패는 캐시하지 않는다 — 다음 진입에서 다시 시도한다', async () => {
    signedInAs('employee');
    callable.mockRejectedValueOnce(new Error('functions/unavailable'));
    await getOrgMemberDirectory(ORG);

    callable.mockResolvedValue({ data: { members: [{ id: 'u5', name: '복구', role: 'employee' }] } });
    const members = await getOrgMemberDirectory(ORG);

    expect(members).toHaveLength(1);
    expect(callable).toHaveBeenCalledTimes(2);
  });

  /**
   * 2026-09-02 실사례(Sentry ba4accfe): 서버가 `auth/id-token-expired` 로 거부했다 — 기기 시계가
   * 밀려 SDK 는 유효하다고 믿은 토큰이 서버에서는 만료였다. callable 은 Firestore 처럼 스스로
   * 재연결하지 않으므로 갱신 후 한 번 다시 불러야 한다.
   */
  describe('만료 토큰으로 거부된 조회', () => {
    const expired = () => Object.assign(new Error('Unauthenticated'), { code: 'functions/unauthenticated' });

    it('토큰을 갱신하고 한 번 다시 불러 목록을 얻는다 — Sentry 에는 남기지 않는다', async () => {
      signedInAs('employee');
      refreshToken.mockResolvedValue(undefined);
      callable
        .mockRejectedValueOnce(expired())
        .mockResolvedValueOnce({ data: { members: [{ id: 'u6', name: '복구됨', role: 'employee' }] } });

      const members = await getOrgMemberDirectory(ORG);

      expect(refreshToken).toHaveBeenCalledTimes(1);
      expect(callable).toHaveBeenCalledTimes(2);
      expect(members[0].name).toBe('복구됨');
      expect(vi.mocked(logger.error)).not.toHaveBeenCalled();
      expect(vi.mocked(logger.warn)).not.toHaveBeenCalled();
    });

    it('갱신 뒤에도 거부되면 그때는 진짜 실패다 — 한 번만 재시도하고 Sentry 에 남긴다', async () => {
      signedInAs('employee');
      refreshToken.mockResolvedValue(undefined);
      callable.mockRejectedValue(expired());

      await expect(getOrgMemberDirectory(ORG)).resolves.toEqual([]);

      expect(callable).toHaveBeenCalledTimes(2);
      expect(vi.mocked(logger.error)).toHaveBeenCalled();
    });

    it('갱신 자체가 실패하면 원래 오류로 처리한다 — 재호출하지 않는다', async () => {
      signedInAs('employee');
      refreshToken.mockRejectedValue(Object.assign(new Error('offline'), { code: 'auth/network-request-failed' }));
      callable.mockRejectedValue(expired());

      await expect(getOrgMemberDirectory(ORG)).resolves.toEqual([]);

      expect(callable).toHaveBeenCalledTimes(1);
      expect(vi.mocked(logger.error)).toHaveBeenCalled();
    });
  });

  /**
   * 2026-10-05 실사례(Sentry 91de4c6a): 함수 로그가 `auth: VALID, app: MISSING` — ID 토큰은
   * 멀쩡하고 이 브라우저가 App Check 토큰을 못 받았다. ID 토큰 갱신으로는 풀리지 않는다.
   */
  describe('App Check 차단 상태에서 거부된 조회', () => {
    const rejected = () => Object.assign(new Error('Unauthenticated'), { code: 'functions/unauthenticated' });

    it('ID 토큰을 갱신·재시도하지 않고, 같은 사건을 error 로 또 올리지 않는다', async () => {
      signedInAs('employee');
      reportAppCheckFailure('appCheck/fetch-status-error');
      callable.mockRejectedValue(rejected());

      await expect(getOrgMemberDirectory(ORG)).resolves.toEqual([]);

      expect(callable).toHaveBeenCalledTimes(1);
      expect(refreshToken).not.toHaveBeenCalled();
      expect(vi.mocked(logger.error)).not.toHaveBeenCalled();
      expect(vi.mocked(logger.warn)).not.toHaveBeenCalled();
      expect(vi.mocked(logger.info)).toHaveBeenCalled();
    });
  });

  /**
   * 로그아웃과 겹쳐 끊긴 조회는 오류가 아니라 예상된 취소다. logger.error 로 남기면
   * Sentry 에 'FirebaseError: 로그인이 필요합니다.' 가 쌓여 진짜 실패가 묻힌다.
   */
  describe('로그아웃과 겹쳐 끊긴 조회', () => {
    it('unauthenticated 로 끊기면 Sentry 로 올리지 않는다', async () => {
      signedInAs('employee');
      signedOutWith('functions/unauthenticated');

      await expect(getOrgMemberDirectory(ORG)).resolves.toEqual([]);

      expect(vi.mocked(logger.error)).not.toHaveBeenCalled();
      expect(vi.mocked(logger.warn)).not.toHaveBeenCalled();   // warn 도 Sentry 로 간다
      expect(vi.mocked(logger.info)).toHaveBeenCalled();
      expect(refreshToken).not.toHaveBeenCalled();             // 로그아웃 뒤에는 갱신할 사용자가 없다
    });

    it('permission-denied 로 끊겨도 마찬가지다', async () => {
      signedInAs('employee');
      signedOutWith('permission-denied');

      await expect(getOrgMemberDirectory(ORG)).resolves.toEqual([]);

      expect(vi.mocked(logger.error)).not.toHaveBeenCalled();
    });

    it('로그인 상태에서 같은 코드로 실패하면 종전대로 Sentry 에 남긴다', async () => {
      signedInAs('employee');   // currentUser 유지
      callable.mockRejectedValue(Object.assign(new Error('denied'), { code: 'permission-denied' }));

      await expect(getOrgMemberDirectory(ORG)).resolves.toEqual([]);

      expect(vi.mocked(logger.error)).toHaveBeenCalled();
    });
  });
});
